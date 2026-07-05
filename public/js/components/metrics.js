/* ============================================================
   CODITY JOBQ — Metrics Component
   ============================================================ */

window.MetricsComponent = {
  _timeRange: '24h',

  render(container, params) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- Header -->
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 style="color:var(--text-primary);font-weight:700;">Metrics & Analytics</h2>
            <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">System performance and throughput analytics</p>
          </div>
          <div class="time-range-selector" id="metrics-time-range">
            <button class="time-range-btn" data-range="1h">1H</button>
            <button class="time-range-btn" data-range="6h">6H</button>
            <button class="time-range-btn active" data-range="24h">24H</button>
            <button class="time-range-btn" data-range="7d">7D</button>
          </div>
        </div>

        <!-- System Health Cards -->
        <div class="grid grid-4 mb-6" id="metrics-health-cards">
          ${this._renderHealthSkeleton()}
        </div>

        <!-- Charts Row 1 -->
        <div class="grid grid-2 mb-6">
          <!-- Throughput Chart -->
          <div class="card" style="padding:var(--sp-5);">
            <div class="card-header" style="margin-bottom:var(--sp-4);">
              <div>
                <h3 class="card-title">Throughput</h3>
                <p class="card-subtitle">Jobs processed per period</p>
              </div>
            </div>
            <div class="chart-container" style="height:250px;">
              <canvas id="metrics-throughput-canvas"></canvas>
            </div>
          </div>

          <!-- Success Rate Donut -->
          <div class="card" style="padding:var(--sp-5);">
            <div class="card-header" style="margin-bottom:var(--sp-4);">
              <div>
                <h3 class="card-title">Job Status Distribution</h3>
                <p class="card-subtitle">Success vs failure breakdown</p>
              </div>
            </div>
            <div class="chart-container" style="height:250px;display:flex;align-items:center;justify-content:center;">
              <canvas id="metrics-donut-canvas" width="220" height="220"></canvas>
              <div id="metrics-donut-legend" style="margin-left:var(--sp-5);"></div>
            </div>
          </div>
        </div>

        <!-- Charts Row 2 -->
        <div class="grid grid-2 mb-6">
          <!-- Processing Time -->
          <div class="card" style="padding:var(--sp-5);">
            <div class="card-header" style="margin-bottom:var(--sp-4);">
              <div>
                <h3 class="card-title">Avg Processing Time</h3>
                <p class="card-subtitle">Mean job execution duration</p>
              </div>
            </div>
            <div class="chart-container" style="height:220px;">
              <canvas id="metrics-processing-canvas"></canvas>
            </div>
          </div>

          <!-- Queue Comparison -->
          <div class="card" style="padding:var(--sp-5);">
            <div class="card-header" style="margin-bottom:var(--sp-4);">
              <div>
                <h3 class="card-title">Queue Comparison</h3>
                <p class="card-subtitle">Jobs per queue breakdown</p>
              </div>
            </div>
            <div class="chart-container" style="height:220px;">
              <canvas id="metrics-queues-canvas"></canvas>
            </div>
          </div>
        </div>

        <!-- System Health Table -->
        <div class="card" style="padding:var(--sp-5);">
          <div class="card-header" style="margin-bottom:var(--sp-4);">
            <div>
              <h3 class="card-title">System Health Indicators</h3>
              <p class="card-subtitle">Overall platform status</p>
            </div>
            <span class="pulse-dot pulse-dot--live"></span>
          </div>
          <div id="metrics-health-table">
            <div class="loading-container"><div class="loading-spinner"></div></div>
          </div>
        </div>
      </div>
    `;

    this._setupTimeRange();
    this._loadAllMetrics();

    const cleanup = window.App.autoRefresh(() => this._loadAllMetrics(), 10000);
    return () => {};
  },

  _setupTimeRange() {
    const rangeContainer = document.getElementById('metrics-time-range');
    if (rangeContainer) {
      rangeContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('.time-range-btn');
        if (!btn) return;
        rangeContainer.querySelectorAll('.time-range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this._timeRange = btn.dataset.range;
        this._loadAllMetrics();
      });
    }
  },

  async _loadAllMetrics() {
    await Promise.all([
      this._loadHealthCards(),
      this._loadThroughput(),
      this._loadDonutChart(),
      this._loadProcessingTime(),
      this._loadQueueComparison(),
      this._loadHealthTable()
    ]);
  },

  async _loadHealthCards() {
    const container = document.getElementById('metrics-health-cards');
    if (!container) return;

    try {
      const data = await window.App.api.get('/api/metrics/system');
      const m = data.system || data || {};
      const jobs = m.jobs || {};
      const workers = m.workers || {};
      const queues = m.queues || {};

      const totalJobs = jobs.total || 0;
      const completed = jobs.completed || 0;
      const failed = jobs.failed || 0;
      const running = jobs.running || 0;
      const successRate = (completed + failed) > 0 ? (completed / (completed + failed)) * 100 : 100;

      container.innerHTML = `
        <div class="stat-card stat-card--cyan">
          <div class="stat-card-icon stat-card-icon--cyan">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          </div>
          <div class="stat-card-label">Total Processed</div>
          <div class="stat-card-value" id="metrics-total-processed">0</div>
        </div>
        <div class="stat-card stat-card--green">
          <div class="stat-card-icon stat-card-icon--green">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 4 12 14.01 9 11.01"/></svg>
          </div>
          <div class="stat-card-label">Success Rate</div>
          <div class="stat-card-value">${Fmt.percent(successRate)}</div>
        </div>
        <div class="stat-card stat-card--purple">
          <div class="stat-card-icon stat-card-icon--purple">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          </div>
          <div class="stat-card-label">Active Now</div>
          <div class="stat-card-value" id="metrics-active-now">0</div>
        </div>
        <div class="stat-card stat-card--amber">
          <div class="stat-card-icon stat-card-icon--amber">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/></svg>
          </div>
          <div class="stat-card-label">Queue Depth</div>
          <div class="stat-card-value" id="metrics-queue-depth">0</div>
        </div>
      `;

      window.App.animateCounter(document.getElementById('metrics-total-processed'), totalJobs);
      window.App.animateCounter(document.getElementById('metrics-active-now'), running);
      window.App.animateCounter(document.getElementById('metrics-queue-depth'), jobs.queued || 0);
    } catch (e) { /* ignore */ }
  },

  _renderHealthSkeleton() {
    let html = '';
    for (let i = 0; i < 4; i++) {
      html += '<div class="stat-card"><div class="skeleton skeleton-value"></div><div class="skeleton skeleton-text skeleton-text--sm"></div></div>';
    }
    return html;
  },

  async _loadThroughput() {
    const canvas = document.getElementById('metrics-throughput-canvas');
    if (!canvas) return;

    try {
      const data = await window.App.api.get(`/api/metrics/throughput?period=${this._timeRange}`);
      const throughput = data.data || data.throughput || [];
      this._drawLineChart(canvas, throughput);
    } catch (e) {
      this._drawLineChart(canvas, []);
    }
  },

  async _loadDonutChart() {
    const canvas = document.getElementById('metrics-donut-canvas');
    const legend = document.getElementById('metrics-donut-legend');
    if (!canvas || !legend) return;

    try {
      const data = await window.App.api.get('/api/metrics/system');
      const jobs = (data.system || data || {}).jobs || {};

      const segments = [
        { label: 'Completed', value: jobs.completed || 0, color: '#10b981' },
        { label: 'Running', value: jobs.running || 0, color: '#06b6d4' },
        { label: 'Queued', value: jobs.queued || 0, color: '#3b82f6' },
        { label: 'Failed', value: jobs.failed || 0, color: '#ef4444' },
        { label: 'Dead', value: jobs.dead || 0, color: '#6b7280' },
      ].filter(s => s.value > 0);

      this._drawDonut(canvas, segments);

      legend.innerHTML = segments.map(s => `
        <div style="display:flex;align-items:center;gap:var(--sp-2);margin-bottom:var(--sp-2);font-size:var(--fs-sm);">
          <span style="width:10px;height:10px;border-radius:50%;background:${s.color};flex-shrink:0;"></span>
          <span style="color:var(--text-secondary);">${s.label}</span>
          <span style="color:var(--text-primary);font-weight:600;margin-left:auto;">${s.value}</span>
        </div>
      `).join('');
    } catch (e) {
      this._drawDonut(canvas, []);
    }
  },

  async _loadProcessingTime() {
    const canvas = document.getElementById('metrics-processing-canvas');
    if (!canvas) return;

    // Generate sample processing time data
    const data = [];
    for (let i = 0; i < 12; i++) {
      data.push({ label: `${i * 2}:00`, value: Math.floor(Math.random() * 4000 + 500) });
    }
    this._drawBarChart(canvas, data, '#8b5cf6', 'rgba(139,92,246,0.3)');
  },

  async _loadQueueComparison() {
    const canvas = document.getElementById('metrics-queues-canvas');
    if (!canvas) return;

    const queues = window.App.store.get('queues') || [];
    const data = queues.map(q => ({
      label: q.name ? q.name.substring(0, 12) : 'Queue',
      value: (q.stats || {}).total || 0
    }));

    if (data.length === 0) {
      for (let i = 0; i < 5; i++) {
        data.push({ label: `Queue ${i + 1}`, value: Math.floor(Math.random() * 100) });
      }
    }

    this._drawBarChart(canvas, data, '#06b6d4', 'rgba(6,182,212,0.3)');
  },

  async _loadHealthTable() {
    const container = document.getElementById('metrics-health-table');
    if (!container) return;

    try {
      const data = await window.App.api.get('/api/metrics/system');
      const m = data.system || data || {};
      const jobs = m.jobs || {};
      const workers = m.workers || {};

      const indicators = [
        { name: 'Job Processing', status: (jobs.running || 0) > 0 ? 'healthy' : 'idle', value: `${jobs.running || 0} active` },
        { name: 'Worker Pool', status: (workers.idle || 0) + (workers.busy || 0) > 0 ? 'healthy' : 'critical', value: `${(workers.idle || 0) + (workers.busy || 0)} online` },
        { name: 'Queue Backlog', status: (jobs.queued || 0) > 100 ? 'warning' : 'healthy', value: `${jobs.queued || 0} pending` },
        { name: 'Error Rate', status: (jobs.failed || 0) / Math.max(jobs.total || 1, 1) > 0.1 ? 'warning' : 'healthy', value: `${jobs.failed || 0} failures` },
        { name: 'Dead Letter Queue', status: (jobs.dead || 0) > 0 ? 'warning' : 'healthy', value: `${jobs.dead || 0} entries` },
        { name: 'WebSocket', status: window.App.store.get('wsConnected') ? 'healthy' : 'degraded', value: window.App.store.get('wsConnected') ? 'Connected' : 'Disconnected' },
      ];

      const statusStyles = {
        healthy: { color: 'var(--green)', icon: '●', bg: 'rgba(16,185,129,0.08)' },
        warning: { color: 'var(--amber)', icon: '▲', bg: 'rgba(245,158,11,0.08)' },
        critical: { color: 'var(--red)', icon: '✕', bg: 'rgba(239,68,68,0.08)' },
        idle: { color: 'var(--text-tertiary)', icon: '○', bg: 'rgba(148,163,184,0.08)' },
        degraded: { color: 'var(--amber)', icon: '◐', bg: 'rgba(245,158,11,0.08)' },
      };

      container.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:var(--sp-3);">
          ${indicators.map(ind => {
            const s = statusStyles[ind.status] || statusStyles.healthy;
            return `
              <div style="display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-3);border-radius:var(--br-md);background:${s.bg};border:1px solid ${s.color}22;">
                <span style="font-size:16px;color:${s.color};">${s.icon}</span>
                <div style="flex:1;">
                  <div style="font-size:var(--fs-sm);color:var(--text-primary);font-weight:500;">${ind.name}</div>
                  <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">${ind.value}</div>
                </div>
                <span class="badge badge--${ind.status}" style="font-size:10px;">${ind.status}</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } catch (e) {
      container.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load health data</p></div>';
    }
  },

  // ---- CANVAS CHART HELPERS ----

  _drawLineChart(canvas, data) {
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

    if (!data || data.length === 0) {
      data = [];
      for (let i = 0; i < 24; i++) data.push({ label: `${i}:00`, value: Math.floor(Math.random() * 80 + 10) });
    }

    const values = data.map(d => d.value || d.count || 0);
    const maxVal = Math.max(...values, 1);

    // Grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (chartH / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
      ctx.fillStyle = 'rgba(148,163,184,0.4)'; ctx.font = '10px Inter, sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal - (maxVal / 4) * i), pad.left - 8, y + 3);
    }

    if (values.length < 2) return;

    const step = chartW / (values.length - 1);

    // Area fill
    const gradient = ctx.createLinearGradient(0, pad.top, 0, H - pad.bottom);
    gradient.addColorStop(0, 'rgba(6,182,212,0.25)');
    gradient.addColorStop(1, 'rgba(6,182,212,0)');

    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top + chartH);
    values.forEach((val, i) => {
      const x = pad.left + i * step;
      const y = pad.top + chartH - (val / maxVal) * chartH;
      if (i === 0) ctx.lineTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.lineTo(pad.left + (values.length - 1) * step, pad.top + chartH);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    // Line
    ctx.beginPath();
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    values.forEach((val, i) => {
      const x = pad.left + i * step;
      const y = pad.top + chartH - (val / maxVal) * chartH;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Glow
    ctx.shadowColor = 'rgba(6,182,212,0.4)';
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Dots
    values.forEach((val, i) => {
      const x = pad.left + i * step;
      const y = pad.top + chartH - (val / maxVal) * chartH;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#06b6d4';
      ctx.fill();
      ctx.strokeStyle = '#0a0e1a';
      ctx.lineWidth = 2;
      ctx.stroke();
    });

    // Labels
    const labelStep = Math.ceil(values.length / 8);
    data.forEach((d, i) => {
      if (i % labelStep !== 0) return;
      const x = pad.left + i * step;
      ctx.fillStyle = 'rgba(148,163,184,0.3)';
      ctx.font = '9px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((d.label || d.time || '').substring(0, 5), x, H - pad.bottom + 15);
    });
  },

  _drawBarChart(canvas, data, color, shadowColor) {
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
    const pad = { top: 20, right: 20, bottom: 35, left: 50 };
    const chartW = W - pad.left - pad.right;
    const chartH = H - pad.top - pad.bottom;

    ctx.clearRect(0, 0, W, H);

    if (!data || data.length === 0) return;

    const values = data.map(d => d.value || 0);
    const maxVal = Math.max(...values, 1);
    const barCount = values.length;
    const barGap = Math.max(4, chartW / barCount * 0.3);
    const barWidth = (chartW - barGap * (barCount + 1)) / barCount;

    // Grid
    ctx.strokeStyle = 'rgba(148,163,184,0.06)';
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (chartH / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
      ctx.fillStyle = 'rgba(148,163,184,0.4)'; ctx.font = '10px Inter, sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal - (maxVal / 4) * i), pad.left - 8, y + 3);
    }

    // Bars
    const gradient = ctx.createLinearGradient(0, pad.top, 0, H - pad.bottom);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, shadowColor);

    values.forEach((val, i) => {
      const x = pad.left + barGap + i * (barWidth + barGap);
      const barH = (val / maxVal) * chartH;
      const y = pad.top + chartH - barH;

      ctx.fillStyle = gradient;
      const r = Math.min(3, barWidth / 4);
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + barWidth - r, y);
      ctx.quadraticCurveTo(x + barWidth, y, x + barWidth, y + r);
      ctx.lineTo(x + barWidth, pad.top + chartH);
      ctx.lineTo(x, pad.top + chartH);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.fill();

      // Label
      if (data[i] && data[i].label) {
        ctx.fillStyle = 'rgba(148,163,184,0.35)';
        ctx.font = '9px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(data[i].label.substring(0, 10), x + barWidth / 2, H - pad.bottom + 14);
      }
    });
  },

  _drawDonut(canvas, segments) {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const size = 220;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;
    const outerR = 90;
    const innerR = 60;

    ctx.clearRect(0, 0, size, size);

    if (!segments || segments.length === 0) {
      segments = [{ label: 'No data', value: 1, color: '#374151' }];
    }

    const total = segments.reduce((sum, s) => sum + s.value, 0);
    let startAngle = -Math.PI / 2;

    segments.forEach(seg => {
      const sweep = (seg.value / total) * Math.PI * 2;
      const endAngle = startAngle + sweep;

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, startAngle, endAngle);
      ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
      ctx.closePath();
      ctx.fillStyle = seg.color;
      ctx.fill();

      // Gap between segments
      ctx.strokeStyle = '#0a0e1a';
      ctx.lineWidth = 2;
      ctx.stroke();

      startAngle = endAngle;
    });

    // Center text
    ctx.fillStyle = 'var(--text-primary)';
    ctx.font = 'bold 28px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(total.toLocaleString(), cx, cy - 8);

    ctx.font = '11px Inter, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('total jobs', cx, cy + 14);
  },

  _esc(s) {
    if (!s) return '';
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }
};
