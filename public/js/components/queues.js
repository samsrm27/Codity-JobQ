/* ============================================================
   CODITY JOBQ — Queues Component
   ============================================================ */

window.QueuesComponent = {
  render(container, params) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- Header -->
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 style="color:var(--text-primary); font-weight:700;">Queue Management</h2>
            <p style="color:var(--text-tertiary); font-size:var(--fs-sm);">Configure and monitor your job queues</p>
          </div>
          <button class="btn btn-primary" id="queues-create-btn">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Create Queue
          </button>
        </div>

        <!-- Queue Grid -->
        <div class="grid grid-auto-fill" id="queues-grid" style="--min-col:320px;">
          <div class="loading-container"><div class="loading-spinner"></div></div>
        </div>

        <!-- Queue Detail Panel -->
        <div id="queue-detail-panel" style="display:none;" class="mt-6"></div>
      </div>
    `;

    document.getElementById('queues-create-btn').addEventListener('click', () => this._showCreateModal());
    this._loadQueues();

    const cleanup = window.App.autoRefresh(() => this._loadQueues(), 5000);
    const unsub = window.App.events.on('ws:queue_updated', () => this._loadQueues());
    return () => { unsub(); };
  },

  async _loadQueues() {
    const grid = document.getElementById('queues-grid');
    if (!grid) return;

    const project = window.App.store.get('currentProject');
    if (!project) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">No project selected</p></div>';
      return;
    }

    try {
      const data = await window.App.api.get('/api/queues?project_id=' + project.id);
      const queues = data.queues || data || [];
      window.App.store.set('queues', queues);

      if (queues.length === 0) {
        grid.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">📭</div>
            <p class="empty-state-text">No queues yet</p>
            <p style="color:var(--text-tertiary); font-size:var(--fs-sm);">Create your first queue to start processing jobs</p>
          </div>`;
        return;
      }

      grid.innerHTML = queues.map(q => this._renderQueueCard(q)).join('');

      // Bind events
      grid.querySelectorAll('[data-queue-id]').forEach(card => {
        card.addEventListener('click', () => this._showQueueDetail(card.dataset.queueId));
      });
      grid.querySelectorAll('[data-toggle-pause]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._togglePause(btn.dataset.togglePause, btn.dataset.isPaused === '1');
        });
      });
    } catch (e) {
      grid.innerHTML = '<div class="empty-state"><p class="empty-state-text">Failed to load queues</p></div>';
    }
  },

  _renderQueueCard(q) {
    const stats = q.stats || {};
    const isPaused = q.is_paused === 1 || q.is_paused === true;
    const total = stats.total || 0;
    const completed = stats.completed || 0;
    const failed = stats.failed || 0;
    const running = stats.running || 0;
    const queued = stats.queued || 0;
    const successRate = (completed + failed) > 0 ? ((completed / (completed + failed)) * 100) : 100;

    const priorityColors = { high: 'var(--red)', medium: 'var(--amber)', low: 'var(--green)' };
    const priorityLabel = q.priority >= 8 ? 'high' : q.priority >= 4 ? 'medium' : 'low';

    return `
      <div class="card card-gradient-border card-hover" data-queue-id="${q.id}" style="cursor:pointer; padding:var(--sp-5);">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-center gap-3">
            <div style="width:40px;height:40px;border-radius:var(--br-lg);background:linear-gradient(135deg, rgba(6,182,212,0.15), rgba(139,92,246,0.15));display:flex;align-items:center;justify-content:center;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--cyan)" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
            </div>
            <div>
              <div style="font-weight:600;color:var(--text-primary);">${this._esc(q.name)}</div>
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">${this._esc(q.description || 'No description')}</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <span class="badge badge--${isPaused ? 'paused' : 'active'}">${isPaused ? 'Paused' : 'Active'}</span>
            <button class="btn btn-ghost btn-sm" data-toggle-pause="${q.id}" data-is-paused="${isPaused ? '1' : '0'}" title="${isPaused ? 'Resume' : 'Pause'}">
              ${isPaused
                ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
              }
            </button>
          </div>
        </div>

        <!-- Stats Bar -->
        <div style="margin-bottom:var(--sp-4);">
          <div class="flex justify-between" style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:var(--sp-2);">
            <span>${total} total jobs</span>
            <span>${Fmt.percent(successRate)} success</span>
          </div>
          <div style="height:6px;border-radius:3px;background:var(--bg-tertiary);overflow:hidden;display:flex;">
            ${completed > 0 ? `<div style="width:${(completed/Math.max(total,1))*100}%;background:var(--green);transition:width 0.3s;"></div>` : ''}
            ${running > 0 ? `<div style="width:${(running/Math.max(total,1))*100}%;background:var(--cyan);transition:width 0.3s;"></div>` : ''}
            ${queued > 0 ? `<div style="width:${(queued/Math.max(total,1))*100}%;background:var(--blue);transition:width 0.3s;"></div>` : ''}
            ${failed > 0 ? `<div style="width:${(failed/Math.max(total,1))*100}%;background:var(--red);transition:width 0.3s;"></div>` : ''}
          </div>
        </div>

        <!-- Stats Grid -->
        <div class="grid" style="grid-template-columns:repeat(4,1fr);gap:var(--sp-2);">
          <div style="text-align:center;padding:var(--sp-2);border-radius:var(--br-md);background:rgba(59,130,246,0.08);">
            <div style="font-size:var(--fs-lg);font-weight:700;color:var(--blue);">${queued}</div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Queued</div>
          </div>
          <div style="text-align:center;padding:var(--sp-2);border-radius:var(--br-md);background:rgba(6,182,212,0.08);">
            <div style="font-size:var(--fs-lg);font-weight:700;color:var(--cyan);">${running}</div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Running</div>
          </div>
          <div style="text-align:center;padding:var(--sp-2);border-radius:var(--br-md);background:rgba(16,185,129,0.08);">
            <div style="font-size:var(--fs-lg);font-weight:700;color:var(--green);">${completed}</div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Done</div>
          </div>
          <div style="text-align:center;padding:var(--sp-2);border-radius:var(--br-md);background:rgba(239,68,68,0.08);">
            <div style="font-size:var(--fs-lg);font-weight:700;color:var(--red);">${failed}</div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Failed</div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between mt-4" style="padding-top:var(--sp-3);border-top:1px solid var(--border-subtle);">
          <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">
            <span style="color:${priorityColors[priorityLabel]};">● </span>Priority ${q.priority}
          </div>
          <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">
            Concurrency: ${q.concurrency_limit}
          </div>
        </div>
      </div>
    `;
  },

  async _showQueueDetail(queueId) {
    const panel = document.getElementById('queue-detail-panel');
    if (!panel) return;

    panel.style.display = 'block';
    panel.innerHTML = '<div class="card"><div class="loading-container"><div class="loading-spinner"></div></div></div>';

    try {
      const queue = await window.App.api.get('/api/queues/' + queueId);
      const q = queue.queue || queue;
      let stats = {};
      try {
        const statsData = await window.App.api.get('/api/queues/' + queueId + '/stats');
        stats = statsData.stats || statsData || {};
      } catch (e) { /* ignore */ }

      const isPaused = q.is_paused === 1 || q.is_paused === true;

      panel.innerHTML = `
        <div class="card" style="padding:var(--sp-6);">
          <div class="flex items-center justify-between mb-6">
            <div class="flex items-center gap-4">
              <div style="width:48px;height:48px;border-radius:var(--br-lg);background:linear-gradient(135deg,rgba(6,182,212,0.2),rgba(139,92,246,0.2));display:flex;align-items:center;justify-content:center;">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--cyan)" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
              </div>
              <div>
                <h3 style="color:var(--text-primary);font-weight:700;font-size:var(--fs-xl);">${this._esc(q.name)}</h3>
                <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">${this._esc(q.description || 'No description')}</p>
              </div>
            </div>
            <div class="flex gap-2">
              <button class="btn btn-secondary btn-sm" id="queue-detail-edit-btn">Edit Config</button>
              <button class="btn ${isPaused ? 'btn-primary' : 'btn-danger'} btn-sm" id="queue-detail-toggle-btn">
                ${isPaused ? '▶ Resume' : '⏸ Pause'}
              </button>
              <button class="btn btn-ghost btn-sm" id="queue-detail-close-btn">✕ Close</button>
            </div>
          </div>

          <!-- Config Grid -->
          <div class="grid grid-3 mb-6">
            <div class="card" style="padding:var(--sp-4);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:var(--sp-1);">Priority</div>
              <div style="font-size:var(--fs-xl);font-weight:700;color:var(--cyan);">${q.priority}</div>
            </div>
            <div class="card" style="padding:var(--sp-4);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:var(--sp-1);">Concurrency Limit</div>
              <div style="font-size:var(--fs-xl);font-weight:700;color:var(--purple);">${q.concurrency_limit}</div>
            </div>
            <div class="card" style="padding:var(--sp-4);background:var(--bg-tertiary);">
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:var(--sp-1);">Job Timeout</div>
              <div style="font-size:var(--fs-xl);font-weight:700;color:var(--amber);">${Fmt.duration(q.max_job_timeout_ms)}</div>
            </div>
          </div>

          <!-- Stats -->
          <h4 style="color:var(--text-primary);font-weight:600;margin-bottom:var(--sp-3);">Queue Statistics</h4>
          <div class="grid grid-4 mb-6">
            <div style="text-align:center;padding:var(--sp-3);border-radius:var(--br-md);background:rgba(59,130,246,0.08);">
              <div style="font-size:var(--fs-2xl);font-weight:700;color:var(--blue);">${stats.queued || 0}</div>
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Queued</div>
            </div>
            <div style="text-align:center;padding:var(--sp-3);border-radius:var(--br-md);background:rgba(6,182,212,0.08);">
              <div style="font-size:var(--fs-2xl);font-weight:700;color:var(--cyan);">${stats.running || stats.claimed || 0}</div>
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Running</div>
            </div>
            <div style="text-align:center;padding:var(--sp-3);border-radius:var(--br-md);background:rgba(16,185,129,0.08);">
              <div style="font-size:var(--fs-2xl);font-weight:700;color:var(--green);">${stats.completed || 0}</div>
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Completed</div>
            </div>
            <div style="text-align:center;padding:var(--sp-3);border-radius:var(--br-md);background:rgba(239,68,68,0.08);">
              <div style="font-size:var(--fs-2xl);font-weight:700;color:var(--red);">${stats.failed || 0}</div>
              <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Failed</div>
            </div>
          </div>

          <!-- DLQ -->
          <div class="flex items-center gap-2 mb-4" style="padding:var(--sp-3);border-radius:var(--br-md);background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.15);">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--red)" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <span style="font-size:var(--fs-sm);color:var(--text-secondary);">Dead Letter Queue: <strong style="color:var(--red);">${stats.dead || stats.dlq_count || 0}</strong> entries</span>
          </div>

          <div style="font-size:var(--fs-xs);color:var(--text-tertiary);">Created ${Fmt.datetime(q.created_at)}</div>
        </div>
      `;

      document.getElementById('queue-detail-close-btn').addEventListener('click', () => {
        panel.style.display = 'none';
      });
      document.getElementById('queue-detail-toggle-btn').addEventListener('click', () => {
        this._togglePause(queueId, isPaused);
      });
      document.getElementById('queue-detail-edit-btn').addEventListener('click', () => {
        this._showEditModal(q);
      });
    } catch (e) {
      panel.innerHTML = '<div class="card"><div class="empty-state"><p class="empty-state-text">Failed to load queue details</p></div></div>';
    }
  },

  async _togglePause(queueId, isPaused) {
    try {
      const action = isPaused ? 'resume' : 'pause';
      await window.App.api.post(`/api/queues/${queueId}/${action}`);
      window.App.toast.success('Queue ' + action + 'd', `Queue has been ${action}d successfully`);
      this._loadQueues();
      const panel = document.getElementById('queue-detail-panel');
      if (panel && panel.style.display !== 'none') {
        this._showQueueDetail(queueId);
      }
    } catch (e) {
      window.App.toast.error('Action failed', e.message);
    }
  },

  _showCreateModal() {
    const project = window.App.store.get('currentProject');
    if (!project) {
      window.App.toast.error('No project', 'Please create a project first');
      return;
    }

    const body = `
      <form id="create-queue-form">
        <div class="form-group">
          <label class="form-label">Queue Name</label>
          <input class="form-input" id="cq-name" placeholder="e.g. email-notifications" required />
        </div>
        <div class="form-group">
          <label class="form-label">Description</label>
          <input class="form-input" id="cq-desc" placeholder="What this queue processes" />
        </div>
        <div class="grid grid-2 gap-4">
          <div class="form-group">
            <label class="form-label">Priority (0-10)</label>
            <input class="form-input" id="cq-priority" type="number" min="0" max="10" value="5" />
          </div>
          <div class="form-group">
            <label class="form-label">Concurrency Limit</label>
            <input class="form-input" id="cq-concurrency" type="number" min="1" max="100" value="5" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Retry Strategy</label>
          <select class="form-input" id="cq-retry-strategy">
            <option value="exponential">Exponential Backoff</option>
            <option value="linear">Linear Backoff</option>
            <option value="fixed">Fixed Delay</option>
          </select>
        </div>
        <div class="grid grid-2 gap-4">
          <div class="form-group">
            <label class="form-label">Max Retries</label>
            <input class="form-input" id="cq-max-retries" type="number" min="0" max="20" value="3" />
          </div>
          <div class="form-group">
            <label class="form-label">Initial Delay (ms)</label>
            <input class="form-input" id="cq-initial-delay" type="number" min="100" value="1000" />
          </div>
        </div>
      </form>
    `;

    const footer = `
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-primary" id="cq-submit-btn">Create Queue</button>
    `;

    window.App.createModal('create-queue-modal', 'Create New Queue', body, footer);

    document.getElementById('cq-submit-btn').addEventListener('click', async () => {
      const name = document.getElementById('cq-name').value.trim();
      if (!name) { window.App.toast.error('Validation', 'Queue name is required'); return; }

      try {
        await window.App.api.post('/api/queues', {
          project_id: project.id,
          name,
          description: document.getElementById('cq-desc').value.trim(),
          priority: parseInt(document.getElementById('cq-priority').value) || 5,
          concurrency_limit: parseInt(document.getElementById('cq-concurrency').value) || 5,
        });
        window.App.closeModal('create-queue-modal');
        window.App.toast.success('Queue created', `"${name}" is ready to receive jobs`);
        this._loadQueues();
      } catch (e) {
        window.App.toast.error('Failed to create queue', e.message);
      }
    });
  },

  _showEditModal(q) {
    const body = `
      <form id="edit-queue-form">
        <div class="form-group">
          <label class="form-label">Queue Name</label>
          <input class="form-input" id="eq-name" value="${this._esc(q.name)}" readonly style="opacity:0.6;" />
        </div>
        <div class="form-group">
          <label class="form-label">Description</label>
          <input class="form-input" id="eq-desc" value="${this._esc(q.description || '')}" />
        </div>
        <div class="grid grid-2 gap-4">
          <div class="form-group">
            <label class="form-label">Priority (0-10)</label>
            <input class="form-input" id="eq-priority" type="number" min="0" max="10" value="${q.priority}" />
          </div>
          <div class="form-group">
            <label class="form-label">Concurrency Limit</label>
            <input class="form-input" id="eq-concurrency" type="number" min="1" max="100" value="${q.concurrency_limit}" />
          </div>
        </div>
      </form>
    `;

    const footer = `
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-primary" id="eq-submit-btn">Save Changes</button>
    `;

    window.App.createModal('edit-queue-modal', 'Edit Queue Configuration', body, footer);

    document.getElementById('eq-submit-btn').addEventListener('click', async () => {
      try {
        await window.App.api.patch('/api/queues/' + q.id, {
          description: document.getElementById('eq-desc').value.trim(),
          priority: parseInt(document.getElementById('eq-priority').value),
          concurrency_limit: parseInt(document.getElementById('eq-concurrency').value),
        });
        window.App.closeModal('edit-queue-modal');
        window.App.toast.success('Queue updated', 'Configuration saved successfully');
        this._loadQueues();
        this._showQueueDetail(q.id);
      } catch (e) {
        window.App.toast.error('Update failed', e.message);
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
