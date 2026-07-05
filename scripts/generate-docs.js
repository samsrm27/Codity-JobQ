const fs = require('fs');
const docx = require('docx');
const path = require('path');

const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, BorderStyle, WidthType } = docx;

// Helper to create a section heading
function createHeading(text, level = HeadingLevel.HEADING_1) {
    return new Paragraph({
        text: text,
        heading: level,
        spacing: { before: 400, after: 200 }
    });
}

// Helper to create normal text
function createText(text, isBold = false) {
    return new Paragraph({
        children: [new TextRun({ text: text, bold: isBold, size: 24 })],
        spacing: { after: 120 }
    });
}

// Helper to create a simple table
function createTable(rows) {
    const tableRows = rows.map((row, rowIndex) => {
        return new TableRow({
            children: row.map(cell => new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: cell, bold: rowIndex === 0, size: 20 })] })],
                width: { size: 100 / row.length, type: WidthType.PERCENTAGE },
                shading: rowIndex === 0 ? { fill: "e0e0e0" } : undefined
            }))
        });
    });

    return new Table({
        rows: tableRows,
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
            top: { style: BorderStyle.SINGLE, size: 1, color: "aaaaaa" },
            bottom: { style: BorderStyle.SINGLE, size: 1, color: "aaaaaa" },
            left: { style: BorderStyle.SINGLE, size: 1, color: "aaaaaa" },
            right: { style: BorderStyle.SINGLE, size: 1, color: "aaaaaa" },
        }
    });
}

const doc = new Document({
    sections: [{
        properties: {},
        children: [
            createHeading("Codity JobQ Platform Documentation", HeadingLevel.TITLE),
            createText("Comprehensive documentation covering Architecture, Database Schema, API Reference, and Design Decisions.", false),
            
            // ARCHITECTURE
            createHeading("1. Architecture Diagram & Overview"),
            createText("Codity JobQ is a highly scalable distributed job scheduling platform consisting of three primary layers: Frontend (SPA), Backend (REST + WebSocket), and Worker Service (Virtual Polling Pool)."),
            createText("1. Frontend Dashboard: Built with vanilla JS and CSS, using a router and state manager to communicate with the REST API. Real-time updates are streamed via WebSocket.", false),
            createText("2. Backend API: An Express server connected to SQLite in WAL mode, handling Auth (JWT), Queues, and Jobs.", false),
            createText("3. Worker Pool: Multiple virtual workers run inside the Node process. They use setInterval to poll the database, enforcing concurrency limits, and use IMMEDIATE transactions to atomically claim jobs.", false),
            createText("4. Scheduler: A separate timer-based service that promotes delayed jobs and generates new job instances from recurring cron schedules.", false),

            // ER DIAGRAM
            createHeading("2. Database Schema (ER Diagram)"),
            createText("The platform uses SQLite with 15 normalized tables. Due to SQLite's single-writer nature, WAL (Write-Ahead Logging) is enabled for high concurrency."),
            createTable([
                ["Table Name", "Purpose", "Foreign Keys"],
                ["users", "Stores user accounts and hashed passwords", "None"],
                ["organizations", "Multi-tenant root container", "None"],
                ["projects", "Groups queues logically", "org_id -> organizations.id"],
                ["queues", "Holds configuration (priority, concurrency)", "project_id -> projects.id"],
                ["jobs", "The actual unit of work", "queue_id -> queues.id"],
                ["job_executions", "Tracks every attempt of a job", "job_id -> jobs.id"],
                ["job_logs", "Execution logging from workers", "job_id -> jobs.id"],
                ["scheduled_jobs", "Configurations for recurring cron jobs", "job_id -> jobs.id"],
                ["workers", "Active worker nodes in the pool", "current_job_id -> jobs.id"],
                ["worker_heartbeats", "Historical health logs of workers", "worker_id -> workers.id"]
            ]),

            // API DOCUMENTATION
            createHeading("3. API Documentation"),
            createText("The API uses JSON for all payloads. Protected routes require a Bearer token: `Authorization: Bearer <token>`."),
            
            createHeading("Auth Routes", HeadingLevel.HEADING_2),
            createText("POST /api/auth/register", true),
            createText("Payload: { name, email, password }. Returns: { token, user }", false),
            createText("POST /api/auth/login", true),
            createText("Payload: { email, password }. Returns: { token, user }", false),

            createHeading("Job Routes", HeadingLevel.HEADING_2),
            createText("POST /api/jobs", true),
            createText("Payload: { queue_id, type (immediate|delayed|scheduled), payload, priority }. Returns: { job }", false),
            createText("GET /api/jobs?queue_id=123&status=running", true),
            createText("Returns: { jobs: [...], pagination: {...} }", false),
            createText("POST /api/jobs/:id/retry", true),
            createText("Manually forces a retry of a failed or dead job. Returns: { job }", false),

            // DESIGN DECISIONS
            createHeading("4. Design Decisions & Trade-offs"),
            createText("Decision 1: SQLite with WAL vs Postgres/Redis", true),
            createText("To keep the system lightweight and self-contained, SQLite was chosen over Redis. To combat SQLite's locking issues under high concurrency, WAL (Write-Ahead Logging) mode is enabled. Atomic claims are achieved using IMMEDIATE transactions.", false),
            
            createText("Decision 2: Polling vs PubSub for Workers", true),
            createText("Workers use a database polling mechanism rather than a PubSub broker. While this increases read volume, a partial index on status='queued' makes this extremely fast. It also ensures jobs are never lost in transit if a worker crashes before saving state.", false),
            
            createText("Decision 3: Dead Letter Queue (DLQ)", true),
            createText("Instead of retrying jobs infinitely, jobs have a max_attempts threshold. Once exhausted, they are moved to status='dead' (DLQ). This prevents bad jobs from permanently blocking a queue.", false),
            
            createText("Decision 4: WebSocket Unidirectional Sync", true),
            createText("The WebSocket server only pushes data to the client (events like job:status, worker:heartbeat). All mutations occur via the REST API to ensure proper validation and auth middleware execution before hitting the database.", false)
        ]
    }]
});

Packer.toBuffer(doc).then((buffer) => {
    fs.writeFileSync(path.join(__dirname, 'Codity_JobQ_Documentation.docx'), buffer);
    console.log("Document created successfully as Codity_JobQ_Documentation.docx");
}).catch(err => {
    console.error("Error generating document:", err);
});
