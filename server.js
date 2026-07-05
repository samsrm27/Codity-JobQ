const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const config = require('./config');
const { initialize: initDb, close: closeDb } = require('./src/db');
const { seed } = require('./src/db/seed');

// Initialize Express
const app = express();
const server = http.createServer(app);

// WebSocket server
const wss = new WebSocketServer({ server, path: '/ws' });
const wsClients = new Set();

wss.on('connection', (ws) => {
  wsClients.add(ws);
  console.log(`🔌 WebSocket client connected (${wsClients.size} total)`);
  
  ws.on('close', () => {
    wsClients.delete(ws);
    console.log(`🔌 WebSocket client disconnected (${wsClients.size} total)`);
  });
  
  ws.on('error', () => wsClients.delete(ws));
});

// Broadcast to all connected WebSocket clients
function broadcast(type, data) {
  const message = JSON.stringify({ type, data, timestamp: new Date().toISOString() });
  for (const client of wsClients) {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(message);
    }
  }
}

// Make broadcast available globally
global.wsBroadcast = broadcast;

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (!req.path.startsWith('/api/workers/heartbeat')) {
      console.log(`${req.method} ${req.path} ${res.statusCode} ${duration}ms`);
    }
  });
  next();
});

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Initialize database
initDb();
seed();

// API Routes
app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/organizations', require('./src/routes/organizations'));
app.use('/api/projects', require('./src/routes/projects'));
app.use('/api/queues', require('./src/routes/queues'));
app.use('/api/jobs', require('./src/routes/jobs'));
app.use('/api/workers', require('./src/routes/workers'));
app.use('/api/metrics', require('./src/routes/metrics'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    workers: global.workerManager ? global.workerManager.getStats() : null
  });
});

// 404 handler for API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found', path: req.path });
});

// SPA fallback — serve index.html for all non-API routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('❌ Unhandled error:', err.message);
  console.error(err.stack);
  res.status(500).json({ 
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong'
  });
});

// Start server only if run directly (not imported as a module by Vercel)
if (require.main === module) {
  server.listen(config.PORT, () => {
    console.log(`\n🚀 Codity JobQ Server running on http://localhost:${config.PORT}`);
    console.log(`📊 Dashboard: http://localhost:${config.PORT}`);
    console.log(`🔌 WebSocket: ws://localhost:${config.PORT}/ws`);
    console.log(`📡 API: http://localhost:${config.PORT}/api\n`);
    
    // Start worker manager
    const { WorkerManager } = require('./src/worker/workerManager');
    const workerManager = new WorkerManager(config.WORKER_COUNT);
    global.workerManager = workerManager;
    workerManager.start();
    
    // Start job scheduler
    const { JobScheduler } = require('./src/services/jobScheduler');
    const scheduler = new JobScheduler();
    global.jobScheduler = scheduler;
    scheduler.start();
  });
}

// Graceful shutdown
function gracefulShutdown(signal) {
  console.log(`\n⚠️  ${signal} received. Shutting down gracefully...`);
  
  if (global.workerManager) {
    global.workerManager.stop();
  }
  if (global.jobScheduler) {
    global.jobScheduler.stop();
  }
  
  server.close(() => {
    closeDb();
    console.log('👋 Server stopped');
    process.exit(0);
  });

  // Force exit after 10 seconds
  setTimeout(() => {
    console.error('⚠️  Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  console.error('💥 Uncaught exception:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('💥 Unhandled rejection:', err);
});

module.exports = app;
