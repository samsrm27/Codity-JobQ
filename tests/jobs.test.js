const { getDb } = require('../src/db');
const uuid = require('uuid');

describe('Job Executor and Queues', () => {
  let db;
  let testQueueId;

  beforeAll(() => {
    db = getDb();
    testQueueId = uuid.v4();
    
    // Seed a test queue
    db.prepare(`
      INSERT INTO queues (id, project_id, name, slug, priority, concurrency_limit, is_paused, created_at, updated_at)
      VALUES (?, ?, 'Test Queue', 'test-queue', 10, 5, 0, datetime('now'), datetime('now'))
    `).run(testQueueId, uuid.v4());
  });

  afterAll(() => {
    // Cleanup
    db.prepare('DELETE FROM jobs WHERE queue_id = ?').run(testQueueId);
    db.prepare('DELETE FROM queues WHERE id = ?').run(testQueueId);
  });

  it('should create a job and atomic claim should succeed for only one worker', () => {
    const jobId = uuid.v4();
    
    // Insert a queued job
    db.prepare(`
      INSERT INTO jobs (id, queue_id, type, status, priority, payload, max_attempts, timeout_ms, created_at, updated_at)
      VALUES (?, ?, 'immediate', 'queued', 5, '{}', 3, 30000, datetime('now'), datetime('now'))
    `).run(jobId, testQueueId);

    // Simulate two workers trying to claim at the EXACT same time
    // Worker 1
    const claimQuery = `
      UPDATE jobs 
      SET status = 'claimed', updated_at = datetime('now')
      WHERE id = ? AND status = 'queued'
    `;
    
    const worker1Claim = db.prepare(claimQuery).run(jobId);
    
    // Worker 2
    const worker2Claim = db.prepare(claimQuery).run(jobId);

    // Worker 1 should have changed 1 row
    expect(worker1Claim.changes).toBe(1);
    
    // Worker 2 should have changed 0 rows because status is no longer 'queued'
    expect(worker2Claim.changes).toBe(0);

    // The job status should be claimed
    const job = db.prepare('SELECT status FROM jobs WHERE id = ?').get(jobId);
    expect(job.status).toBe('claimed');
  });
});
