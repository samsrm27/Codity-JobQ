const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const config = require('../../config');

let db = null;

function getDb() {
  if (db) return db;

  // Ensure data directory exists
  const dataDir = path.dirname(config.DB_PATH);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  db = new Database(config.DB_PATH);

  // Performance optimizations
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -64000'); // 64MB cache

  return db;
}

function initialize() {
  const database = getDb();
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf-8');

  // Split and execute statements (skip PRAGMA lines - already set)
  const statements = schema
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0 && !s.startsWith('PRAGMA'));

  const runMigration = database.transaction(() => {
    for (const stmt of statements) {
      try {
        database.exec(stmt + ';');
      } catch (err) {
        // Ignore "already exists" errors for idempotency
        if (!err.message.includes('already exists')) {
          console.error(`Migration error: ${err.message}`);
          console.error(`Statement: ${stmt.substring(0, 100)}...`);
        }
      }
    }
  });

  runMigration();
  console.log('✅ Database initialized successfully');
  return database;
}

function close() {
  if (db) {
    db.close();
    db = null;
    console.log('📦 Database connection closed');
  }
}

module.exports = { getDb, initialize, close };
