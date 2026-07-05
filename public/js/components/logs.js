/* ============================================================
   CODITY JOBQ — Logs Component
   ============================================================ */

window.LogsComponent = {
  _autoScroll: true,
  _filters: { job_id: '', level: '', search: '' },

  render(container, params) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- Header -->
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 style="color:var(--text-primary);font-weight:700;">Execution Logs</h2>
            <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">Real-time log viewer across all jobs</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="pulse-dot pulse-dot--live"></span>
            <span style="font-size:var(--fs-sm);color:var(--text-tertiary);" id="logs-live-label">Live</span>
            <button class="btn btn-ghost btn-sm" id="logs-clear-btn">Clear</button>
          </div>
        </div>

        <!-- Filters -->
        <div class="flex items-center gap-3 mb-4 flex-wrap">
          <div style="position:relative;flex:1;max-width:300px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="2" style="position:absolute;left:12px;top:50%;transform:translateY(-50%);"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input class="form-input" id="logs-search" placeholder="Search logs..." style="padding-left:36px;font-size:var(--fs-sm);" />
          </div>
          <select class="form-input" id="logs-level-filter" style="max-width:140px;font-size:var(--fs-sm);">
            <option value="">All Levels</option>
            <option value="debug">Debug</option>
            <option value="info">Info</option>
            <option value="warn">Warning</option>
            <option value="error">Error</option>
          </select>
          <input class="form-input" id="logs-job-filter" placeholder="Job ID filter..." style="max-width:200px;font-size:var(--fs-sm);" />
          <div style="flex:1;"></div>
          <span id="logs-count" style="font-size:var(--fs-sm);color:var(--text-tertiary);">0 entries</span>
        </div>

        <!-- Log Feed -->
        <div class="card" style="overflow:hidden;">
          <div id="logs-feed" style="height:500px;overflow-y:auto;padding:var(--sp-3);font-family:'JetBrains Mono',monospace,Consolas,'Courier New';">
            <div class="loading-container"><div class="loading-spinner"></div></div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between mt-3">
          <label class="flex items-center gap-2" style="font-size:var(--fs-sm);color:var(--text-tertiary);cursor:pointer;">
            <input type="checkbox" id="logs-autoscroll" checked style="accent-color:var(--cyan);" />
            Auto-scroll
          </label>
          <button class="btn btn-ghost btn-sm" id="logs-load-more-btn">Load More</button>
        </div>
      </div>
    `;

    this._setupEvents();
    this._loadLogs();

    const cleanup = window.App.autoRefresh(() => this._loadLogs(), 4000);

    const unsub = window.App.events.on('ws:job_log', (data) => {
      this._appendLogEntry(data);
    });

    return () => { unsub(); };
  },

  _setupEvents() {
    document.getElementById('logs-clear-btn').addEventListener('click', () => {
      const feed = document.getElementById('logs-feed');
      if (feed) feed.innerHTML = '<div style="text-align:center;padding:var(--sp-8);color:var(--text-tertiary);font-size:var(--fs-sm);">Logs cleared — waiting for new entries...</div>';
    });

    document.getElementById('logs-autoscroll').addEventListener('change', (e) => {
      this._autoScroll = e.target.checked;
    });

    const feed = document.getElementById('logs-feed');
    if (feed) {
      feed.addEventListener('mouseenter', () => { this._autoScroll = false; document.getElementById('logs-autoscroll').checked = false; });
      feed.addEventListener('mouseleave', () => { this._autoScroll = true; document.getElementById('logs-autoscroll').checked = true; });
    }

    document.getElementById('logs-level-filter').addEventListener('change', (e) => {
      this._filters.level = e.target.value;
      this._loadLogs();
    });

    let searchTimeout;
    document.getElementById('logs-search').addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        this._filters.search = e.target.value.trim().toLowerCase();
        this._applyFilters();
      }, 300);
    });

    document.getElementById('logs-job-filter').addEventListener('input', (e) => {
      this._filters.job_id = e.target.value.trim();
      this._loadLogs();
    });

    document.getElementById('logs-load-more-btn').addEventListener('click', () => this._loadLogs(true));
  },

  async _loadLogs(append) {
    const feed = document.getElementById('logs-feed');
    if (!feed) return;

    if (!append) {
      feed.innerHTML = '';
    }

    try {
      const queues = window.App.store.get('queues') || [];
      let allLogs = [];

      // Fetch recent jobs and their logs
      for (const q of queues.slice(0, 5)) {
        try {
          const jobsData = await window.App.api.get(`/api/jobs?queue_id=${q.id}&limit=10`);
          const jobs = jobsData.jobs || jobsData || [];

          for (const job of jobs.slice(0, 5)) {
            try {
              const logsData = await window.App.api.get(`/api/jobs/${job.id}/logs`);
              const logs = logsData.logs || logsData || [];
              allLogs = allLogs.concat(logs.map(l => ({
                ...l,
                jobId: job.id,
                queueName: q.name
              })));
            } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      }

      // Sort by created_at desc
      allLogs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      // Apply level filter
      if (this._filters.level) {
        allLogs = allLogs.filter(l => l.level === this._filters.level);
      }

      const countEl = document.getElementById('logs-count');
      if (countEl) countEl.textContent = `${allLogs.length} entries`;

      if (allLogs.length === 0) {
        feed.innerHTML = `
          <div style="text-align:center;padding:var(--sp-8);color:var(--text-tertiary);">
            <div style="font-size:24px;margin-bottom:var(--sp-2);">📋</div>
            <p style="font-size:var(--fs-sm);">No log entries found</p>
            <p style="font-size:var(--fs-xs);">Logs appear as jobs are executed by workers</p>
          </div>`;
        return;
      }

      feed.innerHTML = allLogs.map(l => this._renderLogEntry(l)).join('');

      if (this._autoScroll) {
        feed.scrollTop = feed.scrollHeight;
      }
    } catch (e) {
      feed.innerHTML = `<div style="padding:var(--sp-4);color:var(--red);font-size:var(--fs-sm);">Failed to load logs: ${this._esc(e.message)}</div>`;
    }
  },

  _renderLogEntry(log) {
    const levelColors = {
      debug: { bg: 'rgba(148,163,184,0.08)', text: 'var(--text-tertiary)', border: 'rgba(148,163,184,0.2)' },
      info: { bg: 'rgba(6,182,212,0.06)', text: 'var(--cyan)', border: 'rgba(6,182,212,0.15)' },
      warn: { bg: 'rgba(245,158,11,0.06)', text: 'var(--amber)', border: 'rgba(245,158,11,0.15)' },
      error: { bg: 'rgba(239,68,68,0.06)', text: 'var(--red)', border: 'rgba(239,68,68,0.15)' }
    };
    const colors = levelColors[log.level] || levelColors.info;
    const search = this._filters.search;
    const message = this._esc(log.message || '');
    const highlighted = search ? message.replace(new RegExp(`(${search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark style="background:var(--amber);color:#000;border-radius:2px;padding:0 2px;">$1</mark>') : message;

    return `
      <div class="log-entry" data-level="${log.level}" style="display:flex;align-items:flex-start;gap:var(--sp-3);padding:var(--sp-2) var(--sp-3);margin-bottom:2px;border-radius:var(--br-sm);background:${colors.bg};border-left:3px solid ${colors.border};transition:background 0.15s;font-size:12px;line-height:1.5;" onmouseenter="this.style.background='${colors.bg.replace('0.06','0.12').replace('0.08','0.16')}'" onmouseleave="this.style.background='${colors.bg}'">
        <span style="min-width:42px;text-align:center;padding:1px 6px;border-radius:var(--br-sm);font-size:10px;font-weight:600;text-transform:uppercase;color:${colors.text};background:${colors.border};letter-spacing:0.5px;">${log.level}</span>
        <span style="min-width:70px;color:var(--text-tertiary);font-size:11px;">${Fmt.time(log.created_at)}</span>
        <span style="min-width:70px;color:var(--cyan);font-size:11px;" title="${this._esc(log.jobId || '')}">${log.jobId ? Fmt.truncateId(log.jobId) : '—'}</span>
        <span style="flex:1;color:var(--text-secondary);word-break:break-word;">${highlighted}</span>
        ${log.queueName ? `<span style="font-size:10px;color:var(--text-tertiary);white-space:nowrap;">${this._esc(log.queueName)}</span>` : ''}
      </div>
    `;
  },

  _appendLogEntry(data) {
    const feed = document.getElementById('logs-feed');
    if (!feed) return;

    const entry = document.createElement('div');
    entry.innerHTML = this._renderLogEntry(data);
    feed.appendChild(entry.firstElementChild);

    // Keep max 500 entries
    while (feed.children.length > 500) feed.removeChild(feed.firstChild);

    if (this._autoScroll) {
      feed.scrollTop = feed.scrollHeight;
    }

    const countEl = document.getElementById('logs-count');
    if (countEl) countEl.textContent = `${feed.children.length} entries`;
  },

  _applyFilters() {
    const feed = document.getElementById('logs-feed');
    if (!feed) return;
    const search = this._filters.search;

    feed.querySelectorAll('.log-entry').forEach(entry => {
      const text = entry.textContent.toLowerCase();
      const matchesSearch = !search || text.includes(search);
      entry.style.display = matchesSearch ? 'flex' : 'none';
    });
  },

  _esc(s) {
    if (!s) return '';
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }
};
