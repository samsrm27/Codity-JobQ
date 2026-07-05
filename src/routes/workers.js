const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { authenticate } = require('../middleware/auth');

// All worker routes require authentication
router.use(authenticate);

// GET /api/workers - List all workers with status
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const { status } = req.query;

    let workers;
    if (status) {
      workers = db.prepare(`
        SELECT w.*,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'running') AS active_jobs,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'completed') AS completed_jobs,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'failed') AS failed_jobs,
          (SELECT MAX(created_at) FROM worker_heartbeats WHERE worker_id = w.id) AS latest_heartbeat
        FROM workers w
        WHERE w.status = ?
        ORDER BY w.last_heartbeat_at DESC
      `).all(status);
    } else {
      workers = db.prepare(`
        SELECT w.*,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'running') AS active_jobs,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'completed') AS completed_jobs,
          (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'failed') AS failed_jobs,
          (SELECT MAX(created_at) FROM worker_heartbeats WHERE worker_id = w.id) AS latest_heartbeat
        FROM workers w
        ORDER BY w.last_heartbeat_at DESC
      `).all();
    }

    // Determine effective status based on heartbeat timeout
    const heartbeatTimeout = 30000; // 30 seconds
    const now = Date.now();
    for (const worker of workers) {
      if (worker.status !== 'offline') {
        const lastHeartbeat = new Date(worker.last_heartbeat_at).getTime();
        if (now - lastHeartbeat > heartbeatTimeout) {
          worker.effective_status = 'unresponsive';
        } else {
          worker.effective_status = worker.status;
        }
      } else {
        worker.effective_status = 'offline';
      }
    }

    const summary = {
      total: workers.length,
      idle: workers.filter(w => w.effective_status === 'idle').length,
      busy: workers.filter(w => w.effective_status === 'busy').length,
      draining: workers.filter(w => w.effective_status === 'draining').length,
      offline: workers.filter(w => w.effective_status === 'offline').length,
      unresponsive: workers.filter(w => w.effective_status === 'unresponsive').length
    };

    res.json({ workers, summary });
  } catch (err) {
    console.error('List workers error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list workers' });
  }
});

// GET /api/workers/:id - Get worker detail with recent heartbeats
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const worker = db.prepare(`
      SELECT w.*,
        (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'running') AS active_jobs,
        (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'completed') AS completed_jobs,
        (SELECT COUNT(*) FROM job_executions je WHERE je.worker_id = w.id AND je.status = 'failed') AS failed_jobs
      FROM workers w
      WHERE w.id = ?
    `).get(id);

    if (!worker) {
      return res.status(404).json({ error: 'Worker not found' });
    }

    // Get recent heartbeats (last 50)
    const heartbeats = db.prepare(`
      SELECT * FROM worker_heartbeats
      WHERE worker_id = ?
      ORDER BY created_at DESC
      LIMIT 50
    `).all(id);

    // Get recent executions
    const recentExecutions = db.prepare(`
      SELECT je.*, j.type AS job_type, j.queue_id, q.name AS queue_name
      FROM job_executions je
      JOIN jobs j ON je.job_id = j.id
      LEFT JOIN queues q ON j.queue_id = q.id
      WHERE je.worker_id = ?
      ORDER BY je.started_at DESC
      LIMIT 20
    `).all(id);

    // Current job info
    let currentJob = null;
    if (worker.current_job_id) {
      currentJob = db.prepare(`
        SELECT j.*, q.name AS queue_name
        FROM jobs j
        LEFT JOIN queues q ON j.queue_id = q.id
        WHERE j.id = ?
      `).get(worker.current_job_id);
      if (currentJob) {
        try { currentJob.payload = JSON.parse(currentJob.payload); } catch (e) { /* keep */ }
      }
    }

    res.json({
      worker,
      heartbeats,
      recent_executions: recentExecutions,
      current_job: currentJob
    });
  } catch (err) {
    console.error('Get worker error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch worker' });
  }
});

// GET /api/workers/:id/heartbeats - Get heartbeat history
router.get('/:id/heartbeats', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { page = 1, limit = 50 } = req.query;

    const worker = db.prepare('SELECT id FROM workers WHERE id = ?').get(id);
    if (!worker) {
      return res.status(404).json({ error: 'Worker not found' });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const total = db.prepare('SELECT COUNT(*) AS count FROM worker_heartbeats WHERE worker_id = ?').get(id).count;

    const heartbeats = db.prepare(`
      SELECT * FROM worker_heartbeats
      WHERE worker_id = ?
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(id, limitNum, offset);

    res.json({
      heartbeats,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        total_pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    console.error('Get heartbeats error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch heartbeats' });
  }
});

module.exports = router;
