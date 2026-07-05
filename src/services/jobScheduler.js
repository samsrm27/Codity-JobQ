/**
 * Job Scheduler for Codity JobQ
 * Promotes scheduled/delayed jobs, spawns recurring job instances,
 * and resolves job dependencies.
 */

const { getDb } = require('../db');
const config = require('../../config');
const { v4: uuidv4 } = require('uuid');
const cron = require('node-cron');

class JobScheduler {
  constructor() {
    this.interval = null;
    this.running = false;
  }

  /**
   * Start the scheduler loop.
   */
  start() {
    this.running = true;

    this.interval = setInterval(() => {
      if (!this.running) return;

      try {
        this.processScheduledJobs();
        this.processDelayedJobs();
        this.processRecurringJobs();
        this.checkDependencies();
      } catch (err) {
        console.error(`[Scheduler] Loop error: ${err.message}`);
      }
    }, config.SCHEDULER_INTERVAL);

    console.log(`📅 JobScheduler started (interval: ${config.SCHEDULER_INTERVAL}ms)`);
  }

  /**
   * Stop the scheduler loop.
   */
  stop() {
    this.running = false;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    console.log('📅 JobScheduler stopped');
  }

  /**
   * Find jobs with status='scheduled' and scheduled_at <= now, promote to 'queued'.
   */
  processScheduledJobs() {
    const db = getDb();

    const jobs = db.prepare(`
      SELECT id FROM jobs
      WHERE status = 'scheduled'
        AND type = 'scheduled'
        AND scheduled_at IS NOT NULL
        AND scheduled_at <= datetime('now')
    `).all();

    if (jobs.length === 0) return;

    const promote = db.transaction(() => {
      for (const job of jobs) {
        db.prepare(`
          UPDATE jobs
          SET status = 'queued',
              updated_at = datetime('now')
          WHERE id = ? AND status = 'scheduled'
        `).run(job.id);

        db.prepare(`
          INSERT INTO job_logs (id, job_id, level, message, created_at)
          VALUES (?, ?, 'info', 'Job promoted from scheduled to queued', datetime('now'))
        `).run(uuidv4(), job.id);
      }
    });

    promote();
    console.log(`  [Scheduler] Promoted ${jobs.length} scheduled job(s) to queued`);

    if (global.wsBroadcast) {
      global.wsBroadcast('scheduler:promoted', {
        count: jobs.length,
        job_ids: jobs.map(j => j.id),
        type: 'scheduled',
      });
    }
  }

  /**
   * Find delayed jobs whose scheduled_at has arrived, promote to 'queued'.
   */
  processDelayedJobs() {
    const db = getDb();

    const jobs = db.prepare(`
      SELECT id FROM jobs
      WHERE status = 'scheduled'
        AND type = 'delayed'
        AND scheduled_at IS NOT NULL
        AND scheduled_at <= datetime('now')
    `).all();

    if (jobs.length === 0) return;

    const promote = db.transaction(() => {
      for (const job of jobs) {
        db.prepare(`
          UPDATE jobs
          SET status = 'queued',
              updated_at = datetime('now')
          WHERE id = ? AND status = 'scheduled'
        `).run(job.id);

        db.prepare(`
          INSERT INTO job_logs (id, job_id, level, message, created_at)
          VALUES (?, ?, 'info', 'Delayed job promoted to queued', datetime('now'))
        `).run(uuidv4(), job.id);
      }
    });

    promote();
    console.log(`  [Scheduler] Promoted ${jobs.length} delayed job(s) to queued`);

    if (global.wsBroadcast) {
      global.wsBroadcast('scheduler:promoted', {
        count: jobs.length,
        job_ids: jobs.map(j => j.id),
        type: 'delayed',
      });
    }
  }

  /**
   * Check scheduled_jobs table for recurring jobs whose next_run_at <= now.
   * Creates a new job instance and advances next_run_at using the cron expression.
   */
  processRecurringJobs() {
    const db = getDb();

    const scheduledJobs = db.prepare(`
      SELECT sj.*, j.queue_id, j.payload, j.priority, j.max_attempts, j.timeout_ms, j.created_by, j.type
      FROM scheduled_jobs sj
      INNER JOIN jobs j ON sj.job_id = j.id
      WHERE sj.is_active = 1
        AND sj.next_run_at <= datetime('now')
    `).all();

    if (scheduledJobs.length === 0) return;

    for (const sj of scheduledJobs) {
      try {
        const processRecurring = db.transaction(() => {
          // Create a new job instance from the recurring config
          const newJobId = uuidv4();
          db.prepare(`
            INSERT INTO jobs (id, queue_id, type, status, priority, payload, max_attempts, timeout_ms, created_by, created_at, updated_at)
            VALUES (?, ?, 'immediate', 'queued', ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
          `).run(
            newJobId,
            sj.queue_id,
            sj.priority,
            sj.payload,
            sj.max_attempts,
            sj.timeout_ms,
            sj.created_by
          );

          // Log the creation
          db.prepare(`
            INSERT INTO job_logs (id, job_id, level, message, metadata, created_at)
            VALUES (?, ?, 'info', ?, ?, datetime('now'))
          `).run(
            uuidv4(),
            newJobId,
            'Recurring job instance created',
            JSON.stringify({ parent_job_id: sj.job_id, cron: sj.cron_expression })
          );

          // Calculate next run time from cron expression
          const nextRun = this._getNextCronRun(sj.cron_expression);

          // Update scheduled_jobs with new next_run_at and last_run_at
          db.prepare(`
            UPDATE scheduled_jobs
            SET next_run_at = ?,
                last_run_at = datetime('now')
            WHERE id = ?
          `).run(nextRun, sj.id);
        });

        processRecurring();
        console.log(`  [Scheduler] Created recurring instance for job ${sj.job_id.slice(0, 8)} (cron: ${sj.cron_expression})`);
      } catch (err) {
        console.error(`  [Scheduler] Recurring job error for ${sj.id}: ${err.message}`);
      }
    }

    if (global.wsBroadcast) {
      global.wsBroadcast('scheduler:recurring', {
        count: scheduledJobs.length,
      });
    }
  }

  /**
   * For jobs with dependencies (depends_on or job_dependencies table),
   * check if all dependencies are completed. If so, promote to 'queued'.
   */
  checkDependencies() {
    const db = getDb();

    // Find scheduled/waiting jobs that have dependency records
    const dependentJobs = db.prepare(`
      SELECT DISTINCT jd.job_id
      FROM job_dependencies jd
      INNER JOIN jobs j ON jd.job_id = j.id
      WHERE j.status = 'scheduled'
    `).all();

    if (dependentJobs.length === 0) return;

    let promotedCount = 0;

    const processDeps = db.transaction(() => {
      for (const { job_id } of dependentJobs) {
        // Count total dependencies
        const totalDeps = db.prepare(`
          SELECT COUNT(*) as cnt FROM job_dependencies WHERE job_id = ?
        `).get(job_id).cnt;

        // Count completed dependencies
        const completedDeps = db.prepare(`
          SELECT COUNT(*) as cnt FROM job_dependencies jd
          INNER JOIN jobs j ON jd.depends_on_job_id = j.id
          WHERE jd.job_id = ? AND j.status = 'completed'
        `).get(job_id).cnt;

        if (completedDeps >= totalDeps) {
          // All dependencies met — promote to queued
          db.prepare(`
            UPDATE jobs
            SET status = 'queued',
                updated_at = datetime('now')
            WHERE id = ? AND status = 'scheduled'
          `).run(job_id);

          db.prepare(`
            INSERT INTO job_logs (id, job_id, level, message, metadata, created_at)
            VALUES (?, ?, 'info', ?, ?, datetime('now'))
          `).run(
            uuidv4(),
            job_id,
            'All dependencies completed, job promoted to queued',
            JSON.stringify({ total_dependencies: totalDeps })
          );

          promotedCount++;
        }
      }
    });

    processDeps();

    if (promotedCount > 0) {
      console.log(`  [Scheduler] Promoted ${promotedCount} dependency-resolved job(s) to queued`);

      if (global.wsBroadcast) {
        global.wsBroadcast('scheduler:dependencies_resolved', { count: promotedCount });
      }
    }
  }

  /**
   * Calculate the next run time from a cron expression.
   * Uses a simple forward-scanning approach compatible with node-cron 5-field expressions.
   * @param {string} cronExpression - Standard 5-field cron expression
   * @returns {string} ISO datetime string for next run
   */
  _getNextCronRun(cronExpression) {
    // Validate the cron expression
    if (!cron.validate(cronExpression)) {
      console.warn(`[Scheduler] Invalid cron expression: "${cronExpression}", defaulting to +1 hour`);
      const fallback = new Date(Date.now() + 3600000);
      return fallback.toISOString().replace('T', ' ').slice(0, 19);
    }

    // Parse cron fields: minute hour day-of-month month day-of-week
    const fields = cronExpression.trim().split(/\s+/);
    const [minField, hourField, domField, monField, dowField] = fields;

    // Start scanning from the next minute
    const now = new Date();
    const candidate = new Date(now);
    candidate.setSeconds(0, 0);
    candidate.setMinutes(candidate.getMinutes() + 1);

    // Scan forward up to 366 days to find the next matching time
    const maxIterations = 366 * 24 * 60; // one year of minutes
    for (let i = 0; i < maxIterations; i++) {
      if (
        this._cronFieldMatches(monField, candidate.getMonth() + 1, 1, 12) &&
        this._cronFieldMatches(domField, candidate.getDate(), 1, 31) &&
        this._cronFieldMatches(dowField, candidate.getDay(), 0, 6) &&
        this._cronFieldMatches(hourField, candidate.getHours(), 0, 23) &&
        this._cronFieldMatches(minField, candidate.getMinutes(), 0, 59)
      ) {
        return candidate.toISOString().replace('T', ' ').slice(0, 19);
      }
      candidate.setMinutes(candidate.getMinutes() + 1);
    }

    // Fallback: 1 hour from now
    const fallback = new Date(Date.now() + 3600000);
    return fallback.toISOString().replace('T', ' ').slice(0, 19);
  }

  /**
   * Check if a cron field matches a given value.
   * Supports: * (any), specific numbers, comma lists, ranges (x-y), and steps (* /n).
   * @param {string} field - Cron field expression
   * @param {number} value - The current time component value
   * @param {number} min - Minimum valid value for this field
   * @param {number} max - Maximum valid value for this field
   * @returns {boolean}
   */
  _cronFieldMatches(field, value, min, max) {
    if (field === '*') return true;

    // Handle step values: */n or range/n
    if (field.includes('/')) {
      const [rangeStr, stepStr] = field.split('/');
      const step = parseInt(stepStr, 10);
      if (rangeStr === '*') {
        return value % step === 0;
      }
      // Range with step, e.g. 1-30/5
      if (rangeStr.includes('-')) {
        const [lo, hi] = rangeStr.split('-').map(Number);
        return value >= lo && value <= hi && (value - lo) % step === 0;
      }
    }

    // Handle comma-separated values
    const parts = field.split(',');
    for (const part of parts) {
      if (part.includes('-')) {
        const [lo, hi] = part.split('-').map(Number);
        if (value >= lo && value <= hi) return true;
      } else {
        if (parseInt(part, 10) === value) return true;
      }
    }

    return false;
  }
}

module.exports = { JobScheduler };
