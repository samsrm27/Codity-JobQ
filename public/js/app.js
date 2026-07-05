/* ============================================================
   CODITY JOBQ — Main Application Logic
   ============================================================ */

(function () {
  'use strict';

  // ============================================================
  // FORMAT HELPERS
  // ============================================================
  const Fmt = {
    date(d) {
      if (!d) return '—';
      const dt = new Date(d);
      if (isNaN(dt)) return '—';
      return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    },
    time(d) {
      if (!d) return '—';
      const dt = new Date(d);
      if (isNaN(dt)) return '—';
      return dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    },
    datetime(d) {
      if (!d) return '—';
      const dt = new Date(d);
      if (isNaN(dt)) return '—';
      return dt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    },
    relative(d) {
      if (!d) return '—';
      const now = Date.now();
      const dt = new Date(d).getTime();
      const diff = now - dt;
      if (diff < 0) return 'just now';
      if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
      if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
      if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
      return `${Math.floor(diff / 86400000)}d ago`;
    },
    duration(ms) {
      if (ms == null || ms < 0) return '—';
      if (ms < 1000) return `${ms}ms`;
      if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
      if (ms < 3600000) return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
      return `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`;
    },
    number(n) {
      if (n == null) return '0';
      if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
      if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
      return n.toLocaleString();
    },
    percent(n) {
      if (n == null) return '0%';
      return n.toFixed(1) + '%';
    },
    truncateId(id) {
      if (!id) return '—';
      return id.substring(0, 8) + '…';
    }
  };

  // ============================================================
  // EVENT BUS
  // ============================================================
  class EventBus {
    constructor() { this._listeners = {}; }
    on(evt, fn) {
      (this._listeners[evt] = this._listeners[evt] || []).push(fn);
      return () => this.off(evt, fn);
    }
    off(evt, fn) {
      const l = this._listeners[evt];
      if (l) this._listeners[evt] = l.filter(f => f !== fn);
    }
    emit(evt, data) {
      (this._listeners[evt] || []).forEach(fn => {
        try { fn(data); } catch (e) { console.error(`EventBus error [${evt}]:`, e); }
      });
    }
  }

  // ============================================================
  // GLOBAL STATE STORE
  // ============================================================
  class Store {
    constructor() {
      this.state = {
        user: null,
        token: localStorage.getItem('jobq_token') || null,
        organizations: [],
        currentOrg: null,
        projects: [],
        currentProject: null,
        queues: [],
        jobs: [],
        workers: [],
        metrics: {},
        wsConnected: false
      };
    }
    get(key) { return this.state[key]; }
    set(key, val) {
      this.state[key] = val;
      window.App.events.emit('store:' + key, val);
    }
  }

  // ============================================================
  // API CLIENT
  // ============================================================
  class ApiClient {
    constructor(baseUrl) {
      this.baseUrl = baseUrl || '';
    }

    _headers() {
      const h = { 'Content-Type': 'application/json' };
      const token = window.App.store.get('token');
      if (token) h['Authorization'] = 'Bearer ' + token;
      return h;
    }

    async _request(method, path, body, rawResponse) {
      const opts = { method, headers: this._headers() };
      if (body && method !== 'GET') opts.body = JSON.stringify(body);

      try {
        const res = await fetch(this.baseUrl + path, opts);
        if (res.status === 401) {
          window.App.logout();
          throw new Error('Session expired. Please log in again.');
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json.error || json.message || `Request failed (${res.status})`;
          throw new Error(msg);
        }
        return rawResponse ? { data: json, status: res.status, headers: res.headers } : json;
      } catch (err) {
        if (err.message === 'Failed to fetch') {
          throw new Error('Unable to connect to server. Is it running?');
        }
        throw err;
      }
    }

    get(path) { return this._request('GET', path); }
    post(path, body) { return this._request('POST', path, body); }
    patch(path, body) { return this._request('PATCH', path, body); }
    del(path) { return this._request('DELETE', path); }
  }

  // ============================================================
  // TOAST SYSTEM
  // ============================================================
  class Toast {
    constructor() {
      this.container = document.getElementById('toast-container');
    }

    show(type, title, message, duration = 4000) {
      const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };
      const el = document.createElement('div');
      el.className = `toast toast--${type}`;
      el.innerHTML = `
        <span class="toast-icon">${icons[type] || 'ℹ'}</span>
        <div class="toast-body">
          <div class="toast-title">${this._esc(title)}</div>
          ${message ? `<div class="toast-message">${this._esc(message)}</div>` : ''}
        </div>
        <button class="toast-close" aria-label="Close">&times;</button>
      `;
      el.querySelector('.toast-close').onclick = () => this._remove(el);
      this.container.appendChild(el);

      if (duration > 0) {
        setTimeout(() => this._remove(el), duration);
      }
    }

    success(title, msg) { this.show('success', title, msg); }
    error(title, msg) { this.show('error', title, msg, 6000); }
    warning(title, msg) { this.show('warning', title, msg); }
    info(title, msg) { this.show('info', title, msg); }

    _remove(el) {
      if (!el.parentNode) return;
      el.classList.add('toast-exit');
      setTimeout(() => el.remove(), 300);
    }

    _esc(s) {
      if (!s) return '';
      const div = document.createElement('div');
      div.textContent = s;
      return div.innerHTML;
    }
  }

  // ============================================================
  // WEBSOCKET MANAGER
  // ============================================================
  class WSManager {
    constructor() {
      this.ws = null;
      this.reconnectTimer = null;
      this.reconnectDelay = 1000;
      this.maxDelay = 30000;
    }

    connect() {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;

      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${location.host}/ws`;

      try {
        this.ws = new WebSocket(url);
      } catch (e) {
        console.warn('WebSocket connection failed:', e);
        this._scheduleReconnect();
        return;
      }

      this.ws.onopen = () => {
        this.reconnectDelay = 1000;
        window.App.store.set('wsConnected', true);
        this._updateStatus(true);
      };

      this.ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          window.App.events.emit('ws:' + msg.type, msg.data);
          window.App.events.emit('ws:message', msg);
        } catch (e) { /* ignore parse errors */ }
      };

      this.ws.onclose = () => {
        window.App.store.set('wsConnected', false);
        this._updateStatus(false);
        this._scheduleReconnect();
      };

      this.ws.onerror = () => {
        this.ws.close();
      };
    }

    disconnect() {
      clearTimeout(this.reconnectTimer);
      if (this.ws) { this.ws.close(); this.ws = null; }
      window.App.store.set('wsConnected', false);
      this._updateStatus(false);
    }

    _scheduleReconnect() {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, this.maxDelay);
        this.connect();
      }, this.reconnectDelay);
    }

    _updateStatus(connected) {
      const dot = document.getElementById('ws-status-dot');
      const label = document.getElementById('ws-status-label');
      if (dot) {
        dot.className = connected ? 'pulse-dot pulse-dot--live' : 'pulse-dot pulse-dot--offline';
      }
      if (label) {
        label.textContent = connected ? 'Connected' : 'Reconnecting...';
      }
    }
  }

  // ============================================================
  // ROUTER (hash-based SPA)
  // ============================================================
  class Router {
    constructor() {
      this.routes = {};
      this.currentRoute = null;
      this.currentCleanup = null;
      window.addEventListener('hashchange', () => this.navigate());
    }

    register(path, handler) {
      this.routes[path] = handler;
    }

    navigate(path) {
      if (path) {
        location.hash = path;
        return;
      }

      const hash = location.hash.slice(1) || '/dashboard';
      const [routePath, ...rest] = hash.split('/').filter(Boolean);
      const fullRoute = '/' + routePath;
      const params = rest;

      // Cleanup previous route
      if (this.currentCleanup && typeof this.currentCleanup === 'function') {
        try { this.currentCleanup(); } catch (e) { /* ignore */ }
      }
      this.currentCleanup = null;

      // Stop auto-refresh from previous page
      window.App.stopAutoRefresh();

      const handler = this.routes[fullRoute];
      if (!handler) {
        this.navigate('/dashboard');
        return;
      }

      // Update active nav
      document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.toggle('active', link.dataset.route === routePath);
      });

      // Update page title
      const titles = {
        dashboard: 'Dashboard',
        queues: 'Queues',
        jobs: 'Jobs',
        workers: 'Workers',
        logs: 'Logs',
        metrics: 'Metrics'
      };
      const pageTitle = document.getElementById('page-title');
      if (pageTitle) pageTitle.textContent = titles[routePath] || 'Dashboard';

      this.currentRoute = fullRoute;

      const container = document.getElementById('page-content');
      container.innerHTML = '';
      container.className = 'page-content page-enter';

      // Execute route handler
      const cleanup = handler(container, params);
      if (typeof cleanup === 'function') {
        this.currentCleanup = cleanup;
      }
    }
  }

  // ============================================================
  // APP SINGLETON
  // ============================================================
  const App = {
    api: new ApiClient(''),
    store: new Store(),
    events: new EventBus(),
    toast: new Toast(),
    ws: new WSManager(),
    router: new Router(),
    _autoRefreshTimers: [],

    // Auto refresh polling
    autoRefresh(fn, intervalMs = 5000) {
      fn(); // immediate call
      const id = setInterval(fn, intervalMs);
      this._autoRefreshTimers.push(id);
      return id;
    },

    stopAutoRefresh() {
      this._autoRefreshTimers.forEach(id => clearInterval(id));
      this._autoRefreshTimers = [];
    },

    // Animated counter
    animateCounter(el, target, duration = 800) {
      const start = parseInt(el.textContent.replace(/[^\d.-]/g, '')) || 0;
      const diff = target - start;
      if (diff === 0) { el.textContent = Fmt.number(target); return; }
      const startTime = performance.now();

      function tick(now) {
        const elapsed = now - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = Fmt.number(Math.round(start + diff * eased));
        if (progress < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    },

    // Skeleton loader helper
    skeleton(type = 'text', count = 3) {
      let html = '';
      for (let i = 0; i < count; i++) {
        const widths = ['', '--sm', '--md', '--lg'];
        const w = widths[i % widths.length];
        html += `<div class="skeleton skeleton-${type}${w ? ' skeleton-' + type + w : ''}"></div>`;
      }
      return html;
    },

    // Create a modal dynamically
    createModal(id, title, bodyHtml, footerHtml, cssClass = '') {
      // Remove existing if any
      const existing = document.getElementById(id);
      if (existing) existing.remove();

      const overlay = document.createElement('div');
      overlay.id = id;
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal ${cssClass}">
          <div class="modal-header">
            <h3 class="modal-title">${title}</h3>
            <button class="modal-close" data-modal-close aria-label="Close">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div class="modal-body">${bodyHtml}</div>
          ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
        </div>
      `;

      overlay.querySelector('[data-modal-close]').onclick = () => overlay.remove();
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
      });

      document.body.appendChild(overlay);
      return overlay;
    },

    closeModal(id) {
      const el = document.getElementById(id);
      if (el) el.remove();
    },

    // Auth methods
    async init() {
      const token = this.store.get('token');
      if (token) {
        try {
          const data = await this.api.get('/api/auth/me');
          const user = data.user || data;
          this.store.set('user', user);
          this._showApp();
          await this._loadInitialData();
          this.ws.connect();
          this.router.navigate();
        } catch (e) {
          this.store.set('token', null);
          localStorage.removeItem('jobq_token');
          this._showAuth();
        }
      } else {
        this._showAuth();
      }

      this._setupAuth();
      this._setupSidebar();
      this._startClock();
    },

    async login(email, password) {
      const data = await this.api.post('/api/auth/login', { email, password });
      this.store.set('token', data.token);
      this.store.set('user', data.user);
      localStorage.setItem('jobq_token', data.token);
      this._showApp();
      await this._loadInitialData();
      this.ws.connect();
      this.router.navigate();
      this.toast.success('Welcome back!', `Signed in as ${data.user.name}`);
    },

    async register(name, email, password) {
      const data = await this.api.post('/api/auth/register', { name, email, password });
      this.store.set('token', data.token);
      this.store.set('user', data.user);
      localStorage.setItem('jobq_token', data.token);
      this._showApp();
      await this._loadInitialData();
      this.ws.connect();
      this.router.navigate();
      this.toast.success('Account created!', 'Welcome to Codity JobQ');
    },

    logout() {
      this.store.set('token', null);
      this.store.set('user', null);
      localStorage.removeItem('jobq_token');
      this.ws.disconnect();
      this.stopAutoRefresh();
      this._showAuth();
    },

    async _loadInitialData() {
      try {
        const orgs = await this.api.get('/api/organizations');
        const orgList = orgs.organizations || orgs || [];
        this.store.set('organizations', orgList);
        if (orgList.length > 0) {
          this.store.set('currentOrg', orgList[0]);
          const projects = await this.api.get('/api/projects?org_id=' + orgList[0].id);
          const projList = projects.projects || projects || [];
          this.store.set('projects', projList);
          if (projList.length > 0) {
            this.store.set('currentProject', projList[0]);
          }
        }
      } catch (e) {
        console.warn('Failed to load initial data:', e);
      }
    },

    _showAuth() {
      document.getElementById('auth-modal').style.display = 'flex';
      document.getElementById('app-container').style.display = 'none';
    },

    _showApp() {
      document.getElementById('auth-modal').style.display = 'none';
      document.getElementById('app-container').style.display = 'flex';
      this._updateUserUI();
    },

    _updateUserUI() {
      const user = this.store.get('user');
      if (!user) return;
      const initials = (user.name || 'U').split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
      const nameEl = document.getElementById('user-name-sidebar');
      const emailEl = document.getElementById('user-email-sidebar');
      const avatarEl = document.getElementById('user-avatar-initials');
      if (nameEl) nameEl.textContent = user.name || 'User';
      if (emailEl) emailEl.textContent = user.email || '';
      if (avatarEl) avatarEl.textContent = initials;
    },

    _setupAuth() {
      // Login form
      const loginForm = document.getElementById('login-form');
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('login-submit-btn');
        const btnText = btn.querySelector('.btn-text');
        const btnLoader = btn.querySelector('.btn-loader');
        btn.disabled = true;
        btnText.style.display = 'none';
        btnLoader.style.display = 'inline-block';

        try {
          await this.login(
            document.getElementById('login-email').value,
            document.getElementById('login-password').value
          );
        } catch (err) {
          this.toast.error('Login failed', err.message);
        } finally {
          btn.disabled = false;
          btnText.style.display = 'inline';
          btnLoader.style.display = 'none';
        }
      });

      // Register form
      const registerForm = document.getElementById('register-form');
      registerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('register-submit-btn');
        const btnText = btn.querySelector('.btn-text');
        const btnLoader = btn.querySelector('.btn-loader');
        btn.disabled = true;
        btnText.style.display = 'none';
        btnLoader.style.display = 'inline-block';

        try {
          await this.register(
            document.getElementById('register-name').value,
            document.getElementById('register-email').value,
            document.getElementById('register-password').value
          );
        } catch (err) {
          this.toast.error('Registration failed', err.message);
        } finally {
          btn.disabled = false;
          btnText.style.display = 'inline';
          btnLoader.style.display = 'none';
        }
      });

      // Toggle forms
      document.getElementById('show-register-link').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('login-form').style.display = 'none';
        document.getElementById('register-form').style.display = 'block';
      });

      document.getElementById('show-login-link').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('register-form').style.display = 'none';
        document.getElementById('login-form').style.display = 'block';
      });

      // Logout
      document.getElementById('logout-btn').addEventListener('click', () => this.logout());
    },

    _setupSidebar() {
      const menuBtn = document.getElementById('mobile-menu-btn');
      const sidebar = document.getElementById('sidebar');
      const overlay = document.getElementById('sidebar-overlay');

      const toggleSidebar = () => {
        sidebar.classList.toggle('open');
        overlay.classList.toggle('visible');
      };

      if (menuBtn) menuBtn.addEventListener('click', toggleSidebar);
      if (overlay) overlay.addEventListener('click', toggleSidebar);

      // Close sidebar on nav click (mobile)
      document.querySelectorAll('.nav-link').forEach(link => {
        link.addEventListener('click', () => {
          if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
            overlay.classList.remove('visible');
          }
        });
      });
    },

    _startClock() {
      const clockEl = document.getElementById('topbar-clock');
      const update = () => {
        if (clockEl) {
          clockEl.textContent = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
      };
      update();
      setInterval(update, 1000);
    }
  };

  // ============================================================
  // REGISTER ROUTES
  // ============================================================
  App.router.register('/dashboard', (container, params) => {
    if (window.DashboardComponent) return window.DashboardComponent.render(container);
  });
  App.router.register('/queues', (container, params) => {
    if (window.QueuesComponent) return window.QueuesComponent.render(container, params);
  });
  App.router.register('/jobs', (container, params) => {
    if (window.JobsComponent) return window.JobsComponent.render(container, params);
  });
  App.router.register('/workers', (container, params) => {
    if (window.WorkersComponent) return window.WorkersComponent.render(container, params);
  });
  App.router.register('/logs', (container, params) => {
    if (window.LogsComponent) return window.LogsComponent.render(container, params);
  });
  App.router.register('/metrics', (container, params) => {
    if (window.MetricsComponent) return window.MetricsComponent.render(container, params);
  });

  // Expose globally
  window.App = App;
  window.Fmt = Fmt;

  // Init on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => App.init());
  } else {
    App.init();
  }
})();
