const jwt = require('jsonwebtoken');
const config = require('../../config');
const { getDb } = require('../db');

// JWT authentication middleware
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ 
      error: 'Authentication required',
      message: 'Please provide a valid Bearer token in the Authorization header'
    });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    const db = getDb();
    const user = db.prepare('SELECT id, email, name, avatar_url, created_at FROM users WHERE id = ?').get(decoded.userId);
    
    if (!user) {
      return res.status(401).json({ error: 'User not found' });
    }
    
    req.user = user;
    req.userId = user.id;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', message: 'Please login again' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Optional auth - sets user if token present, continues otherwise
function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    const db = getDb();
    req.user = db.prepare('SELECT id, email, name, avatar_url, created_at FROM users WHERE id = ?').get(decoded.userId);
    req.userId = req.user?.id;
  } catch (err) {
    // Token invalid but auth is optional
  }
  next();
}

// RBAC middleware - check org membership and role
function requireOrgRole(...roles) {
  return (req, res, next) => {
    const orgId = req.params.orgId || req.body.org_id;
    if (!orgId) {
      return res.status(400).json({ error: 'Organization ID required' });
    }

    const db = getDb();
    const membership = db.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    ).get(orgId, req.userId);

    if (!membership) {
      return res.status(403).json({ error: 'Not a member of this organization' });
    }

    if (roles.length > 0 && !roles.includes(membership.role)) {
      return res.status(403).json({ 
        error: 'Insufficient permissions',
        message: `Required role: ${roles.join(' or ')}. Your role: ${membership.role}`
      });
    }

    req.orgRole = membership.role;
    next();
  };
}

// Request validation middleware
function validate(schema) {
  return (req, res, next) => {
    const errors = [];
    for (const [field, rules] of Object.entries(schema)) {
      const value = req.body[field];
      
      if (rules.required && (value === undefined || value === null || value === '')) {
        errors.push(`${field} is required`);
        continue;
      }
      
      if (value !== undefined && value !== null) {
        if (rules.type === 'string' && typeof value !== 'string') {
          errors.push(`${field} must be a string`);
        }
        if (rules.type === 'number' && typeof value !== 'number') {
          errors.push(`${field} must be a number`);
        }
        if (rules.type === 'boolean' && typeof value !== 'boolean') {
          errors.push(`${field} must be a boolean`);
        }
        if (rules.minLength && typeof value === 'string' && value.length < rules.minLength) {
          errors.push(`${field} must be at least ${rules.minLength} characters`);
        }
        if (rules.maxLength && typeof value === 'string' && value.length > rules.maxLength) {
          errors.push(`${field} must be at most ${rules.maxLength} characters`);
        }
        if (rules.enum && !rules.enum.includes(value)) {
          errors.push(`${field} must be one of: ${rules.enum.join(', ')}`);
        }
        if (rules.min !== undefined && typeof value === 'number' && value < rules.min) {
          errors.push(`${field} must be at least ${rules.min}`);
        }
        if (rules.max !== undefined && typeof value === 'number' && value > rules.max) {
          errors.push(`${field} must be at most ${rules.max}`);
        }
        if (rules.pattern && typeof value === 'string' && !rules.pattern.test(value)) {
          errors.push(`${field} format is invalid`);
        }
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }
    next();
  };
}

module.exports = { authenticate, optionalAuth, requireOrgRole, validate };
