const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { authenticate, validate } = require('../middleware/auth');

// All queue routes require authentication
router.use(authenticate);

// POST /api/queues - Create queue
router.post('/', validate({
  project_id: { required: true, type: 'string' },
  name: { required: true, type: 'string', minLength: 1, maxLength: 100 },
  description: { type: 'string', maxLength: 500 },
  priority: { type: 'number', min: -100, max: 100 },
  concurrency_limit: { type: 'number', min: 1, max: 1000 },
  max_job_timeout_ms: { type: 'number', min: 1000, max: 86400000 },
  rate_limit_max: { type: 'number', min: 1 },
  rate_limit_window_ms: { type: 'number', min: 1000 }
}), (req, res) => {
  try {
    const db = getDb();
    const {
      project_id, name, description, priority = 0, concurrency_limit = 5,
      max_job_timeout_ms = 300000, rate_limit_max, rate_limit_window_ms,
      retry_policy
    } = req.body;

    // Verify project exists and user has access
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(project_id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    // Check unique name within project
    const existing = db.prepare(
      'SELECT id FROM queues WHERE project_id = ? AND name = ?'
    ).get(project_id, name.trim());

    if (existing) {
      return res.status(409).json({ error: 'Queue name already exists in this project' });
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    let retryPolicyId = null;

    const createQueue = db.transaction(() => {
      // Create retry policy if provided
      if (retry_policy) {
        retryPolicyId = uuidv4();
        db.prepare(
          'INSERT INTO retry_policies (id, name, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          retryPolicyId,
          retry_policy.name || `${name.trim()}-retry`,
          retry_policy.strategy || 'exponential',
          retry_policy.max_attempts || 3,
          retry_policy.initial_delay_ms || 1000,
          retry_policy.max_delay_ms || 300000,
          retry_policy.multiplier || 2.0,
          now
        );
      }

      db.prepare(`
        INSERT INTO queues (id, project_id, name, description, priority, concurrency_limit, rate_limit_max, rate_limit_window_ms, retry_policy_id, max_job_timeout_ms, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, project_id, name.trim(), description || null, priority, concurrency_limit,
        rate_limit_max || null, rate_limit_window_ms || null, retryPolicyId, max_job_timeout_ms, now, now
      );

      // Create rate limit entry if configured
      if (rate_limit_max && rate_limit_window_ms) {
        db.prepare(
          'INSERT INTO rate_limits (id, queue_id, max_jobs, window_ms, current_count, window_start, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
        ).run(uuidv4(), id, rate_limit_max, rate_limit_window_ms, now, now);
      }
    });

    createQueue();

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:created', { queue });
    }

    res.status(201).json({ message: 'Queue created', queue });
  } catch (err) {
    console.error('Create queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create queue' });
  }
});

// GET /api/queues - List queues with stats
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const { project_id } = req.query;

    let queues;
    if (project_id) {
      // Verify access
      const project = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(project_id);
      if (!project) {
        return res.status(404).json({ error: 'Project not found' });
      }
      const membership = db.prepare(
        'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
      ).get(project.org_id, req.userId);
      if (!membership) {
        return res.status(403).json({ error: 'Not a member of this organization' });
      }

      queues = db.prepare(`
        SELECT q.*,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id) AS total_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'queued') AS queued_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'running') AS running_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'completed') AS completed_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'failed') AS failed_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'scheduled') AS scheduled_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'cancelled') AS cancelled_jobs
        FROM queues q
        WHERE q.project_id = ?
        ORDER BY q.priority DESC, q.created_at DESC
      `).all(project_id);
    } else {
      // All queues user has access to
      queues = db.prepare(`
        SELECT q.*,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id) AS total_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'queued') AS queued_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'running') AS running_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'completed') AS completed_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'failed') AS failed_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'scheduled') AS scheduled_jobs,
          (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'cancelled') AS cancelled_jobs
        FROM queues q
        JOIN projects p ON q.project_id = p.id
        JOIN org_members om ON p.org_id = om.org_id
        WHERE om.user_id = ?
        ORDER BY q.priority DESC, q.created_at DESC
      `).all(req.userId);
    }

    res.json({ queues });
  } catch (err) {
    console.error('List queues error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list queues' });
  }
});

// GET /api/queues/:id - Get queue detail with full stats
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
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

    // Get stats
    const stats = db.prepare(`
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
      FROM jobs WHERE queue_id = ?
    `).get(id);

    // Get retry policy if attached
    let retryPolicy = null;
    if (queue.retry_policy_id) {
      retryPolicy = db.prepare('SELECT * FROM retry_policies WHERE id = ?').get(queue.retry_policy_id);
    }

    // Get DLQ count
    const dlqCount = db.prepare(
      'SELECT COUNT(*) AS count FROM dead_letter_queue WHERE queue_id = ?'
    ).get(id).count;

    res.json({
      queue,
      stats,
      retry_policy: retryPolicy,
      dead_letter_count: dlqCount
    });
  } catch (err) {
    console.error('Get queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch queue' });
  }
});

// PATCH /api/queues/:id - Update queue config
router.patch('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { name, description, priority, concurrency_limit, max_job_timeout_ms, rate_limit_max, rate_limit_window_ms } = req.body;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    // Verify access
    const project = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(queue.project_id);
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);
    if (!membership || !['owner', 'admin'].includes(membership.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const updates = [];
    const params = [];

    if (name !== undefined) {
      const existing = db.prepare(
        'SELECT id FROM queues WHERE project_id = ? AND name = ? AND id != ?'
      ).get(queue.project_id, name.trim(), id);
      if (existing) {
        return res.status(409).json({ error: 'Queue name already exists in this project' });
      }
      updates.push('name = ?');
      params.push(name.trim());
    }
    if (description !== undefined) { updates.push('description = ?'); params.push(description); }
    if (priority !== undefined) { updates.push('priority = ?'); params.push(priority); }
    if (concurrency_limit !== undefined) { updates.push('concurrency_limit = ?'); params.push(concurrency_limit); }
    if (max_job_timeout_ms !== undefined) { updates.push('max_job_timeout_ms = ?'); params.push(max_job_timeout_ms); }
    if (rate_limit_max !== undefined) { updates.push('rate_limit_max = ?'); params.push(rate_limit_max); }
    if (rate_limit_window_ms !== undefined) { updates.push('rate_limit_window_ms = ?'); params.push(rate_limit_window_ms); }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    updates.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(id);

    db.prepare(`UPDATE queues SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updated = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:updated', { queue: updated });
    }

    res.json({ message: 'Queue updated', queue: updated });
  } catch (err) {
    console.error('Update queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to update queue' });
  }
});

// DELETE /api/queues/:id - Delete queue
router.delete('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    const project = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(queue.project_id);
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);
    if (!membership || !['owner', 'admin'].includes(membership.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    db.prepare('DELETE FROM queues WHERE id = ?').run(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:deleted', { id, project_id: queue.project_id });
    }

    res.json({ message: 'Queue deleted', id });
  } catch (err) {
    console.error('Delete queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to delete queue' });
  }
});

// POST /api/queues/:id/pause - Pause queue
router.post('/:id/pause', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    if (queue.is_paused) {
      return res.status(400).json({ error: 'Queue is already paused' });
    }

    db.prepare('UPDATE queues SET is_paused = 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:paused', { id, name: queue.name });
    }

    res.json({ message: 'Queue paused', id });
  } catch (err) {
    console.error('Pause queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to pause queue' });
  }
});

// POST /api/queues/:id/resume - Resume queue
router.post('/:id/resume', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    if (!queue.is_paused) {
      return res.status(400).json({ error: 'Queue is not paused' });
    }

    db.prepare('UPDATE queues SET is_paused = 0, updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:resumed', { id, name: queue.name });
    }

    res.json({ message: 'Queue resumed', id });
  } catch (err) {
    console.error('Resume queue error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to resume queue' });
  }
});

// POST /api/queues/:id/retry-policy - Set retry policy
router.post('/:id/retry-policy', validate({
  strategy: { type: 'string', enum: ['fixed', 'linear', 'exponential'] },
  max_attempts: { type: 'number', min: 1, max: 50 },
  initial_delay_ms: { type: 'number', min: 100 },
  max_delay_ms: { type: 'number', min: 100 },
  multiplier: { type: 'number', min: 1 }
}), (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { strategy = 'exponential', max_attempts = 3, initial_delay_ms = 1000, max_delay_ms = 300000, multiplier = 2.0 } = req.body;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    const now = new Date().toISOString();
    const policyId = uuidv4();

    const setPolicy = db.transaction(() => {
      db.prepare(
        'INSERT INTO retry_policies (id, name, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(policyId, `${queue.name}-retry`, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier, now);

      db.prepare('UPDATE queues SET retry_policy_id = ?, updated_at = ? WHERE id = ?').run(policyId, now, id);
    });

    setPolicy();

    const policy = db.prepare('SELECT * FROM retry_policies WHERE id = ?').get(policyId);

    if (global.wsBroadcast) {
      global.wsBroadcast('queue:retry_policy_set', { queue_id: id, policy });
    }

    res.json({ message: 'Retry policy set', retry_policy: policy });
  } catch (err) {
    console.error('Set retry policy error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to set retry policy' });
  }
});

// GET /api/queues/:id/stats - Detailed queue statistics
router.get('/:id/stats', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const queue = db.prepare('SELECT * FROM queues WHERE id = ?').get(id);
    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    // Status breakdown
    const statusBreakdown = db.prepare(`
      SELECT status, COUNT(*) AS count
      FROM jobs WHERE queue_id = ?
      GROUP BY status
    `).all(id);

    // Average execution time (completed jobs)
    const avgExecution = db.prepare(`
      SELECT AVG(je.duration_ms) AS avg_duration_ms,
             MIN(je.duration_ms) AS min_duration_ms,
             MAX(je.duration_ms) AS max_duration_ms
      FROM job_executions je
      JOIN jobs j ON je.job_id = j.id
      WHERE j.queue_id = ? AND je.status = 'completed'
    `).get(id);

    // Throughput — last hour
    const lastHourCompleted = db.prepare(`
      SELECT COUNT(*) AS count FROM jobs
      WHERE queue_id = ? AND status = 'completed'
        AND completed_at >= datetime('now', '-1 hour')
    `).get(id).count;

    const lastHourFailed = db.prepare(`
      SELECT COUNT(*) AS count FROM jobs
      WHERE queue_id = ? AND status = 'failed'
        AND completed_at >= datetime('now', '-1 hour')
    `).get(id).count;

    // DLQ
    const dlqCount = db.prepare(
      'SELECT COUNT(*) AS count FROM dead_letter_queue WHERE queue_id = ?'
    ).get(id).count;

    // Jobs by type
    const typeBreakdown = db.prepare(`
      SELECT type, COUNT(*) AS count
      FROM jobs WHERE queue_id = ?
      GROUP BY type
    `).all(id);

    res.json({
      queue_id: id,
      queue_name: queue.name,
      is_paused: !!queue.is_paused,
      status_breakdown: statusBreakdown,
      type_breakdown: typeBreakdown,
      execution: avgExecution,
      throughput: {
        last_hour: { completed: lastHourCompleted, failed: lastHourFailed }
      },
      dead_letter_count: dlqCount
    });
  } catch (err) {
    console.error('Queue stats error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch queue stats' });
  }
});

module.exports = router;
