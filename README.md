# Codity JobQ — Distributed Job Scheduling Platform

A production-inspired distributed job scheduling dashboard with real-time monitoring, worker management, and comprehensive job lifecycle tracking.

## 🚀 Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Start the server (seeds demo data automatically)
npm start

# 3. Open the dashboard
# http://localhost:3000
```

### Demo Credentials
- **Email:** `admin@codity.ai`
- **Password:** `admin123`

## 📁 Project Structure

```
Codity.ai/
├── server.js                    # Express server + WebSocket + bootstrap
├── config.js                    # Centralized configuration
├── package.json
├── src/
│   ├── db/
│   │   ├── schema.sql           # Full relational schema (15 tables)
│   │   ├── index.js             # SQLite connection + migration runner
│   │   └── seed.js              # Demo data seeder
│   ├── middleware/
│   │   └── auth.js              # JWT auth, RBAC, validation
│   ├── routes/
│   │   ├── auth.js              # Register, login, profile
│   │   ├── organizations.js     # Org CRUD + member management
│   │   ├── projects.js          # Project CRUD
│   │   ├── queues.js            # Queue config, pause/resume, stats
│   │   ├── jobs.js              # Job CRUD, batch, retry, cancel
│   │   ├── workers.js           # Worker monitoring + heartbeats
│   │   └── metrics.js           # Throughput, system health, timeline
│   ├── services/
│   │   └── jobScheduler.js      # Cron, delayed, dependency resolution
│   └── worker/
│       ├── retryStrategies.js   # Fixed, linear, exponential backoff
│       ├── jobExecutor.js       # Job execution + retry lifecycle
│       └── workerManager.js     # Worker pool, polling, heartbeats
└── public/
    ├── index.html               # SPA shell
    ├── css/styles.css           # 1700+ line premium dark theme
    └── js/
        ├── app.js               # Router, API client, WebSocket, auth
        └── components/
            ├── dashboard.js     # Overview + throughput chart
            ├── queues.js        # Queue management
            ├── jobs.js          # Job explorer + filters
            ├── workers.js       # Worker pool monitor
            ├── logs.js          # Real-time log viewer
            └── metrics.js       # Analytics + charts
```

## ✨ Features

### Core
- **Authentication** — JWT-based with register/login
- **Organizations & Projects** — Multi-tenant with RBAC (owner/admin/member)
- **Queue Management** — Priority, concurrency limits, pause/resume
- **Job Types** — Immediate, delayed, scheduled, recurring (cron), batch
- **Worker Pool** — Multi-worker polling, atomic claim, heartbeats
- **Job Lifecycle** — Queued → Claimed → Running → Completed/Failed/Dead
- **Retry Strategies** — Fixed, linear, exponential backoff with jitter
- **Dead Letter Queue** — Permanent failure tracking + manual retry

### Dashboard
- Real-time throughput charts (Canvas-based)
- Queue health visualization with status bars
- Worker pool monitor with heartbeat indicators
- Job explorer with filtering, pagination, and detail views
- Log viewer with level filtering and search
- Metrics analytics with donut/bar/line charts
- WebSocket live updates
- Premium glassmorphism dark theme

### API Endpoints (24+)
| Category | Endpoints |
|----------|-----------|
| Auth | `POST /register`, `POST /login`, `GET /me` |
| Organizations | `POST /`, `GET /`, `GET /:id`, member management |
| Projects | Full CRUD |
| Queues | CRUD + `pause`, `resume`, `stats`, `retry-policy` |
| Jobs | CRUD + `retry`, `cancel`, `batch`, `logs`, `executions` |
| Workers | `GET /`, `GET /:id`, `GET /:id/heartbeats` |
| Metrics | `throughput`, `system`, `queues`, `timeline` |

## 🗃️ Database Schema

15 tables with proper normalization, foreign keys, and indexes:
- `users`, `organizations`, `org_members`
- `projects`, `queues`, `retry_policies`
- `jobs`, `job_executions`, `job_logs`
- `scheduled_jobs`, `dead_letter_queue`
- `workers`, `worker_heartbeats`
- `job_dependencies`, `rate_limits`

## 🔧 Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | Server port |
| `JWT_SECRET` | (built-in) | JWT signing secret |
| `WORKER_COUNT` | 3 | Number of virtual workers |
| `WORKER_POLL_INTERVAL` | 2000 | Poll frequency (ms) |
| `HEARTBEAT_INTERVAL` | 5000 | Heartbeat frequency (ms) |
| `HEARTBEAT_TIMEOUT` | 30000 | Worker timeout (ms) |

## 🧪 Testing the System

After starting the server:

1. **Login** at `http://localhost:3000` with demo credentials
2. **Navigate to Queues** — see 5 pre-configured queues
3. **Create Jobs** — click "Create Job" and submit to any queue
4. **Watch Workers** — see workers claim and execute jobs in real-time
5. **Batch Create** — submit 10+ jobs at once and watch throughput
6. **Test Failures** — create a job with payload `{"fail": true}` to see retry behavior
7. **Monitor** — check Metrics page for throughput charts and health indicators

## License
MIT
