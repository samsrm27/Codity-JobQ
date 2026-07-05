const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { authenticate, validate, requireOrgRole } = require('../middleware/auth');

// All org routes require authentication
router.use(authenticate);

// POST /api/organizations - Create organization
router.post('/', validate({
  name: { required: true, type: 'string', minLength: 1, maxLength: 100 },
  slug: { required: true, type: 'string', minLength: 1, maxLength: 50, pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
  description: { type: 'string', maxLength: 500 }
}), (req, res) => {
  try {
    const db = getDb();
    const { name, slug, description } = req.body;

    // Check slug uniqueness
    const existing = db.prepare('SELECT id FROM organizations WHERE slug = ?').get(slug);
    if (existing) {
      return res.status(409).json({ error: 'Slug already taken', message: 'An organization with this slug already exists' });
    }

    const id = uuidv4();
    const now = new Date().toISOString();

    const createOrg = db.transaction(() => {
      db.prepare(
        'INSERT INTO organizations (id, name, slug, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, name.trim(), slug, description || null, req.userId, now, now);

      // Creator becomes owner
      db.prepare(
        'INSERT INTO org_members (org_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
      ).run(id, req.userId, 'owner', now);
    });

    createOrg();

    const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(id);

    if (global.wsBroadcast) {
      global.wsBroadcast('organization:created', { organization: org });
    }

    res.status(201).json({ message: 'Organization created', organization: org });
  } catch (err) {
    console.error('Create org error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create organization' });
  }
});

// GET /api/organizations - List user's organizations
router.get('/', (req, res) => {
  try {
    const db = getDb();

    const organizations = db.prepare(`
      SELECT o.*, om.role AS user_role,
        (SELECT COUNT(*) FROM org_members WHERE org_id = o.id) AS member_count,
        (SELECT COUNT(*) FROM projects WHERE org_id = o.id) AS project_count
      FROM organizations o
      JOIN org_members om ON o.id = om.org_id
      WHERE om.user_id = ?
      ORDER BY o.created_at DESC
    `).all(req.userId);

    res.json({ organizations });
  } catch (err) {
    console.error('List orgs error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list organizations' });
  }
});

// GET /api/organizations/:orgId - Get organization details
router.get('/:orgId', (req, res) => {
  try {
    const db = getDb();
    const { orgId } = req.params;

    const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
    if (!org) {
      return res.status(404).json({ error: 'Organization not found' });
    }

    // Check membership
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(orgId, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    const memberCount = db.prepare('SELECT COUNT(*) AS count FROM org_members WHERE org_id = ?').get(orgId).count;
    const projectCount = db.prepare('SELECT COUNT(*) AS count FROM projects WHERE org_id = ?').get(orgId).count;

    res.json({
      organization: {
        ...org,
        user_role: membership.role,
        member_count: memberCount,
        project_count: projectCount
      }
    });
  } catch (err) {
    console.error('Get org error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch organization' });
  }
});

// POST /api/organizations/:orgId/members - Add member to organization
router.post('/:orgId/members', requireOrgRole('owner', 'admin'), validate({
  email: { required: true, type: 'string' },
  role: { type: 'string', enum: ['admin', 'member'] }
}), (req, res) => {
  try {
    const db = getDb();
    const { orgId } = req.params;
    const { email, role = 'member' } = req.body;

    // Find user by email
    const user = db.prepare('SELECT id, email, name FROM users WHERE email = ?').get(email.toLowerCase().trim());
    if (!user) {
      return res.status(404).json({ error: 'User not found', message: 'No user found with this email' });
    }

    // Check if already a member
    const existing = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(orgId, user.id);

    if (existing) {
      return res.status(409).json({ error: 'Already a member', message: 'This user is already a member of the organization' });
    }

    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO org_members (org_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
    ).run(orgId, user.id, role, now);

    if (global.wsBroadcast) {
      global.wsBroadcast('organization:member_added', { org_id: orgId, user: { id: user.id, email: user.email, name: user.name }, role });
    }

    res.status(201).json({
      message: 'Member added successfully',
      member: { user_id: user.id, email: user.email, name: user.name, role, joined_at: now }
    });
  } catch (err) {
    console.error('Add member error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to add member' });
  }
});

// GET /api/organizations/:orgId/members - List organization members
router.get('/:orgId/members', (req, res) => {
  try {
    const db = getDb();
    const { orgId } = req.params;

    // Check membership
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(orgId, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    const members = db.prepare(`
      SELECT u.id, u.email, u.name, u.avatar_url, om.role, om.joined_at
      FROM org_members om
      JOIN users u ON om.user_id = u.id
      WHERE om.org_id = ?
      ORDER BY om.joined_at ASC
    `).all(orgId);

    res.json({ members });
  } catch (err) {
    console.error('List members error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to list members' });
  }
});

module.exports = router;
