/* ============================================================
   CODITY JOBQ — Workers Component
   ============================================================ */

window.WorkersComponent = {
  render(container, params) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- Header -->
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 style="color:var(--text-primary);font-weight:700;">Worker Pool</h2>
            <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">Monitor active workers and their heartbeats</p>
          </div>
          <div class="flex items-center gap-3">
            <div id="workers-summary" style="font-size:var(--fs-sm);color:var(--text-tertiary);"></div>
          </div>
        </div>

        <!-- Worker Stats -->
        <div class="grid grid-4 mb-6" id="workers-stats">
          <div class="stat-card stat-card--green">
            <div class="stat-card-label">Idle</div>
            <div class="stat-card-value" id="workers-idle-count">0</div>
          </div>
          <div class="stat-card stat-card--cyan">
            <div class="stat-card-label">Busy</div>
            <div class="stat-card-value" id="workers-busy-count">0</div>
          </div>
          <div class="stat-card stat-card--amber">
            <div class="stat-card-label">Draining</div>
            <div class="stat-card-value" id="workers-draining-count">0</div>
          </div>
          <div class="stat-card stat-card--red">
            <div class="stat-card-label">Offline</div>
            <div class="stat-card-value" id="workers-offline-count">0</div>
          </div>
        </div>

        <!-- Workers Grid -->
        <div class="grid grid-auto-fill" id="workers-grid" style="--min-col: 340px;">
          <div class="loading-container"><div class="loading-spinner"></div></div>
        </div>

        <!-- Worker Detail -->
        <div id="worker-detail-panel" style="display:none;" class="mt-6"></div>
      </div>
    `;

    this._loadWorkers();
    const cleanup = window.App.autoRefresh(() => this._loadWorkers(), 3000);
    const unsub = window.App.events.on('ws:worker_status', () => this._loadWorkers());
    return () => { unsub(); };
  },

  async _loadWorkers() {
    const grid = document.getElementById('workers-grid');
    if (!grid) return;

    try {
      const data = await window.App.api.get('/api/workers');
      const workers = data.workers || data || [];
      window.App.store.set('workers', workers);

      // Update stats
      const counts = { idle: 0, busy: 0, draining: 0, offline: 0 };
      workers.forEach(w => { counts[w.status] = (counts[w.status] || 0) + 1; });

      ['idle', 'busy', 'draining', 'offline'].forEach(s => {
        const el = document.getElementById(`workers-${s}-count`);
        if (el) window.App.animateCounter(el, counts[s] || 0);
      });

      const summaryEl = document.getElementById('workers-summary');
      if (summaryEl) summaryEl.textContent = `${workers.length} workers total`;

      if (workers.length === 0) {
        grid.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">⚙️</div>
            <p class="empty-state-text">No workers registered</p>
            <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">Workers will appear once the server starts processing</p>
          </div>`;
        return;
      }

      grid.innerHTML = workers.map(w => this._renderWorkerCard(w)).join('');

      grid.querySelectorAll('[data-worker-id]').forEach(card => {
        card.addEventListener('click', () => this._showWorkerDetail(card.dataset.workerId));
      });
    } catch (e) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load workers</p></div>';
    }
  },

  _renderWorkerCard(w) {
    const statusDot = {
      idle: 'live',
      busy: 'running',
      draining: 'warning',
      offline: 'offline'
    };
    const statusColors = {
      idle: 'var(--green)',
      busy: 'var(--cyan)',
      draining: 'var(--amber)',
      offline: 'var(--text-muted)'
    };

    const heartbeatAge = w.last_heartbeat_at ? (Date.now() - new Date(w.last_heartbeat_at).getTime()) : Infinity;
    const isHealthy = heartbeatAge < 30000;

    return `
      <div class="card card-gradient-border card-hover" data-worker-id="${w.id}" style="cursor:pointer;padding:var(--sp-5);">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-center gap-3">
            <div style="position:relative;">
              <div style="width:44px;height:44px;border-radius:50%;background:linear-gradient(135deg, ${statusColors[w.status]}22, ${statusColors[w.status]}11);display:flex;align-items:center;justify-content:center;border:2px solid ${statusColors[w.status]}33;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${statusColors[w.status]}" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h.01M10 12h.01M14 12h.01M18 12h.01"/></svg>
              </div>
              <span class="pulse-dot pulse-dot--${statusDot[w.status] || 'offline'}" style="position:absolute;top:-2px;right:-2px;width:12px;height:12px;"></span>
            </div>
            <div>
              <div style="font-weight:600;color:var(--text-primary);font-size:var(--fs-base);">${this._esc(w.name || 'Worker')}</div>
              <code style="font-size:10px;color:var(--text-tertiary);">${Fmt.truncateId(w.id)}</code>
            </div>
          </div>
          <span class="badge badge--${w.status}">${w.status}</span>
        </div>

        <!-- Worker Info -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-3);margin-bottom:var(--sp-3);">
          <div style="padding:var(--sp-2);border-radius:var(--br-md);background:var(--bg-tertiary);">
            <div style="font-size:10px;color:var(--text-tertiary);text-transform:uppercase;letter-spacing:0.5px;">Last Heartbeat</div>
            <div style="font-size:var(--fs-sm);color:${isHealthy ? 'var(--green)' : 'var(--red)'};font-weight:600;margin-top:2px;">
              ${isHealthy ? '💚' : '💔'} ${Fmt.relative(w.last_heartbeat_at)}
            </div>
          </div>
          <div style="padding:var(--sp-2);border-radius:var(--br-md);background:var(--bg-tertiary);">
            <div style="font-size:10px;color:var(--text-tertiary);text-transform:uppercase;letter-spacing:0.5px;">Uptime</div>
            <div style="font-size:var(--fs-sm);color:var(--text-primary);font-weight:600;margin-top:2px;">
              ${Fmt.relative(w.started_at).replace(' ago', '')}
            </div>
          </div>
        </div>

        ${w.current_job_id ? `
          <div style="padding:var(--sp-2);border-radius:var(--br-md);background:rgba(6,182,212,0.06);border:1px solid rgba(6,182,212,0.15);font-size:var(--fs-xs);">
            <span style="color:var(--text-tertiary);">Current job: </span>
            <code style="color:var(--cyan);">${Fmt.truncateId(w.current_job_id)}</code>
          </div>
        ` : `
          <div style="padding:var(--sp-2);border-radius:var(--br-md);font-size:var(--fs-xs);color:var(--text-tertiary);text-align:center;">
            No active job
          </div>
        `}

        <!-- Hostname/PID footer -->
        <div class="flex items-center justify-between mt-3" style="padding-top:var(--sp-2);border-top:1px solid var(--border-subtle);font-size:10px;color:var(--text-tertiary);">
          <span>${this._esc(w.hostname || 'localhost')}</span>
          <span>PID: ${w.pid || '—'}</span>
        </div>
      </div>
    `;
  },

  async _showWorkerDetail(workerId) {
    const panel = document.getElementById('worker-detail-panel');
    if (!panel) return;

    panel.style.display = 'block';
    panel.innerHTML = '<div class="card"><div class="loading-container"><div class="loading-spinner"></div></div></div>';

    try {
      const data = await window.App.api.get('/api/workers/' + workerId);
      const w = data.worker || data;

      let heartbeatsHtml = '';
      try {
        const hbData = await window.App.api.get('/api/workers/' + workerId + '/heartbeats');
        const heartbeats = hbData.heartbeats || hbData || [];
        if (heartbeats.length > 0) {
          heartbeatsHtml = `
            <h4 style="color:var(--text-primary);font-weight:600;margin:var(--sp-4) 0 var(--sp-2);">Recent Heartbeats</h4>
            <div style="max-height:200px;overflow-y:auto;">
              ${heartbeats.slice(0, 20).map(hb => `
                <div style="display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-2) 0;border-bottom:1px solid var(--border-subtle);font-size:var(--fs-xs);">
                  <span style="color:var(--green);">♥</span>
                  <span style="color:var(--text-tertiary);">${Fmt.time(hb.created_at)}</span>
                  <span style="color:var(--text-secondary);">Jobs: ${hb.jobs_running || 0}</span>
                  ${hb.memory_usage ? `<span style="color:var(--text-tertiary);">Mem: ${(hb.memory_usage / 1024 / 1024).toFixed(1)}MB</span>` : ''}
                </div>
              `).join('')}
            </div>
          `;
        }
      } catch (e) { /* ignore */ }

      panel.innerHTML = `
        <div class="card" style="padding:var(--sp-6);">
          <div class="flex items-center justify-between mb-4">
            <h3 style="color:var(--text-primary);font-weight:700;">${this._esc(w.name || 'Worker')} — Details</h3>
            <button class="btn btn-ghost btn-sm" id="worker-detail-close">✕ Close</button>
          </div>
          <div class="grid grid-3 gap-4 mb-4">
            <div style="padding:var(--sp-3);border-radius:var(--br-md);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Worker ID</div>
              <code style="font-size:var(--fs-xs);color:var(--cyan);word-break:break-all;">${w.id}</code>
            </div>
            <div style="padding:var(--sp-3);border-radius:var(--br-md);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Status</div>
              <span class="badge badge--${w.status}">${w.status}</span>
            </div>
            <div style="padding:var(--sp-3);border-radius:var(--br-md);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Started</div>
              <span style="font-size:var(--fs-sm);color:var(--text-secondary);">${Fmt.datetime(w.started_at)}</span>
            </div>
          </div>
          ${heartbeatsHtml}
        </div>
      `;

      document.getElementById('worker-detail-close').addEventListener('click', () => {
        panel.style.display = 'none';
      });
    } catch (e) {
      panel.innerHTML = '<div class="card"><div class="empty-state"><p class="empty-state-text">Failed to load worker details</p></div></div>';
    }
  },

  _esc(s) {
    if (!s) return '';
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }
};
