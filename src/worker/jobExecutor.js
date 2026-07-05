/**
 * Job Executor for Codity JobQ
 * Handles the full execution lifecycle of a claimed job.
 */

const { getDb } = require('../db');
const { v4: uuidv4 } = require('uuid');
const { getRetryDelay } = require('./retryStrategies');

class JobExecutor {
  /**
   * @param {string} workerId - ID of the worker executing jobs
   */
  constructor(workerId) {
    this.workerId = workerId;
  }

  /**
   * Simulate job execution based on payload configuration.
   * - payload.duration_ms → sleep for that duration
   * - payload.fail === true → throw an error (for testing)
   * - payload.task → log the task type and simulate work
   * - default → sleep for random 1-5 seconds
   * @param {object} job - The job row from the database
   * @returns {Promise<object>} result payload
   */
  async simulateExecution(job) {
    let payload = {};
    try {
      payload = JSON.parse(job.payload || '{}');
    } catch (e) {
      payload = {};
    }

    // If the payload says to fail, throw immediately
    if (payload.fail === true) {
      throw new Error(payload.error_message || 'Simulated job failure (payload.fail=true)');
    }

    // Determine sleep duration
    let duration;
    if (payload.duration_ms && typeof payload.duration_ms === 'number') {
      duration = payload.duration_ms;
    } else {
      // Random 1-5 seconds
      duration = Math.floor(Math.random() * 4000) + 1000;
    }

    // Log task type if present
    if (payload.task) {
      console.log(`  [Worker ${this.workerId.slice(0, 8)}] Executing task type: ${payload.task}`);
    }

    // Simulate work
    await new Promise((resolve) => setTimeout(resolve, duration));

    return {
      message: payload.task
        ? `Task "${payload.task}" completed successfully`
        : 'Job completed successfully',
      duration_ms: duration,
      processed_at: new Date().toISOString(),
    };
  }

  /**
   * Full execution lifecycle for a job.
   * @param {object} job - The job row (must already be in 'claimed' status)
   * @returns {Promise<void>}
   */
  async execute(job) {
    const db = getDb();
    const executionId = uuidv4();
    const startTime = Date.now();

    // ── Step 1: Create execution record & mark job as running ────────
    try {
      const beginExecution = db.transaction(() => {
        // Create job_execution record
        db.prepare(`
          INSERT INTO job_executions (id, job_id, worker_id, attempt_number, status, started_at)
          VALUES (?, ?, ?, ?, 'running', datetime('now'))
        `).run(executionId, job.id, this.workerId, job.attempt_count + 1);

        // Update job status to running
        db.prepare(`
          UPDATE jobs
          SET status = 'running',
              started_at = datetime('now'),
              attempt_count = attempt_count + 1,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(job.id);

        // Log "Job started"
        db.prepare(`
          INSERT INTO job_logs (id, job_id, execution_id, level, message, metadata, created_at)
          VALUES (?, ?, ?, 'info', ?, ?, datetime('now'))
        `).run(
          uuidv4(),
          job.id,
          executionId,
          'Job started',
          JSON.stringify({ worker_id: this.workerId, attempt: job.attempt_count + 1 })
        );
      });

      beginExecution();
    } catch (err) {
      console.error(`  [Worker ${this.workerId.slice(0, 8)}] Failed to begin execution for job ${job.id.slice(0, 8)}: ${err.message}`);
      return;
    }

    console.log(`  [Worker ${this.workerId.slice(0, 8)}] ▶ Job ${job.id.slice(0, 8)} started (attempt ${job.attempt_count + 1}/${job.max_attempts})`);

    // Broadcast running state
    if (global.wsBroadcast) {
      global.wsBroadcast('job:status', {
        job_id: job.id,
        status: 'running',
        worker_id: this.workerId,
        attempt: job.attempt_count + 1,
      });
    }

    // ── Step 2: Execute the job ─────────────────────────────────────
    let result = null;
    let error = null;

    try {
      result = await this.simulateExecution(job);
    } catch (err) {
      error = err;
    }

    const durationMs = Date.now() - startTime;

    // ── Step 3: Handle outcome ──────────────────────────────────────
    if (!error) {
      // ── SUCCESS ─────────────────────────────────────────────────
      this._handleSuccess(db, job, executionId, result, durationMs);
    } else {
      // ── FAILURE ─────────────────────────────────────────────────
      await this._handleFailure(db, job, executionId, error, durationMs);
    }
  }

  /**
   * Handle a successful job execution.
   */
  _handleSuccess(db, job, executionId, result, durationMs) {
    const resultStr = JSON.stringify(result);

    const commitSuccess = db.transaction(() => {
      // Update job to completed
      db.prepare(`
        UPDATE jobs
        SET status = 'completed',
            result = ?,
            completed_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(resultStr, job.id);

      // Update execution record
      db.prepare(`
        UPDATE job_executions
        SET status = 'completed',
            completed_at = datetime('now'),
            duration_ms = ?,
            result = ?
        WHERE id = ?
      `).run(durationMs, resultStr, executionId);

      // Log completion
      db.prepare(`
        INSERT INTO job_logs (id, job_id, execution_id, level, message, metadata, created_at)
        VALUES (?, ?, ?, 'info', ?, ?, datetime('now'))
      `).run(
        uuidv4(),
        job.id,
        executionId,
        'Job completed successfully',
        JSON.stringify({ duration_ms: durationMs })
      );
    });

    commitSuccess();

    console.log(`  [Worker ${this.workerId.slice(0, 8)}] ✅ Job ${job.id.slice(0, 8)} completed in ${durationMs}ms`);

    if (global.wsBroadcast) {
      global.wsBroadcast('job:status', {
        job_id: job.id,
        status: 'completed',
        duration_ms: durationMs,
        result,
      });
    }
  }

  /**
   * Handle a failed job execution — retry or send to dead-letter queue.
   */
  async _handleFailure(db, job, executionId, error, durationMs) {
    const errorMessage = error.message || String(error);
    const currentAttempt = job.attempt_count + 1; // already incremented in beginExecution

    // Fetch retry policy for this queue
    const retryPolicy = db.prepare(`
      SELECT rp.* FROM retry_policies rp
      INNER JOIN queues q ON q.retry_policy_id = rp.id
      WHERE q.id = ?
    `).get(job.queue_id);

    const maxAttempts = retryPolicy ? retryPolicy.max_attempts : job.max_attempts;
    const hasRetriesRemaining = currentAttempt < maxAttempts;

    if (hasRetriesRemaining && retryPolicy) {
      // ── RETRY: requeue with delay ───────────────────────────────
      const delay = getRetryDelay(retryPolicy.strategy, currentAttempt, retryPolicy);

      const commitRetry = db.transaction(() => {
        // Requeue the job with a scheduled_at in the future
        db.prepare(`
          UPDATE jobs
          SET status = 'queued',
              error = ?,
              scheduled_at = datetime('now', '+' || ? || ' seconds'),
              started_at = NULL,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(errorMessage, Math.ceil(delay / 1000), job.id);

        // Update execution record
        db.prepare(`
          UPDATE job_executions
          SET status = 'failed',
              completed_at = datetime('now'),
              duration_ms = ?,
              error = ?
          WHERE id = ?
        `).run(durationMs, errorMessage, executionId);

        // Log retry
        db.prepare(`
          INSERT INTO job_logs (id, job_id, execution_id, level, message, metadata, created_at)
          VALUES (?, ?, ?, 'warn', ?, ?, datetime('now'))
        `).run(
          uuidv4(),
          job.id,
          executionId,
          `Job failed, retrying in ${Math.ceil(delay / 1000)}s (attempt ${currentAttempt}/${maxAttempts})`,
          JSON.stringify({
            error: errorMessage,
            retry_delay_ms: delay,
            strategy: retryPolicy.strategy,
            next_attempt: currentAttempt + 1,
          })
        );
      });

      commitRetry();

      console.log(`  [Worker ${this.workerId.slice(0, 8)}] ⚠️  Job ${job.id.slice(0, 8)} failed, retry in ${Math.ceil(delay / 1000)}s (attempt ${currentAttempt}/${maxAttempts})`);

      if (global.wsBroadcast) {
        global.wsBroadcast('job:status', {
          job_id: job.id,
          status: 'queued',
          error: errorMessage,
          retry_in_ms: delay,
          attempt: currentAttempt,
          max_attempts: maxAttempts,
        });
      }
    } else {
      // ── DEAD: max retries exceeded ──────────────────────────────
      const commitDead = db.transaction(() => {
        // Mark job as dead
        db.prepare(`
          UPDATE jobs
          SET status = 'dead',
              error = ?,
              completed_at = datetime('now'),
              updated_at = datetime('now')
          WHERE id = ?
        `).run(errorMessage, job.id);

        // Update execution record
        db.prepare(`
          UPDATE job_executions
          SET status = 'failed',
              completed_at = datetime('now'),
              duration_ms = ?,
              error = ?
          WHERE id = ?
        `).run(durationMs, errorMessage, executionId);

        // Create dead-letter queue entry
        db.prepare(`
          INSERT INTO dead_letter_queue (id, job_id, queue_id, original_payload, error, failure_count, last_failed_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        `).run(uuidv4(), job.id, job.queue_id, job.payload, errorMessage, currentAttempt);

        // Log dead letter
        db.prepare(`
          INSERT INTO job_logs (id, job_id, execution_id, level, message, metadata, created_at)
          VALUES (?, ?, ?, 'error', ?, ?, datetime('now'))
        `).run(
          uuidv4(),
          job.id,
          executionId,
          `Job moved to dead-letter queue after ${currentAttempt} attempts`,
          JSON.stringify({ error: errorMessage, total_attempts: currentAttempt })
        );
      });

      commitDead();

      console.log(`  [Worker ${this.workerId.slice(0, 8)}] 💀 Job ${job.id.slice(0, 8)} moved to dead-letter queue after ${currentAttempt} attempts`);

      if (global.wsBroadcast) {
        global.wsBroadcast('job:status', {
          job_id: job.id,
          status: 'dead',
          error: errorMessage,
          total_attempts: currentAttempt,
        });
      }
    }
  }
}

module.exports = { JobExecutor };
