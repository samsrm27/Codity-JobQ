// This file is the entry point for Vercel Serverless Functions
const app = require('../server');

// Ensure VERCEL env var is explicitly set so config.js knows to use /tmp for SQLite
process.env.VERCEL = '1';

// Export the Express app for Vercel's @vercel/node builder
module.exports = app;
