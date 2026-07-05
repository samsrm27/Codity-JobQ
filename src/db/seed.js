const { getDb } = require('./index');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');

function seed() {
  const db = getDb();

  // Check if already seeded
  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@codity.ai');
  if (existingUser) {
    console.log('⚡ Database already seeded, skipping...');
    return;
  }

  // Use hardcoded UUIDs so that if Vercel spins up multiple stateless containers, 
  // the seeded admin user always has the exact same ID, keeping JWTs valid across instances.
  const userId = '950f3325-e152-45e6-a9fe-8f6182a6635e';
  const orgId = '75d1f1c8-8df0-4b2e-a578-831412b1d30f';
  const projectId = 'b45c2299-1a93-4a11-b0db-6a7f0581452e';
  const passwordHash = bcrypt.hashSync('admin123', 10);

  const seedData = db.transaction(() => {
    // Create demo user
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name) 
      VALUES (?, ?, ?, ?)
    `).run(userId, 'admin@codity.ai', passwordHash, 'Admin User');

    // Create demo organization
    db.prepare(`
      INSERT INTO organizations (id, name, slug, description, created_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(orgId, 'Codity', 'codity', 'Default organization', userId);

    // Add user as owner
    db.prepare(`
      INSERT INTO org_members (org_id, user_id, role)
      VALUES (?, ?, ?)
    `).run(orgId, userId, 'owner');

    // Create demo project
    db.prepare(`
      INSERT INTO projects (id, org_id, name, description, created_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(projectId, orgId, 'Default Project', 'Demo project for testing', userId);

    // Create retry policies
    const fixedRetryId = uuidv4();
    const linearRetryId = uuidv4();
    const exponentialRetryId = uuidv4();

    db.prepare(`
      INSERT INTO retry_policies (id, name, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(fixedRetryId, 'Fixed 5s', 'fixed', 3, 5000, 5000, 1.0);

    db.prepare(`
      INSERT INTO retry_policies (id, name, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(linearRetryId, 'Linear Backoff', 'linear', 5, 1000, 30000, 1.0);

    db.prepare(`
      INSERT INTO retry_policies (id, name, strategy, max_attempts, initial_delay_ms, max_delay_ms, multiplier)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(exponentialRetryId, 'Exponential Backoff', 'exponential', 5, 1000, 300000, 2.0);

    // Create demo queues
    const queues = [
      { name: 'email-notifications', desc: 'Email sending queue', priority: 10, concurrency: 5, retryId: exponentialRetryId },
      { name: 'image-processing', desc: 'Image resize and transform', priority: 5, concurrency: 3, retryId: linearRetryId },
      { name: 'data-export', desc: 'CSV/PDF export jobs', priority: 3, concurrency: 2, retryId: fixedRetryId },
      { name: 'webhook-delivery', desc: 'Outbound webhook delivery', priority: 8, concurrency: 10, retryId: exponentialRetryId },
      { name: 'report-generation', desc: 'Analytics report generation', priority: 1, concurrency: 1, retryId: linearRetryId },
    ];

    for (const q of queues) {
      const queueId = uuidv4();
      db.prepare(`
        INSERT INTO queues (id, project_id, name, description, priority, concurrency_limit, retry_policy_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(queueId, projectId, q.name, q.desc, q.priority, q.concurrency, q.retryId);
    }

    console.log('🌱 Seed data created:');
    console.log(`   User: admin@codity.ai / admin123`);
    console.log(`   Org: Codity`);
    console.log(`   Project: Default Project`);
    console.log(`   Queues: ${queues.map(q => q.name).join(', ')}`);
  });

  seedData();
}

// Run if called directly
if (require.main === module) {
  const { initialize } = require('./index');
  initialize();
  seed();
  console.log('✅ Seeding complete');
  process.exit(0);
}

module.exports = { seed };
