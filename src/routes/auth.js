const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const config = require('../../config');
const { getDb } = require('../db');
const { authenticate, validate } = require('../middleware/auth');

// POST /api/auth/register - Create a new user
router.post('/register', validate({
  email: { required: true, type: 'string', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  password: { required: true, type: 'string', minLength: 6, maxLength: 128 },
  name: { required: true, type: 'string', minLength: 1, maxLength: 100 }
}), (req, res) => {
  try {
    const db = getDb();
    const { email, password, name } = req.body;

    // Check if user already exists
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase().trim());
    if (existing) {
      return res.status(409).json({ error: 'User already exists', message: 'An account with this email already exists' });
    }

    const id = uuidv4();
    const passwordHash = bcrypt.hashSync(password, 10);
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO users (id, email, password_hash, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, email.toLowerCase().trim(), passwordHash, name.trim(), now, now);

    const token = jwt.sign({ userId: id }, config.JWT_SECRET, { expiresIn: config.JWT_EXPIRES_IN });

    res.status(201).json({
      message: 'User created successfully',
      user: { id, email: email.toLowerCase().trim(), name: name.trim(), created_at: now },
      token
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to create user' });
  }
});

// POST /api/auth/login - Authenticate user and return JWT
router.post('/login', validate({
  email: { required: true, type: 'string' },
  password: { required: true, type: 'string' }
}), (req, res) => {
  try {
    const db = getDb();
    const { email, password } = req.body;

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials', message: 'Email or password is incorrect' });
    }

    const validPassword = bcrypt.compareSync(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid credentials', message: 'Email or password is incorrect' });
    }

    const token = jwt.sign({ userId: user.id }, config.JWT_SECRET, { expiresIn: config.JWT_EXPIRES_IN });

    // Update last login
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatar_url: user.avatar_url,
        created_at: user.created_at
      },
      token
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to authenticate' });
  }
});

// GET /api/auth/me - Get current user profile
router.get('/me', authenticate, (req, res) => {
  try {
    const db = getDb();
    const user = db.prepare(
      'SELECT id, email, name, avatar_url, created_at, updated_at FROM users WHERE id = ?'
    ).get(req.userId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Get user's organizations
    const organizations = db.prepare(`
      SELECT o.id, o.name, o.slug, o.description, om.role, om.joined_at
      FROM organizations o
      JOIN org_members om ON o.id = om.org_id
      WHERE om.user_id = ?
      ORDER BY om.joined_at DESC
    `).all(req.userId);

    res.json({
      user: { ...user, organizations }
    });
  } catch (err) {
    console.error('Get profile error:', err.message);
    res.status(500).json({ error: 'Internal server error', message: 'Failed to fetch profile' });
  }
});

module.exports = router;
