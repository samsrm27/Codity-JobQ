const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { authenticate, validate } = require('../middleware/auth');

// All project routes require authentication
router.use(authenticate);

// POST /api/projects - Create project
router.post('/', validate({
  org_id: { required: true, type: 'string' },
  name: { required: true, type: 'string', minLength: 1, maxLength: 100 },
  description: { type: 'string', maxLength: 500 }
}), (req, res) => {
  try {
    const db = getDb();
    const { org_id, name, description } = req.body;

    // Verify org membership
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(org_id, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    // Check unique name within org
    const existing = db.prepare(
      'SELECT id FROM projects WHERE org_id = ? AND name = ?'
    ).get(org_id, name.trim());

    if (existing) {
      return res.status(409).json({ error: 'Project name already exists in this organization' });
    }

    const id = uuidv4();
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO projects (id, org_id, name, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, org_id, name.trim(), description || null, req.userId, now, now);

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('project:created', { project });
    }

    res.status(201).json({ message: 'Project created', project });
  } catch (err) {
    console.error('Create project error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create project' });
  }
});

// GET /api/projects - List projects (filter by org_id query param)
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const { org_id } = req.query;

    let projects;
    if (org_id) {
      // Check org membership
      const membership = db.prepare(
        'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
      ).get(org_id, req.userId);

      if (!membership) {
        return res.status(403).json({ error: 'Not a member of this organization' });
      }

      projects = db.prepare(`
        SELECT p.*,
          (SELECT COUNT(*) FROM queues WHERE project_id = p.id) AS queue_count,
          (SELECT COUNT(*) FROM jobs j JOIN queues q ON j.queue_id = q.id WHERE q.project_id = p.id) AS job_count
        FROM projects p
        WHERE p.org_id = ?
        ORDER BY p.created_at DESC
      `).all(org_id);
    } else {
      // All projects the user has access to
      projects = db.prepare(`
        SELECT p.*,
          (SELECT COUNT(*) FROM queues WHERE project_id = p.id) AS queue_count,
          (SELECT COUNT(*) FROM jobs j JOIN queues q ON j.queue_id = q.id WHERE q.project_id = p.id) AS job_count
        FROM projects p
        JOIN org_members om ON p.org_id = om.org_id
        WHERE om.user_id = ?
        ORDER BY p.created_at DESC
      `).all(req.userId);
    }

    res.json({ projects });
  } catch (err) {
    console.error('List projects error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list projects' });
  }
});

// GET /api/projects/:id - Get project detail
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Check org membership
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    // Get queues for this project
    const queues = db.prepare(`
      SELECT q.*,
        (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id) AS total_jobs,
        (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'running') AS running_jobs,
        (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'queued') AS queued_jobs,
        (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'failed') AS failed_jobs,
        (SELECT COUNT(*) FROM jobs WHERE queue_id = q.id AND status = 'completed') AS completed_jobs
      FROM queues q
      WHERE q.project_id = ?
      ORDER BY q.priority DESC, q.created_at DESC
    `).all(id);

    res.json({
      project: { ...project, user_role: membership.role },
      queues
    });
  } catch (err) {
    console.error('Get project error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch project' });
  }
});

// PATCH /api/projects/:id - Update project
router.patch('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { name, description } = req.body;

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Check org membership (admin or owner)
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);

    if (!membership || !['owner', 'admin'].includes(membership.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const updates = [];
    const params = [];

    if (name !== undefined) {
      // Check uniqueness within org
      const existing = db.prepare(
        'SELECT id FROM projects WHERE org_id = ? AND name = ? AND id != ?'
      ).get(project.org_id, name.trim(), id);
      if (existing) {
        return res.status(409).json({ error: 'Project name already exists in this organization' });
      }
      updates.push('name = ?');
      params.push(name.trim());
    }
    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    updates.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(id);

    db.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('project:updated', { project: updated });
    }

    res.json({ message: 'Project updated', project: updated });
  } catch (err) {
    console.error('Update project error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to update project' });
  }
});

// DELETE /api/projects/:id - Delete project
router.delete('/:id', (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Check org membership (admin or owner)
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(project.org_id, req.userId);

    if (!membership || !['owner', 'admin'].includes(membership.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    db.prepare('DELETE FROM projects WHERE id = ?').run(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('project:deleted', { id, org_id: project.org_id });
    }

    res.json({ message: 'Project deleted', id });
  } catch (err) {
    console.error('Delete project error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to delete project' });
  }
});

module.exports = router;
