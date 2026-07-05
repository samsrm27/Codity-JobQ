/* ============================================================
   CODITY JOBQ — Jobs Component
   ============================================================ */

window.JobsComponent = {
  _currentFilter: { status: '', queue_id: '', type: '', page: 1, limit: 20 },

  render(container, params) {
    container.innerHTML = `
      <div class="page-enter">
        <!-- Header -->
        <div class="flex items-center justify-between mb-6">
          <div>
            <h2 style="color:var(--text-primary);font-weight:700;">Job Explorer</h2>
            <p style="color:var(--text-tertiary);font-size:var(--fs-sm);">Browse, filter, and manage all jobs</p>
          </div>
          <div class="flex gap-2">
            <button class="btn btn-secondary" id="jobs-batch-btn">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
              Batch Create
            </button>
            <button class="btn btn-primary" id="jobs-create-btn">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Create Job
            </button>
          </div>
        </div>

        <!-- Filter Tabs -->
        <div class="flex items-center gap-2 mb-4 flex-wrap" id="jobs-status-tabs">
          <button class="tab-btn active" data-status="">All</button>
          <button class="tab-btn" data-status="queued">Queued</button>
          <button class="tab-btn" data-status="running">Running</button>
          <button class="tab-btn" data-status="completed">Completed</button>
          <button class="tab-btn" data-status="failed">Failed</button>
          <button class="tab-btn" data-status="dead">Dead Letter</button>
          <button class="tab-btn" data-status="cancelled">Cancelled</button>
        </div>

        <!-- Filters Row -->
        <div class="flex items-center gap-3 mb-4" id="jobs-filters-row">
          <select class="form-input" id="jobs-queue-filter" style="max-width:200px;padding:var(--sp-2) var(--sp-3);font-size:var(--fs-sm);">
            <option value="">All Queues</option>
          </select>
          <select class="form-input" id="jobs-type-filter" style="max-width:160px;padding:var(--sp-2) var(--sp-3);font-size:var(--fs-sm);">
            <option value="">All Types</option>
            <option value="immediate">Immediate</option>
            <option value="delayed">Delayed</option>
            <option value="scheduled">Scheduled</option>
            <option value="recurring">Recurring</option>
            <option value="batch">Batch</option>
          </select>
          <div style="flex:1;"></div>
          <span id="jobs-count-label" style="font-size:var(--fs-sm);color:var(--text-tertiary);"></span>
        </div>

        <!-- Jobs Table -->
        <div class="card" style="overflow:hidden;">
          <div class="table-wrapper">
            <table class="table" id="jobs-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Queue</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Attempts</th>
                  <th>Created</th>
                  <th>Duration</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="jobs-table-body">
                <tr><td colspan="9"><div class="loading-container"><div class="loading-spinner"></div></div></td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Pagination -->
        <div class="flex items-center justify-between mt-4" id="jobs-pagination"></div>
      </div>
    `;

    this._setupFilters();
    this._populateQueueFilter();
    this._loadJobs();

    document.getElementById('jobs-create-btn').addEventListener('click', () => this._showCreateModal());
    document.getElementById('jobs-batch-btn').addEventListener('click', () => this._showBatchModal());

    const cleanup = window.App.autoRefresh(() => this._loadJobs(), 5000);
    const unsub = window.App.events.on('ws:job_updated', () => this._loadJobs());
    return () => { unsub(); };
  },

  _setupFilters() {
    document.getElementById('jobs-status-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      document.querySelectorAll('#jobs-status-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      this._currentFilter.status = btn.dataset.status;
      this._currentFilter.page = 1;
      this._loadJobs();
    });

    document.getElementById('jobs-queue-filter').addEventListener('change', (e) => {
      this._currentFilter.queue_id = e.target.value;
      this._currentFilter.page = 1;
      this._loadJobs();
    });

    document.getElementById('jobs-type-filter').addEventListener('change', (e) => {
      this._currentFilter.type = e.target.value;
      this._currentFilter.page = 1;
      this._loadJobs();
    });
  },

  async _populateQueueFilter() {
    const select = document.getElementById('jobs-queue-filter');
    const queues = window.App.store.get('queues') || [];

    if (queues.length === 0) {
      const project = window.App.store.get('currentProject');
      if (project) {
        try {
          const data = await window.App.api.get('/api/queues?project_id=' + project.id);
          const q = data.queues || data || [];
          window.App.store.set('queues', q);
          q.forEach(queue => {
            const opt = document.createElement('option');
            opt.value = queue.id;
            opt.textContent = queue.name;
            select.appendChild(opt);
          });
        } catch (e) { /* ignore */ }
      }
    } else {
      queues.forEach(queue => {
        const opt = document.createElement('option');
        opt.value = queue.id;
        opt.textContent = queue.name;
        select.appendChild(opt);
      });
    }
  },

  async _loadJobs() {
    const tbody = document.getElementById('jobs-table-body');
    if (!tbody) return;

    const f = this._currentFilter;
    let url = '/api/jobs?page=' + f.page + '&limit=' + f.limit;
    if (f.status) url += '&status=' + f.status;
    if (f.queue_id) url += '&queue_id=' + f.queue_id;
    if (f.type) url += '&type=' + f.type;

    try {
      const data = await window.App.api.get(url);
      const jobs = data.jobs || data || [];
      const pagination = data.pagination || {};
      const queues = window.App.store.get('queues') || [];
      const queueMap = {};
      queues.forEach(q => queueMap[q.id] = q.name);

      const label = document.getElementById('jobs-count-label');
      if (label) label.textContent = `${pagination.total || jobs.length} jobs found`;

      if (jobs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state" style="padding:var(--sp-8);"><p class="empty-state-text">No jobs found</p></div></td></tr>`;
        document.getElementById('jobs-pagination').innerHTML = '';
        return;
      }

      tbody.innerHTML = jobs.map(j => {
        const statusClass = j.status;
        const durationMs = j.started_at && j.completed_at
          ? new Date(j.completed_at) - new Date(j.started_at)
          : j.started_at ? Date.now() - new Date(j.started_at) : null;

        return `
          <tr class="table-row-hover" data-job-id="${j.id}" style="cursor:pointer;">
            <td><code style="font-size:var(--fs-xs);color:var(--cyan);">${Fmt.truncateId(j.id)}</code></td>
            <td style="color:var(--text-secondary);">${this._esc(queueMap[j.queue_id] || Fmt.truncateId(j.queue_id))}</td>
            <td><span class="badge badge--${j.type}" style="font-size:10px;">${j.type}</span></td>
            <td><span class="badge badge--${statusClass}">${j.status}</span></td>
            <td style="text-align:center;">${j.priority}</td>
            <td style="text-align:center;color:var(--text-tertiary);">${j.attempt_count}/${j.max_attempts}</td>
            <td style="color:var(--text-tertiary);font-size:var(--fs-xs);">${Fmt.relative(j.created_at)}</td>
            <td style="color:var(--text-tertiary);font-size:var(--fs-xs);">${Fmt.duration(durationMs)}</td>
            <td>
              <div class="flex gap-1">
                ${['failed', 'dead'].includes(j.status) ? `<button class="btn btn-ghost btn-xs" data-retry-job="${j.id}" title="Retry">↻</button>` : ''}
                ${['queued', 'scheduled'].includes(j.status) ? `<button class="btn btn-ghost btn-xs" data-cancel-job="${j.id}" title="Cancel">✕</button>` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');

      // Bind row clicks
      tbody.querySelectorAll('[data-job-id]').forEach(row => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          this._showJobDetail(row.dataset.jobId);
        });
      });

      // Bind action buttons
      tbody.querySelectorAll('[data-retry-job]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._retryJob(btn.dataset.retryJob);
        });
      });
      tbody.querySelectorAll('[data-cancel-job]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._cancelJob(btn.dataset.cancelJob);
        });
      });

      // Pagination
      this._renderPagination(pagination);
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><p class="empty-state-text">Failed to load jobs: ${this._esc(e.message)}</p></div></td></tr>`;
    }
  },

  _renderPagination(pagination) {
    const container = document.getElementById('jobs-pagination');
    if (!container || !pagination.total_pages) {
      if (container) container.innerHTML = '';
      return;
    }

    const page = pagination.page || this._currentFilter.page;
    const totalPages = pagination.total_pages || 1;

    container.innerHTML = `
      <span style="font-size:var(--fs-sm);color:var(--text-tertiary);">
        Page ${page} of ${totalPages}
      </span>
      <div class="flex gap-2">
        <button class="btn btn-ghost btn-sm" id="jobs-prev-btn" ${page <= 1 ? 'disabled' : ''}>← Previous</button>
        <button class="btn btn-ghost btn-sm" id="jobs-next-btn" ${page >= totalPages ? 'disabled' : ''}>Next →</button>
      </div>
    `;

    document.getElementById('jobs-prev-btn').addEventListener('click', () => {
      if (this._currentFilter.page > 1) { this._currentFilter.page--; this._loadJobs(); }
    });
    document.getElementById('jobs-next-btn').addEventListener('click', () => {
      if (this._currentFilter.page < totalPages) { this._currentFilter.page++; this._loadJobs(); }
    });
  },

  async _showJobDetail(jobId) {
    try {
      const data = await window.App.api.get('/api/jobs/' + jobId);
      const j = data.job || data;

      let logsHtml = '<p style="color:var(--text-tertiary);font-size:var(--fs-sm);">No logs available</p>';
      try {
        const logsData = await window.App.api.get('/api/jobs/' + jobId + '/logs');
        const logs = logsData.logs || logsData || [];
        if (logs.length > 0) {
          logsHtml = `<div style="max-height:200px;overflow-y:auto;">` +
            logs.map(l => `
              <div style="display:flex;gap:var(--sp-2);padding:var(--sp-1) 0;border-bottom:1px solid var(--border-subtle);font-size:var(--fs-xs);">
                <span class="badge badge--${l.level}" style="font-size:9px;min-width:40px;text-align:center;">${l.level}</span>
                <span style="color:var(--text-tertiary);">${Fmt.time(l.created_at)}</span>
                <span style="color:var(--text-secondary);flex:1;">${this._esc(l.message)}</span>
              </div>
            `).join('') + '</div>';
        }
      } catch (e) { /* ignore */ }

      let executionsHtml = '';
      const executions = j.executions || [];
      if (executions.length > 0) {
        executionsHtml = `
          <h4 style="color:var(--text-primary);font-weight:600;margin:var(--sp-4) 0 var(--sp-2);">Execution History</h4>
          <div style="max-height:200px;overflow-y:auto;">
            ${executions.map((ex, i) => `
              <div style="display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-2) 0;border-bottom:1px solid var(--border-subtle);">
                <span style="color:var(--text-tertiary);font-size:var(--fs-xs);min-width:24px;">#${ex.attempt_number || i + 1}</span>
                <span class="badge badge--${ex.status}">${ex.status}</span>
                <span style="color:var(--text-tertiary);font-size:var(--fs-xs);">${Fmt.duration(ex.duration_ms)}</span>
                <span style="flex:1;color:var(--text-tertiary);font-size:var(--fs-xs);text-align:right;">${Fmt.datetime(ex.started_at)}</span>
              </div>
            `).join('')}
          </div>
        `;
      }

      const payload = (() => {
        try { return JSON.stringify(JSON.parse(j.payload), null, 2); } catch (e) { return j.payload || '{}'; }
      })();

      const body = `
        <div class="grid grid-2 gap-4 mb-4">
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Job ID</div>
            <code style="font-size:var(--fs-sm);color:var(--cyan);word-break:break-all;">${j.id}</code>
          </div>
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Status</div>
            <span class="badge badge--${j.status}">${j.status}</span>
          </div>
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Type</div>
            <span class="badge badge--${j.type}">${j.type}</span>
          </div>
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Priority</div>
            <span style="color:var(--text-primary);font-weight:600;">${j.priority}</span>
          </div>
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Attempts</div>
            <span style="color:var(--text-primary);">${j.attempt_count} / ${j.max_attempts}</span>
          </div>
          <div>
            <div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-bottom:2px;">Created</div>
            <span style="color:var(--text-secondary);font-size:var(--fs-sm);">${Fmt.datetime(j.created_at)}</span>
          </div>
        </div>

        ${j.error ? `<div style="padding:var(--sp-3);border-radius:var(--br-md);background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.15);margin-bottom:var(--sp-4);"><div style="font-size:var(--fs-xs);color:var(--red);font-weight:600;margin-bottom:4px;">Error</div><pre style="font-size:var(--fs-xs);color:var(--text-secondary);white-space:pre-wrap;margin:0;">${this._esc(j.error)}</pre></div>` : ''}

        <h4 style="color:var(--text-primary);font-weight:600;margin-bottom:var(--sp-2);">Payload</h4>
        <pre style="padding:var(--sp-3);border-radius:var(--br-md);background:var(--bg-tertiary);font-size:var(--fs-xs);color:var(--text-secondary);overflow-x:auto;margin-bottom:var(--sp-4);max-height:150px;overflow-y:auto;">${this._esc(payload)}</pre>

        ${executionsHtml}

        <h4 style="color:var(--text-primary);font-weight:600;margin:var(--sp-4) 0 var(--sp-2);">Logs</h4>
        ${logsHtml}
      `;

      const footer = `
        <button class="btn btn-ghost" data-modal-close>Close</button>
        ${['failed', 'dead'].includes(j.status) ? `<button class="btn btn-primary" id="job-detail-retry-btn">↻ Retry Job</button>` : ''}
        ${['queued', 'scheduled'].includes(j.status) ? `<button class="btn btn-danger" id="job-detail-cancel-btn">Cancel Job</button>` : ''}
      `;

      window.App.createModal('job-detail-modal', 'Job Details', body, footer, 'modal--lg');

      const retryBtn = document.getElementById('job-detail-retry-btn');
      if (retryBtn) retryBtn.addEventListener('click', () => { this._retryJob(j.id); window.App.closeModal('job-detail-modal'); });
      const cancelBtn = document.getElementById('job-detail-cancel-btn');
      if (cancelBtn) cancelBtn.addEventListener('click', () => { this._cancelJob(j.id); window.App.closeModal('job-detail-modal'); });
    } catch (e) {
      window.App.toast.error('Error', 'Failed to load job details: ' + e.message);
    }
  },

  async _retryJob(jobId) {
    try {
      await window.App.api.post('/api/jobs/' + jobId + '/retry');
      window.App.toast.success('Job retried', 'Job has been requeued for processing');
      this._loadJobs();
    } catch (e) {
      window.App.toast.error('Retry failed', e.message);
    }
  },

  async _cancelJob(jobId) {
    try {
      await window.App.api.post('/api/jobs/' + jobId + '/cancel');
      window.App.toast.success('Job cancelled', 'Job has been cancelled');
      this._loadJobs();
    } catch (e) {
      window.App.toast.error('Cancel failed', e.message);
    }
  },

  _showCreateModal() {
    const queues = window.App.store.get('queues') || [];
    const queueOptions = queues.map(q => `<option value="${q.id}">${this._esc(q.name)}</option>`).join('');

    const body = `
      <form id="create-job-form">
        <div class="form-group">
          <label class="form-label">Queue</label>
          <select class="form-input" id="cj-queue" required>${queueOptions}</select>
        </div>
        <div class="form-group">
          <label class="form-label">Job Type</label>
          <select class="form-input" id="cj-type">
            <option value="immediate">Immediate</option>
            <option value="delayed">Delayed</option>
            <option value="scheduled">Scheduled</option>
            <option value="recurring">Recurring (Cron)</option>
          </select>
        </div>
        <div class="form-group" id="cj-scheduled-group" style="display:none;">
          <label class="form-label">Scheduled At / Delay</label>
          <input class="form-input" id="cj-scheduled" type="datetime-local" />
        </div>
        <div class="form-group" id="cj-cron-group" style="display:none;">
          <label class="form-label">Cron Expression</label>
          <input class="form-input" id="cj-cron" placeholder="*/5 * * * *" />
          <small style="color:var(--text-tertiary);">Standard 5-field cron expression</small>
        </div>
        <div class="grid grid-2 gap-4">
          <div class="form-group">
            <label class="form-label">Priority (0-10)</label>
            <input class="form-input" id="cj-priority" type="number" min="0" max="10" value="5" />
          </div>
          <div class="form-group">
            <label class="form-label">Max Attempts</label>
            <input class="form-input" id="cj-max-attempts" type="number" min="1" max="20" value="3" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Payload (JSON)</label>
          <textarea class="form-input" id="cj-payload" rows="4" style="font-family:monospace;font-size:var(--fs-sm);">{"task": "example", "duration_ms": 3000}</textarea>
        </div>
      </form>
    `;

    const footer = `
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-primary" id="cj-submit-btn">Create Job</button>
    `;

    window.App.createModal('create-job-modal', 'Create New Job', body, footer);

    const typeSelect = document.getElementById('cj-type');
    typeSelect.addEventListener('change', () => {
      const type = typeSelect.value;
      document.getElementById('cj-scheduled-group').style.display = (type === 'delayed' || type === 'scheduled') ? 'block' : 'none';
      document.getElementById('cj-cron-group').style.display = type === 'recurring' ? 'block' : 'none';
    });

    document.getElementById('cj-submit-btn').addEventListener('click', async () => {
      const queueId = document.getElementById('cj-queue').value;
      const type = document.getElementById('cj-type').value;

      let payload;
      try {
        payload = JSON.parse(document.getElementById('cj-payload').value);
      } catch (e) {
        window.App.toast.error('Invalid JSON', 'Payload must be valid JSON');
        return;
      }

      const jobData = {
        queue_id: queueId,
        type,
        payload,
        priority: parseInt(document.getElementById('cj-priority').value) || 5,
        max_attempts: parseInt(document.getElementById('cj-max-attempts').value) || 3,
      };

      if (type === 'delayed' || type === 'scheduled') {
        const dt = document.getElementById('cj-scheduled').value;
        if (dt) jobData.scheduled_at = new Date(dt).toISOString();
      }
      if (type === 'recurring') {
        jobData.cron_expression = document.getElementById('cj-cron').value;
      }

      try {
        await window.App.api.post('/api/jobs', jobData);
        window.App.closeModal('create-job-modal');
        window.App.toast.success('Job created', 'Job has been submitted to the queue');
        this._loadJobs();
      } catch (e) {
        window.App.toast.error('Failed to create job', e.message);
      }
    });
  },

  _showBatchModal() {
    const queues = window.App.store.get('queues') || [];
    const queueOptions = queues.map(q => `<option value="${q.id}">${this._esc(q.name)}</option>`).join('');

    const body = `
      <form id="batch-job-form">
        <div class="form-group">
          <label class="form-label">Queue</label>
          <select class="form-input" id="bj-queue" required>${queueOptions}</select>
        </div>
        <div class="form-group">
          <label class="form-label">Number of Jobs</label>
          <input class="form-input" id="bj-count" type="number" min="1" max="100" value="10" />
        </div>
        <div class="form-group">
          <label class="form-label">Payload Template (JSON)</label>
          <textarea class="form-input" id="bj-payload" rows="3" style="font-family:monospace;font-size:var(--fs-sm);">{"task": "batch-process", "duration_ms": 2000}</textarea>
          <small style="color:var(--text-tertiary);">Each job will get this payload with an added "batch_index" field</small>
        </div>
      </form>
    `;

    const footer = `
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-primary" id="bj-submit-btn">Create Batch</button>
    `;

    window.App.createModal('batch-job-modal', 'Batch Create Jobs', body, footer);

    document.getElementById('bj-submit-btn').addEventListener('click', async () => {
      const queueId = document.getElementById('bj-queue').value;
      const count = parseInt(document.getElementById('bj-count').value) || 10;

      let basePayload;
      try {
        basePayload = JSON.parse(document.getElementById('bj-payload').value);
      } catch (e) {
        window.App.toast.error('Invalid JSON', 'Payload must be valid JSON');
        return;
      }

      const jobs = [];
      for (let i = 0; i < count; i++) {
        jobs.push({
          type: 'immediate',
          payload: { ...basePayload, batch_index: i },
          priority: 5,
        });
      }

      try {
        await window.App.api.post('/api/jobs/batch', { queue_id: queueId, jobs });
        window.App.closeModal('batch-job-modal');
        window.App.toast.success('Batch created', `${count} jobs submitted to the queue`);
        this._loadJobs();
      } catch (e) {
        window.App.toast.error('Batch failed', e.message);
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
