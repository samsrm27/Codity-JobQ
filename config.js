const path = require('path');

module.exports = {
  PORT: process.env.PORT || 3000,
  JWT_SECRET: process.env.JWT_SECRET || 'codity-jobq-super-secret-key-change-in-production',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '24h',
  DB_PATH: process.env.DB_PATH || (process.env.VERCEL ? path.join('/tmp', 'jobq.db') : path.join(__dirname, 'data', 'jobq.db')),
  WORKER_COUNT: parseInt(process.env.WORKER_COUNT || '3', 10),
  WORKER_POLL_INTERVAL: parseInt(process.env.WORKER_POLL_INTERVAL || '2000', 10),
  HEARTBEAT_INTERVAL: parseInt(process.env.HEARTBEAT_INTERVAL || '5000', 10),
  HEARTBEAT_TIMEOUT: parseInt(process.env.HEARTBEAT_TIMEOUT || '30000', 10),
  JOB_DEFAULT_TIMEOUT: parseInt(process.env.JOB_DEFAULT_TIMEOUT || '300000', 10),
  MAX_RETRY_ATTEMPTS: parseInt(process.env.MAX_RETRY_ATTEMPTS || '5', 10),
  SCHEDULER_INTERVAL: parseInt(process.env.SCHEDULER_INTERVAL || '5000', 10),
  RATE_LIMIT_WINDOW: parseInt(process.env.RATE_LIMIT_WINDOW || '60000', 10),
};
