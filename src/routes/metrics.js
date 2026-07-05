const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { authenticate } = require('../middleware/auth');

// All metrics routes require authentication
router.use(authenticate);

// GET /api/metrics/throughput - Jobs completed/failed per time period
router.get('/throughput', (req, res) => {
  try {
    const db = getDb();
    const { period = '24h', interval = 'hour' } = req.query;

    // Determine time window
    let timeFilter;
    switch (period) {
      case '1h':  timeFilter = "datetime('now', '-1 hour')"; break;
      case '6h':  timeFilter = "datetime('now', '-6 hours')"; break;
      case '12h': timeFilter = "datetime('now', '-12 hours')"; break;
      case '24h': timeFilter = "datetime('now', '-24 hours')"; break;
      case '7d':  timeFilter = "datetime('now', '-7 days')"; break;
      case '30d': timeFilter = "datetime('now', '-30 days')"; break;
      default:    timeFilter = "datetime('now', '-24 hours')";
    }

    // Determine grouping format
    let groupFormat;
    switch (interval) {
      case 'minute': groupFormat = '%Y-%m-%d %H:%M'; break;
      case 'hour':   groupFormat = '%Y-%m-%d %H:00'; break;
      case 'day':    groupFormat = '%Y-%m-%d'; break;
      default:       groupFormat = '%Y-%m-%d %H:00';
    }

    const throughput = db.prepare(`
      SELECT
        strftime('${groupFormat}', completed_at) AS time_bucket,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status = 'timed_out' THEN 1 ELSE 0 END) AS timed_out,
        COUNT(*) AS total
      FROM jobs
      WHERE completed_at >= ${timeFilter}
        AND status IN ('completed', 'failed', 'timed_out')
      GROUP BY time_bucket
      ORDER BY time_bucket ASC
    `).all();

    // Overall totals for the period
    const totals = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status = 'timed_out' THEN 1 ELSE 0 END) AS timed_out,
        COUNT(*) AS total
      FROM jobs
      WHERE completed_at >= ${timeFilter}
        AND status IN ('completed', 'failed', 'timed_out')
    `).get();

    res.json({
      period,
      interval,
      throughput,
      totals
    });
  } catch (err) {
    console.error('Throughput metrics error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch throughput metrics' });
  }
});

// GET /api/metrics/system - System health summary
router.get('/system', (req, res) => {
  try {
    const db = getDb();

    // Queue summary
    const queueSummary = db.prepare(`
      SELECT
        COUNT(*) AS total_queues,
        SUM(CASE WHEN is_paused = 1 THEN 1 ELSE 0 END) AS paused_queues,
        SUM(CASE WHEN is_paused = 0 THEN 1 ELSE 0 END) AS active_queues
      FROM queues
    `).get();

    // Worker summary
    const workerSummary = db.prepare(`
      SELECT
        COUNT(*) AS total_workers,
        SUM(CASE WHEN status = 'idle' THEN 1 ELSE 0 END) AS idle,
        SUM(CASE WHEN status = 'busy' THEN 1 ELSE 0 END) AS busy,
        SUM(CASE WHEN status = 'draining' THEN 1 ELSE 0 END) AS draining,
        SUM(CASE WHEN status = 'offline' THEN 1 ELSE 0 END) AS offline
      FROM workers
    `).get();

    // Job summary
    const jobSummary = db.prepare(`
      SELECT
        COUNT(*) AS total_jobs,
        SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
        SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END) AS scheduled,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
        SUM(CASE WHEN status = 'timed_out' THEN 1 ELSE 0 END) AS timed_out,
        SUM(CASE WHEN status = 'dead' THEN 1 ELSE 0 END) AS dead,
        SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) AS claimed
      FROM jobs
    `).get();

    // DLQ count
    const dlqCount = db.prepare('SELECT COUNT(*) AS count FROM dead_letter_queue').get().count;

    // Recent activity — last hour
    const recentJobs = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        COUNT(*) AS created
      FROM jobs
      WHERE created_at >= datetime('now', '-1 hour')
    `).get();

    // Uptime
    const uptime = process.uptime();

    res.json({
      status: 'healthy',
      uptime_seconds: Math.floor(uptime),
      queues: queueSummary,
      workers: workerSummary,
      jobs: jobSummary,
      dead_letter_queue: { count: dlqCount },
      recent_activity: recentJobs,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error('System metrics error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch system metrics' });
  }
});

// GET /api/metrics/queues - Per-queue metrics
router.get('/queues', (req, res) => {
  try {
    const db = getDb();

    const queues = db.prepare(`
      SELECT
        q.id,
        q.name,
        q.project_id,
        p.name AS project_name,
        q.is_paused,
        q.priority,
        q.concurrency_limit,
        COUNT(j.id) AS total_jobs,
        SUM(CASE WHEN j.status = 'queued' THEN 1 ELSE 0 END) AS queued,
        SUM(CASE WHEN j.status = 'running' THEN 1 ELSE 0 END) AS running,
        SUM(CASE WHEN j.status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN j.status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN j.status = 'scheduled' THEN 1 ELSE 0 END) AS scheduled
      FROM queues q
      LEFT JOIN jobs j ON j.queue_id = q.id
      JOIN projects p ON q.project_id = p.id
      JOIN org_members om ON p.org_id = om.org_id
      WHERE om.user_id = ?
      GROUP BY q.id
      ORDER BY q.priority DESC, q.name ASC
    `).all(req.userId);

    // Get average execution time per queue
    const executionStats = db.prepare(`
      SELECT
        j.queue_id,
        AVG(je.duration_ms) AS avg_duration_ms,
        MIN(je.duration_ms) AS min_duration_ms,
        MAX(je.duration_ms) AS max_duration_ms,
        COUNT(je.id) AS total_executions
      FROM job_executions je
      JOIN jobs j ON je.job_id = j.id
      WHERE je.status = 'completed'
      GROUP BY j.queue_id
    `).all();

    const executionMap = {};
    for (const stat of executionStats) {
      executionMap[stat.queue_id] = stat;
    }

    // Merge execution stats
    for (const queue of queues) {
      queue.execution_stats = executionMap[queue.id] || {
        avg_duration_ms: null,
        min_duration_ms: null,
        max_duration_ms: null,
        total_executions: 0
      };
    }

    res.json({ queues });
  } catch (err) {
    console.error('Queue metrics error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch queue metrics' });
  }
});

// GET /api/metrics/timeline - Job execution timeline data
router.get('/timeline', (req, res) => {
  try {
    const db = getDb();
    const { period = '24h', limit = 100 } = req.query;
    const limitNum = Math.min(500, Math.max(1, parseInt(limit, 10) || 100));

    let timeFilter;
    switch (period) {
      case '1h':  timeFilter = "datetime('now', '-1 hour')"; break;
      case '6h':  timeFilter = "datetime('now', '-6 hours')"; break;
      case '12h': timeFilter = "datetime('now', '-12 hours')"; break;
      case '24h': timeFilter = "datetime('now', '-24 hours')"; break;
      case '7d':  timeFilter = "datetime('now', '-7 days')"; break;
      case '30d': timeFilter = "datetime('now', '-30 days')"; break;
      default:    timeFilter = "datetime('now', '-24 hours')";
    }

    const timeline = db.prepare(`
      SELECT
        je.id AS execution_id,
        je.job_id,
        j.type AS job_type,
        j.queue_id,
        q.name AS queue_name,
        je.worker_id,
        w.name AS worker_name,
        je.status,
        je.attempt_number,
        je.started_at,
        je.completed_at,
        je.duration_ms
      FROM job_executions je
      JOIN jobs j ON je.job_id = j.id
      LEFT JOIN queues q ON j.queue_id = q.id
      LEFT JOIN workers w ON je.worker_id = w.id
      WHERE je.started_at >= ${timeFilter}
      ORDER BY je.started_at DESC
      LIMIT ?
    `).all(limitNum);

    // Status distribution for the period
    const statusDist = db.prepare(`
      SELECT status, COUNT(*) AS count
      FROM job_executions
      WHERE started_at >= ${timeFilter}
      GROUP BY status
    `).all();

    res.json({
      period,
      timeline,
      status_distribution: statusDist,
      total: timeline.length
    });
  } catch (err) {
    console.error('Timeline metrics error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch timeline data' });
  }
});

module.exports = router;
