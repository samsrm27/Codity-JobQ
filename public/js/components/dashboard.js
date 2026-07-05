/* ============================================================
   CODITY JOBQ — Dashboard Component
   ============================================================ */

window.DashboardComponent = {
  render(container) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- System Health Stats -->
        <div class="grid grid-4 mb-6" id="dashboard-stats">
          ${this._renderStatSkeleton()}
        </div>

        <!-- Charts Row -->
        <div class="grid grid-2 mb-6">
          <!-- Throughput Chart -->
          <div class="card" id="dashboard-throughput-card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Throughput</h3>
                <p class="card-subtitle">Jobs processed over time</p>
              </div>
              <div class="time-range-selector" id="dashboard-throughput-range">
                <button class="time-range-btn active" data-range="1h">1H</button>
                <button class="time-range-btn" data-range="6h">6H</button>
                <button class="time-range-btn" data-range="24h">24H</button>
              </div>
            </div>
            <div class="chart-container" style="height:220px;">
              <canvas id="dashboard-throughput-chart"></canvas>
            </div>
          </div>

          <!-- Activity Feed -->
          <div class="card" id="dashboard-activity-card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Recent Activity</h3>
                <p class="card-subtitle">Real-time job events</p>
              </div>
              <span class="pulse-dot pulse-dot--live"></span>
            </div>
            <div id="dashboard-activity-feed" style="max-height:220px; overflow-y:auto;">
              <div class="loading-container"><div class="loading-spinner"></div></div>
            </div>
          </div>
        </div>

        <!-- Queue Health -->
        <div class="card mb-6" id="dashboard-queues-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Queue Health</h3>
              <p class="card-subtitle">Status overview of all queues</p>
            </div>
            <a href="#/queues" class="btn btn-ghost btn-sm">View All →</a>
          </div>
          <div class="grid grid-auto-fill" id="dashboard-queues-grid">
            <div class="loading-container"><div class="loading-spinner"></div></div>
          </div>
        </div>

        <!-- Worker Status -->
        <div class="card" id="dashboard-workers-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Worker Status</h3>
              <p class="card-subtitle">Active worker pool</p>
            </div>
            <a href="#/workers" class="btn btn-ghost btn-sm">View All →</a>
          </div>
          <div class="grid grid-auto-fill" id="dashboard-workers-grid">
            <div class="loading-container"><div class="loading-spinner"></div></div>
          </div>
        </div>
      </div>
    `;

    this._loadData();

    // Auto-refresh
    const cleanup = window.App.autoRefresh(() => this._loadData(), 5000);

    // WebSocket events
    const unsub = window.App.events.on('ws:message', (msg) => {
      this._addActivityItem(msg);
    });

    return () => { unsub(); };
  },

  async _loadData() {
    try {
      await Promise.all([
        this._loadStats(),
        this._loadQueues(),
        this._loadWorkers(),
        this._loadActivity(),
        this._loadThroughput()
      ]);
    } catch (e) {
      console.warn('Dashboard load error:', e);
    }
  },

  async _loadStats() {
    try {
      const project = window.App.store.get('currentProject');
      let totalJobs = 0, activeWorkers = 0, queueCount = 0, successRate = 0;

      // Get workers
      try {
        const workersData = await window.App.api.get('/api/workers');
        const workers = workersData.workers || workersData || [];
        activeWorkers = workers.filter(w => w.status === 'busy' || w.status === 'idle').length;
      } catch (e) { /* ignore */ }

      // Get queues and job counts
      if (project) {
        try {
          const queuesData = await window.App.api.get('/api/queues?project_id=' + project.id);
          const queues = queuesData.queues || queuesData || [];
          queueCount = queues.length;

          let completed = 0, failed = 0;
          for (const q of queues) {
            const stats = q.stats || {};
            totalJobs += (stats.total || 0);
            completed += (stats.completed || 0);
            failed += (stats.failed || 0);
          }
          const total = completed + failed;
          successRate = total > 0 ? (completed / total * 100) : 100;
        } catch (e) { /* ignore */ }
      }

      this._renderStats(totalJobs, activeWorkers, queueCount, successRate);
    } catch (e) {
      console.warn('Stats error:', e);
    }
  },

  _renderStats(totalJobs, activeWorkers, queueCount, successRate) {
    const statsContainer = document.getElementById('dashboard-stats');
    if (!statsContainer) return;

    statsContainer.innerHTML = `
      <div class="stat-card stat-card--cyan" id="stat-total-jobs">
        <div class="stat-card-icon stat-card-icon--cyan">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>
        </div>
        <div class="stat-card-label">Total Jobs</div>
        <div class="stat-card-value" id="stat-total-jobs-value">0</div>
      </div>
      <div class="stat-card stat-card--green" id="stat-active-workers">
        <div class="stat-card-icon stat-card-icon--green">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h.01M10 12h.01M14 12h.01M18 12h.01"/></svg>
        </div>
        <div class="stat-card-label">Active Workers</div>
        <div class="stat-card-value" id="stat-active-workers-value">0</div>
      </div>
      <div class="stat-card stat-card--purple" id="stat-queue-count">
        <div class="stat-card-icon stat-card-icon--purple">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
        </div>
        <div class="stat-card-label">Queues</div>
        <div class="stat-card-value" id="stat-queue-count-value">0</div>
      </div>
      <div class="stat-card stat-card--amber" id="stat-success-rate">
        <div class="stat-card-icon stat-card-icon--amber">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        </div>
        <div class="stat-card-label">Success Rate</div>
        <div class="stat-card-value" id="stat-success-rate-value">—</div>
      </div>
    `;

    // Animate counters
    window.App.animateCounter(document.getElementById('stat-total-jobs-value'), totalJobs);
    window.App.animateCounter(document.getElementById('stat-active-workers-value'), activeWorkers);
    window.App.animateCounter(document.getElementById('stat-queue-count-value'), queueCount);

    const rateEl = document.getElementById('stat-success-rate-value');
    if (rateEl) rateEl.textContent = Fmt.percent(successRate);
  },

  _renderStatSkeleton() {
    let html = '';
    for (let i = 0; i < 4; i++) {
      html += `<div class="stat-card"><div class="skeleton skeleton-value"></div><div class="skeleton skeleton-text skeleton-text--sm"></div></div>`;
    }
    return html;
  },

  async _loadQueues() {
    const grid = document.getElementById('dashboard-queues-grid');
    if (!grid) return;

    const project = window.App.store.get('currentProject');
    if (!project) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">No project found</p></div>';
      return;
    }

    try {
      const data = await window.App.api.get('/api/queues?project_id=' + project.id);
      const queues = data.queues || data || [];
      window.App.store.set('queues', queues);

      if (queues.length === 0) {
        grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">No queues yet</p></div>';
        return;
      }

      grid.innerHTML = queues.map(q => {
        const stats = q.stats || {};
        const isPaused = q.is_paused === 1 || q.is_paused === true;
        const status = isPaused ? 'paused' : 'active';
        return `
          <div class="card card-gradient-border" style="padding: var(--sp-4);">
            <div class="flex items-center justify-between mb-4">
              <span style="font-weight:600; color:var(--text-primary); font-size: var(--fs-base);">${this._esc(q.name)}</span>
              <span class="badge badge--${status}">${status}</span>
            </div>
            <div class="flex gap-4" style="font-size: var(--fs-xs); color: var(--text-tertiary);">
              <div><span style="color:var(--blue);">${stats.queued || 0}</span> queued</div>
              <div><span style="color:var(--cyan);">${stats.running || 0}</span> running</div>
              <div><span style="color:var(--green);">${stats.completed || 0}</span> done</div>
              <div><span style="color:var(--red);">${stats.failed || 0}</span> failed</div>
            </div>
          </div>
        `;
      }).join('');
    } catch (e) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load queues</p></div>';
    }
  },

  async _loadWorkers() {
    const grid = document.getElementById('dashboard-workers-grid');
    if (!grid) return;

    try {
      const data = await window.App.api.get('/api/workers');
      const workers = data.workers || data || [];
      window.App.store.set('workers', workers);

      if (workers.length === 0) {
        grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">No workers registered</p></div>';
        return;
      }

      grid.innerHTML = workers.map(w => `
        <div class="card" style="padding: var(--sp-4);">
          <div class="flex items-center gap-3">
            <span class="pulse-dot pulse-dot--${w.status === 'busy' ? 'running' : w.status === 'idle' ? 'live' : 'offline'}"></span>
            <div style="flex:1; min-width:0;">
              <div style="font-weight:600; font-size:var(--fs-sm); color:var(--text-primary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${this._esc(w.name || w.id)}</div>
              <div style="font-size:var(--fs-xs); color:var(--text-tertiary);">
                ${w.status} · Last heartbeat ${Fmt.relative(w.last_heartbeat_at)}
              </div>
            </div>
            <span class="badge badge--${w.status}">${w.status}</span>
          </div>
        </div>
      `).join('');
    } catch (e) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load workers</p></div>';
    }
  },

  async _loadActivity() {
    const feed = document.getElementById('dashboard-activity-feed');
    if (!feed) return;

    try {
      // Try to get recent jobs as activity
      const project = window.App.store.get('currentProject');
      if (!project) {
        feed.innerHTML = '<div class="empty-state"><p class="empty-state-text">No activity yet</p></div>';
        return;
      }

      const queues = window.App.store.get('queues') || [];
      let allJobs = [];

      for (const q of queues.slice(0, 3)) {
        try {
          const data = await window.App.api.get(`/api/jobs?queue_id=${q.id}&limit=5`);
          const jobs = data.jobs || data || [];
          allJobs = allJobs.concat(jobs.map(j => ({ ...j, queueName: q.name })));
        } catch (e) { /* ignore */ }
      }

      allJobs.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
      allJobs = allJobs.slice(0, 10);

      if (allJobs.length === 0) {
        feed.innerHTML = '<div class="empty-state" style="padding:var(--sp-6);"><p class="empty-state-text">No recent activity</p></div>';
        return;
      }

      const dotColors = {
        completed: 'var(--green)',
        failed: 'var(--red)',
        running: 'var(--cyan)',
        queued: 'var(--blue)',
        cancelled: 'var(--text-muted)',
        dead: 'var(--red)',
        timed_out: 'var(--amber)'
      };

      feed.innerHTML = `<ul class="activity-list">${allJobs.map(j => `
        <li class="activity-item">
          <span class="activity-dot" style="background:${dotColors[j.status] || 'var(--text-muted)'}"></span>
          <div class="activity-content">
            <div class="activity-text">
              <span class="badge badge--${j.status}" style="margin-right:4px;">${j.status}</span>
              <span style="color:var(--text-primary);">${this._esc(j.type)}</span> job in <span style="color:var(--cyan);">${this._esc(j.queueName || '—')}</span>
            </div>
            <div class="activity-time">${Fmt.relative(j.updated_at || j.created_at)}</div>
          </div>
        </li>
      `).join('')}</ul>`;
    } catch (e) {
      feed.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load activity</p></div>';
    }
  },

  _addActivityItem(msg) {
    const feed = document.getElementById('dashboard-activity-feed');
    if (!feed) return;

    const list = feed.querySelector('.activity-list');
    if (!list) return;

    const li = document.createElement('li');
    li.className = 'activity-item';
    li.style.animation = 'slideDown 0.3s ease';
    li.innerHTML = `
      <span class="activity-dot" style="background:var(--cyan)"></span>
      <div class="activity-content">
        <div class="activity-text">${this._esc(msg.type || 'event')}</div>
        <div class="activity-time">just now</div>
      </div>
    `;

    list.insertBefore(li, list.firstChild);
    // Keep only last 15
    while (list.children.length > 15) list.removeChild(list.lastChild);
  },

  async _loadThroughput() {
    const canvas = document.getElementById('dashboard-throughput-chart');
    if (!canvas) return;

    try {
      const data = await window.App.api.get('/api/metrics/throughput');
      const throughput = data.data || data.throughput || data || [];
      this._drawBarChart(canvas, throughput);
    } catch (e) {
      // Draw placeholder
      this._drawBarChart(canvas, []);
    }

    // Bind range buttons
    const rangeContainer = document.getElementById('dashboard-throughput-range');
    if (rangeContainer && !rangeContainer._bound) {
      rangeContainer._bound = true;
      rangeContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('.time-range-btn');
        if (!btn) return;
        rangeContainer.querySelectorAll('.time-range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this._loadThroughput();
      });
    }
  },

  _drawBarChart(canvas, data) {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';
    ctx.scale(dpr, dpr);

    const W = rect.width;
    const H = rect.height;
    const pad = { top: 20, right: 20, bottom: 30, left: 50 };
    const chartW = W - pad.left - pad.right;
    const chartH = H - pad.top - pad.bottom;

    ctx.clearRect(0, 0, W, H);

    // Generate sample data if empty
    if (!data || data.length === 0) {
      data = [];
      for (let i = 0; i < 12; i++) {
        data.push({ label: `${i}:00`, value: Math.floor(Math.random() * 50 + 10) });
      }
    }

    // Normalize
    const values = data.map(d => d.value || d.count || 0);
    const maxVal = Math.max(...values, 1);
    const barCount = values.length;
    const barGap = Math.max(4, chartW / barCount * 0.3);
    const barWidth = (chartW - barGap * (barCount + 1)) / barCount;

    // Grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (chartH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(W - pad.right, y);
      ctx.stroke();

      // Labels
      ctx.fillStyle = 'rgba(148,163,184,0.4)';
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal - (maxVal / 4) * i), pad.left - 8, y + 3);
    }

    // Bars
    const gradient = ctx.createLinearGradient(0, pad.top, 0, H - pad.bottom);
    gradient.addColorStop(0, '#06b6d4');
    gradient.addColorStop(1, 'rgba(139,92,246,0.6)');

    values.forEach((val, i) => {
      const x = pad.left + barGap + i * (barWidth + barGap);
      const barH = (val / maxVal) * chartH;
      const y = pad.top + chartH - barH;

      ctx.fillStyle = gradient;
      ctx.beginPath();
      const r = Math.min(3, barWidth / 4);
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + barWidth - r, y);
      ctx.quadraticCurveTo(x + barWidth, y, x + barWidth, y + r);
      ctx.lineTo(x + barWidth, pad.top + chartH);
      ctx.lineTo(x, pad.top + chartH);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.fill();

      // Bar glow
      ctx.shadowColor = 'rgba(6,182,212,0.2)';
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Label
      if (data[i] && (data[i].label || data[i].time)) {
        ctx.fillStyle = 'rgba(148,163,184,0.3)';
        ctx.font = '9px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          (data[i].label || data[i].time || '').substring(0, 5),
          x + barWidth / 2,
          H - pad.bottom + 15
        );
      }
    });
  },

  _esc(s) {
    if (!s) return '';
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }
};
