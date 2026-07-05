const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { authenticate, validate } = require('../middleware/auth');

// All job routes require authentication
router.use(authenticate);

// POST /api/jobs - Create job
router.post('/', validate({
  queue_id: { required: true, type: 'string' },
  type: { type: 'string', enum: ['immediate', 'delayed', 'scheduled', 'recurring', 'batch'] },
  priority: { type: 'number', min: -100, max: 100 },
  payload: {},
  timeout_ms: { type: 'number', min: 1000, max: 86400000 },
  max_attempts: { type: 'number', min: 1, max: 50 }
}), (req, res) => {
  try {
    const db = getDb();
    const {
      queue_id, type = 'immediate', payload = {}, priority = 0,
      scheduled_at, cron_expression, timeout_ms = 300000, max_attempts = 3,
      idempotency_key, depends_on, batch_id
    } = req.body;

    // Verify queue exists
    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(queue_id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    // Verify access
    const project = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(queue.project_id);
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);
    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    // Check idempotency
    if (idempotency_key) {
      const existing = db.prepare('SELECT id, status FROM jobs WHERE idempotency_key = ?').get(idempotency_key);
      if (existing) {
        const existingJob = db.prepare('SELECT * FROM jobs WHERE id = ?').get(existing.id);
        return res.status(200).json({ message: 'Job already exists (idempotent)', job: existingJob, duplicate: true });
      }
    }

    const id = uuidv4();
    const now = new Date().toISOString();

    // Determine initial status
    let status = 'queued';
    if (type === 'scheduled' || type === 'delayed') {
      status = 'scheduled';
    }
    if (type === 'recurring') {
      status = 'scheduled';
    }

    const payloadStr = typeof payload === 'string' ? payload : JSON.stringify(payload);

    db.prepare(`
      INSERT INTO jobs (id, queue_id, type, status, priority, payload, attempt_count, max_attempts, scheduled_at, timeout_ms, cron_expression, batch_id, idempotency_key, depends_on, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, queue_id, type, status, priority, payloadStr, max_attempts,
      scheduled_at || null, timeout_ms, cron_expression || null,
      batch_id || null, idempotency_key || null, depends_on || null,
      req.userId, now, now
    );

    // Create scheduled_jobs entry for recurring/scheduled jobs
    if ((type === 'recurring' && cron_expression) || type === 'scheduled') {
      const nextRunAt = scheduled_at || now;
      db.prepare(
        'INSERT INTO scheduled_jobs (id, job_id, cron_expression, next_run_at, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
      ).run(uuidv4(), id, cron_expression || null, nextRunAt, now);
    }

    // Handle dependencies
    if (depends_on) {
      const depIds = Array.isArray(depends_on) ? depends_on : [depends_on];
      const insertDep = db.prepare(
        'INSERT INTO job_dependencies (job_id, depends_on_job_id, created_at) VALUES (?, ?, ?)'
      );
      for (const depId of depIds) {
        insertDep.run(id, depId, now);
      }
    }

    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('job:created', { job });
    }

    res.status(201).json({ message: 'Job created', job });
  } catch (err) {
    console.error('Create job error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create job' });
  }
});

// GET /api/jobs - List jobs with filtering, pagination, sorting
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const {
      queue_id, status, type,
      page = 1, limit = 20,
      sort_by = 'created_at', sort_order = 'desc'
    } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Validate sort fields
    const allowedSortFields = ['created_at', 'updated_at', 'priority', 'scheduled_at', 'started_at', 'completed_at'];
    const sortField = allowedSortFields.includes(sort_by) ? sort_by : 'created_at';
    const sortDir = sort_order.toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const conditions = [];
    const params = [];

    if (queue_id) {
      conditions.push('j.queue_id = ?');
      params.push(queue_id);
    }
    if (status) {
      const statuses = status.split(',').map(s => s.trim());
      conditions.push(`j.status IN (${statuses.map(() => '?').join(', ')})`);
      params.push(...statuses);
    }
    if (type) {
      conditions.push('j.type = ?');
      params.push(type);
    }

    // Access control: only jobs in queues the user has access to
    conditions.push(`
      EXISTS (
        SELECT 1 FROM queues q
        JOIN projects p ON q.project_id = p.id
        JOIN org_members om ON p.org_id = om.org_id
        WHERE q.id = j.queue_id AND om.user_id = ?
      )
    `);
    params.push(req.userId);

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Count total
    const countResult = db.prepare(`SELECT COUNT(*) AS total FROM jobs j ${whereClause}`).get(...params);
    const total = countResult.total;

    // Fetch jobs
    const jobs = db.prepare(`
      SELECT j.*, q.name AS queue_name
      FROM jobs j
      LEFT JOIN queues q ON j.queue_id = q.id
      ${whereClause}
      ORDER BY j.${sortField} ${sortDir}
      LIMIT ? OFFSET ?
    `).all(...params, limitNum, offset);

    res.json({
      jobs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        total_pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    console.error('List jobs error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list jobs' });
  }
});

// GET /api/jobs/:id - Get job detail with execution history
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const job = db.prepare(`
      SELECT j.*, q.name AS queue_name
      FROM jobs j
      LEFT JOIN queues q ON j.queue_id = q.id
      WHERE j.id = ?
    `).get(id);

    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    // Get execution history
    const executions = db.prepare(`
      SELECT * FROM job_executions
      WHERE job_id = ?
      ORDER BY attempt_number DESC
    `).all(id);

    // Get dependencies
    const dependencies = db.prepare(`
      SELECT jd.depends_on_job_id, j.status, j.type
      FROM job_dependencies jd
      JOIN jobs j ON jd.depends_on_job_id = j.id
      WHERE jd.job_id = ?
    `).all(id);

    // Get dependents
    const dependents = db.prepare(`
      SELECT jd.job_id, j.status, j.type
      FROM job_dependencies jd
      JOIN jobs j ON jd.job_id = j.id
      WHERE jd.depends_on_job_id = ?
    `).all(id);

    // Get scheduled job info
    let scheduledInfo = null;
    if (job.type === 'recurring' || job.type === 'scheduled') {
      scheduledInfo = db.prepare('SELECT * FROM scheduled_jobs WHERE job_id = ?').get(id);
    }

    // Parse payload
    try { job.payload = JSON.parse(job.payload); } catch (e) { /* keep as string */ }
    try { if (job.result) job.result = JSON.parse(job.result); } catch (e) { /* keep as string */ }

    res.json({
      job,
      executions,
      dependencies,
      dependents,
      scheduled_info: scheduledInfo
    });
  } catch (err) {
    console.error('Get job error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch job' });
  }
});

// POST /api/jobs/:id/retry - Retry failed job
router.post('/:id/retry', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    if (!['failed', 'timed_out', 'dead', 'cancelled'].includes(job.status)) {
      return res.status(400).json({ error: 'Job cannot be retried', message: `Job status is '${job.status}', only failed/timed_out/dead/cancelled jobs can be retried` });
    }

    const now = new Date().toISOString();

    db.prepare(`
      UPDATE jobs SET status = 'queued', error = NULL, result = NULL, started_at = NULL, completed_at = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, id);

    const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('job:retried', { job: updated });
    }

    res.json({ message: 'Job queued for retry', job: updated });
  } catch (err) {
    console.error('Retry job error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to retry job' });
  }
});

// POST /api/jobs/:id/cancel - Cancel pending/queued/scheduled job
router.post('/:id/cancel', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    if (!['queued', 'scheduled', 'claimed'].includes(job.status)) {
      return res.status(400).json({ error: 'Job cannot be cancelled', message: `Job status is '${job.status}', only queued/scheduled/claimed jobs can be cancelled` });
    }

    const now = new Date().toISOString();

    const cancelJob = db.transaction(() => {
      db.prepare(
        "UPDATE jobs SET status = 'cancelled', completed_at = ?, updated_at = ? WHERE id = ?"
      ).run(now, now, id);

      // Deactivate any scheduled entry
      db.prepare('UPDATE scheduled_jobs SET is_active = 0 WHERE job_id = ?').run(id);
    });

    cancelJob();

    const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('job:cancelled', { job: updated });
    }

    res.json({ message: 'Job cancelled', job: updated });
  } catch (err) {
    console.error('Cancel job error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to cancel job' });
  }
});

// GET /api/jobs/:id/logs - Get job logs
router.get('/:id/logs', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { level, page = 1, limit = 50 } = req.query;

    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(id);
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const conditions = ['job_id = ?'];
    const params = [id];

    if (level) {
      conditions.push('level = ?');
      params.push(level);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const total = db.prepare(`SELECT COUNT(*) AS count FROM job_logs ${whereClause}`).get(...params).count;

    const logs = db.prepare(`
      SELECT * FROM job_logs
      ${whereClause}
      ORDER BY created_at ASC
      LIMIT ? OFFSET ?
    `).all(...params, limitNum, offset);

    // Try to parse metadata JSON
    for (const log of logs) {
      try { if (log.metadata) log.metadata = JSON.parse(log.metadata); } catch (e) { /* keep as string */ }
    }

    res.json({
      logs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        total_pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    console.error('Get job logs error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch job logs' });
  }
});

// POST /api/jobs/batch - Batch create jobs
router.post('/batch', (req, res) => {
  try {
    const db = getDb();
    const { queue_id, jobs: jobInputs } = req.body;

    if (!queue_id) {
      return res.status(400).json({ error: 'queue_id is required' });
    }
    if (!Array.isArray(jobInputs) || jobInputs.length === 0) {
      return res.status(400).json({ error: 'jobs array is required and must not be empty' });
    }
    if (jobInputs.length > 1000) {
      return res.status(400).json({ error: 'Maximum 1000 jobs per batch' });
    }

    // Verify queue exists
    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(queue_id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    // Verify access
    const project = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(queue.project_id);
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);
    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    const batchId = uuidv4();
    const now = new Date().toISOString();
    const createdJobs = [];

    const insertBatch = db.transaction(() => {
      const insertStmt = db.prepare(`
        INSERT INTO jobs (id, queue_id, type, status, priority, payload, attempt_count, max_attempts, scheduled_at, timeout_ms, cron_expression, batch_id, idempotency_key, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const jobInput of jobInputs) {
        const jobId = uuidv4();
        const type = jobInput.type || 'immediate';
        const status = (type === 'scheduled' || type === 'delayed') ? 'scheduled' : 'queued';
        const payloadStr = typeof jobInput.payload === 'string' ? jobInput.payload : JSON.stringify(jobInput.payload || {});

        insertStmt.run(
          jobId, queue_id, type, status, jobInput.priority || 0,
          payloadStr, jobInput.max_attempts || 3,
          jobInput.scheduled_at || null, jobInput.timeout_ms || 300000,
          jobInput.cron_expression || null, batchId,
          jobInput.idempotency_key || null,
          req.userId, now, now
        );

        createdJobs.push({ id: jobId, type, status, priority: jobInput.priority || 0 });
      }
    });

    insertBatch();

    if (global.wsBroadcast) {
      global.wsBroadcast('jobs:batch_created', { batch_id: batchId, count: createdJobs.length, queue_id });
    }

    res.status(201).json({
      message: `${createdJobs.length} jobs created`,
      batch_id: batchId,
      jobs: createdJobs
    });
  } catch (err) {
    console.error('Batch create error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create batch jobs' });
  }
});

// GET /api/jobs/:id/executions - Get execution history
router.get('/:id/executions', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { page = 1, limit = 20 } = req.query;

    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(id);
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const total = db.prepare('SELECT COUNT(*) AS count FROM job_executions WHERE job_id = ?').get(id).count;

    const executions = db.prepare(`
      SELECT je.*, w.name AS worker_name, w.hostname AS worker_hostname
      FROM job_executions je
      LEFT JOIN workers w ON je.worker_id = w.id
      WHERE je.job_id = ?
      ORDER BY je.attempt_number DESC
      LIMIT ? OFFSET ?
    `).all(id, limitNum, offset);

    // Parse result/error JSON
    for (const exec of executions) {
      try { if (exec.result) exec.result = JSON.parse(exec.result); } catch (e) { /* keep */ }
    }

    res.json({
      executions,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        total_pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    console.error('Get executions error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch executions' });
  }
});

module.exports = router;
