// Ensure VERCEL env var is explicitly set so config.js knows to use /tmp for SQLite
// THIS MUST HAPPEN BEFORE REQUIRING SERVER
process.env.VERCEL = '1';

const app = require('../server');

// Export the Express app for Vercel's @vercel/node builder
module.exports = app;
