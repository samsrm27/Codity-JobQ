/**
 * Worker Manager for Codity JobQ
 * Manages virtual workers that poll, claim, and execute jobs.
 */

const { getDb } = require('../db');
const config = require('../../config');
const { v4: uuidv4 } = require('uuid');
const { JobExecutor } = require('./jobExecutor');
const os = require('os');

class WorkerManager {
  /**
   * @param {number} workerCount - Number of virtual workers to create
   */
  constructor(workerCount = config.WORKER_COUNT) {
    this.workerCount = workerCount;
    this.workers = []; // { id, name, status, executor, currentJobId }
    this.pollInterval = null;
    this.heartbeatInterval = null;
    this.timeoutInterval = null;
    this.running = false;
  }

  /**
   * Register workers in DB, start poll loop and heartbeat loop.
   */
  start() {
    const db = getDb();
    this.running = true;

    // Create virtual workers
    for (let i = 0; i < this.workerCount; i++) {
      const id = uuidv4();
      const name = `worker-${i + 1}`;

      // Register in DB
      db.prepare(`
        INSERT INTO workers (id, name, status, max_concurrency, hostname, pid, started_at, last_heartbeat_at)
        VALUES (?, ?, 'idle', 1, ?, ?, datetime('now'), datetime('now'))
      `).run(id, name, os.hostname(), process.pid);

      this.workers.push({
        id,
        name,
        status: 'idle',
        executor: new JobExecutor(id),
        currentJobId: null,
      });
    }

    console.log(`👷 WorkerManager started with ${this.workerCount} workers: ${this.workers.map(w => w.name).join(', ')}`);

    // Broadcast worker status
    if (global.wsBroadcast) {
      global.wsBroadcast('workers:started', {
        count: this.workerCount,
        workers: this.workers.map(w => ({ id: w.id, name: w.name, status: w.status })),
      });
    }

    // Start poll loop
    this.pollInterval = setInterval(() => {
      if (this.running) this.pollForJobs();
    }, config.WORKER_POLL_INTERVAL);

    // Start heartbeat loop
    this.heartbeatInterval = setInterval(() => {
      if (this.running) this.sendHeartbeats();
    }, config.HEARTBEAT_INTERVAL);

    // Start timeout check loop (runs at heartbeat cadence)
    this.timeoutInterval = setInterval(() => {
      if (this.running) this.checkTimeouts();
    }, config.HEARTBEAT_INTERVAL);

    // Initial poll
    this.pollForJobs();
  }

  /**
   * Graceful shutdown: drain workers, wait for current jobs, go offline.
   */
  stop() {
    console.log('⏳ WorkerManager shutting down...');
    this.running = false;

    // Clear intervals
    if (this.pollInterval) clearInterval(this.pollInterval);
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    if (this.timeoutInterval) clearInterval(this.timeoutInterval);

    const db = getDb();

    // Set all workers to draining, then offline
    for (const worker of this.workers) {
      try {
        db.prepare(`
          UPDATE workers SET status = 'draining', stopped_at = datetime('now') WHERE id = ?
        `).run(worker.id);
        worker.status = 'draining';
      } catch (err) {
        // DB may already be closed during shutdown
      }
    }

    // Mark remaining as offline
    for (const worker of this.workers) {
      try {
        db.prepare(`
          UPDATE workers SET status = 'offline', stopped_at = datetime('now') WHERE id = ?
        `).run(worker.id);
        worker.status = 'offline';
      } catch (err) {
        // Ignore
      }
    }

    console.log('🛑 WorkerManager stopped');

    if (global.wsBroadcast) {
      global.wsBroadcast('workers:stopped', {
        workers: this.workers.map(w => ({ id: w.id, name: w.name, status: 'offline' })),
      });
    }
  }

  /**
   * Poll for jobs across all idle workers.
   * Respects queue priority, concurrency limits, and paused state.
   * Uses IMMEDIATE transactions for atomic claiming.
   */
  pollForJobs() {
    const db = getDb();
    const idleWorkers = this.workers.filter(w => w.status === 'idle');
    if (idleWorkers.length === 0) return;

    // Find queues that are not paused, ordered by priority DESC
    const queues = db.prepare(`
      SELECT id, name, priority, concurrency_limit, retry_policy_id
      FROM queues
      WHERE is_paused = 0
      ORDER BY priority DESC
    `).all();

    for (const worker of idleWorkers) {
      if (!this.running) break;

      let claimed = false;

      for (const queue of queues) {
        if (claimed) break;

        // Check concurrency: count running/claimed jobs for this queue
        const runningCount = db.prepare(`
          SELECT COUNT(*) as cnt FROM jobs
          WHERE queue_id = ? AND status IN ('running', 'claimed')
        `).get(queue.id).cnt;

        if (runningCount >= queue.concurrency_limit) {
          continue; // Queue is at its concurrency cap
        }

        // Atomically claim a job using IMMEDIATE transaction
        try {
          const claimJob = db.transaction(() => {
            // Find the highest-priority, oldest queued job whose scheduled_at has passed (or is null)
            const job = db.prepare(`
              SELECT * FROM jobs
              WHERE queue_id = ? AND status = 'queued'
                AND (scheduled_at IS NULL OR scheduled_at <= datetime('now'))
              ORDER BY priority DESC, created_at ASC
              LIMIT 1
            `).get(queue.id);

            if (!job) return null;

            // Claim it
            db.prepare(`
              UPDATE jobs
              SET status = 'claimed',
                  updated_at = datetime('now')
              WHERE id = ? AND status = 'queued'
            `).run(job.id);

            // Link worker to job
            db.prepare(`
              UPDATE workers SET current_job_id = ? WHERE id = ?
            `).run(job.id, worker.id);

            return job;
          });

          // Use immediate mode for atomicity under concurrency
          const job = claimJob.immediate();

          if (job) {
            claimed = true;
            worker.status = 'busy';
            worker.currentJobId = job.id;

            // Update worker status in DB
            db.prepare(`
              UPDATE workers SET status = 'busy' WHERE id = ?
            `).run(worker.id);

            console.log(`  [${worker.name}] 📋 Claimed job ${job.id.slice(0, 8)} from queue "${queue.name}"`);

            // Execute asynchronously — don't block the poll loop
            this._executeJob(worker, job);
          }
        } catch (err) {
          // SQLITE_BUSY or other contention — skip this cycle
          if (!err.message.includes('SQLITE_BUSY')) {
            console.error(`  [${worker.name}] Claim error: ${err.message}`);
          }
        }
      }
    }
  }

  /**
   * Execute a job on the given worker, then reset to idle.
   * @param {object} worker - The worker object
   * @param {object} job - The claimed job row
   */
  async _executeJob(worker, job) {
    const db = getDb();

    try {
      await worker.executor.execute(job);
    } catch (err) {
      console.error(`  [${worker.name}] Unexpected execution error: ${err.message}`);
    } finally {
      // Reset worker to idle
      worker.status = 'idle';
      worker.currentJobId = null;

      try {
        db.prepare(`
          UPDATE workers SET status = 'idle', current_job_id = NULL WHERE id = ?
        `).run(worker.id);
      } catch (err) {
        // DB may be closed during shutdown
      }
    }
  }

  /**
   * Send heartbeats for all active workers.
   * Updates last_heartbeat_at and inserts into worker_heartbeats.
   */
  sendHeartbeats() {
    const db = getDb();
    const now = new Date().toISOString();

    const insertHeartbeat = db.prepare(`
      INSERT INTO worker_heartbeats (id, worker_id, jobs_running, cpu_usage, memory_usage, created_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `);

    const updateWorker = db.prepare(`
      UPDATE workers SET last_heartbeat_at = datetime('now') WHERE id = ?
    `);

    const memUsage = process.memoryUsage();
    const memPercent = Math.round((memUsage.heapUsed / memUsage.heapTotal) * 100);

    const sendAll = db.transaction(() => {
      for (const worker of this.workers) {
        if (worker.status === 'offline') continue;

        updateWorker.run(worker.id);

        insertHeartbeat.run(
          uuidv4(),
          worker.id,
          worker.status === 'busy' ? 1 : 0,
          null, // CPU usage not easily available without native module
          memPercent
        );
      }
    });

    try {
      sendAll();
    } catch (err) {
      // Ignore heartbeat failures during shutdown
    }
  }

  /**
   * Find jobs running longer than their timeout, mark as timed_out and requeue.
   */
  checkTimeouts() {
    const db = getDb();

    try {
      // Find running jobs that have exceeded their timeout_ms
      const timedOutJobs = db.prepare(`
        SELECT j.*, q.retry_policy_id
        FROM jobs j
        INNER JOIN queues q ON j.queue_id = q.id
        WHERE j.status = 'running'
          AND j.started_at IS NOT NULL
          AND (strftime('%s', 'now') - strftime('%s', j.started_at)) * 1000 > j.timeout_ms
      `).all();

      for (const job of timedOutJobs) {
        const timeoutTransaction = db.transaction(() => {
          // Mark the job as timed_out
          db.prepare(`
            UPDATE jobs
            SET status = 'timed_out',
                error = 'Job execution timed out',
                completed_at = datetime('now'),
                updated_at = datetime('now')
            WHERE id = ?
          `).run(job.id);

          // Update the corresponding execution record
          db.prepare(`
            UPDATE job_executions
            SET status = 'timed_out',
                completed_at = datetime('now'),
                error = 'Job execution timed out'
            WHERE job_id = ? AND status = 'running'
          `).run(job.id);

          // Log the timeout
          db.prepare(`
            INSERT INTO job_logs (id, job_id, level, message, metadata, created_at)
            VALUES (?, ?, 'error', ?, ?, datetime('now'))
          `).run(
            uuidv4(),
            job.id,
            'Job timed out',
            JSON.stringify({ timeout_ms: job.timeout_ms })
          );

          // Release the worker if it's still holding this job
          db.prepare(`
            UPDATE workers SET status = 'idle', current_job_id = NULL
            WHERE current_job_id = ?
          `).run(job.id);
        });

        timeoutTransaction();

        // Also reset the in-memory worker state
        const localWorker = this.workers.find(w => w.currentJobId === job.id);
        if (localWorker) {
          localWorker.status = 'idle';
          localWorker.currentJobId = null;
        }

        console.log(`  ⏰ Job ${job.id.slice(0, 8)} timed out after ${job.timeout_ms}ms`);

        if (global.wsBroadcast) {
          global.wsBroadcast('job:status', {
            job_id: job.id,
            status: 'timed_out',
            timeout_ms: job.timeout_ms,
          });
        }
      }
    } catch (err) {
      console.error(`  Timeout check error: ${err.message}`);
    }
  }

  /**
   * Return summary stats about workers and jobs.
   */
  getStats() {
    const db = getDb();

    const workersByStatus = {};
    for (const w of this.workers) {
      workersByStatus[w.status] = (workersByStatus[w.status] || 0) + 1;
    }

    let jobStats = {};
    try {
      const rows = db.prepare(`
        SELECT status, COUNT(*) as count FROM jobs GROUP BY status
      `).all();
      for (const row of rows) {
        jobStats[row.status] = row.count;
      }
    } catch (err) {
      // Ignore if DB closed
    }

    return {
      total_workers: this.workers.length,
      workers_by_status: workersByStatus,
      workers: this.workers.map(w => ({
        id: w.id,
        name: w.name,
        status: w.status,
        current_job_id: w.currentJobId,
      })),
      jobs: jobStats,
      running: this.running,
    };
  }
}

module.exports = { WorkerManager };
