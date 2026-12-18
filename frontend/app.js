// Kaizema Pure Water — frontend console logic
const TOKEN_KEY = 'kaizema-token';
const USER_KEY = 'kaizema-user';
const DEPLOYED_API_BASE = 'https://kaizema-purewater-system.vercel.app';
const IS_TAURI_APP = location.protocol === 'tauri:' ||
  location.hostname === 'tauri.localhost' ||
  Boolean(window.__TAURI_INTERNALS__);
const API_BASE = IS_TAURI_APP || !['http:', 'https:'].includes(location.protocol)
  ? DEPLOYED_API_BASE
  : location.origin;

let UNIT_PRICE = 10;
let RECORDS = [];
let USERS = [];
let CURRENT_ROLE = 'employee';
let CURRENT_USER = '';
let CURRENT_USER_ID = null;
let CURRENT_TAB = 'dashboard';
let ACTIVE_FILTER = 'all';
let ADMIN_ANALYTICS = null;

// ---------------- session helpers ----------------

function getToken() { return localStorage.getItem(TOKEN_KEY); }
function getStoredUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); }
  catch { return null; }
}
function saveSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  CURRENT_ROLE = user.role;
  CURRENT_USER = user.username;
  CURRENT_USER_ID = user.id;
}
function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  CURRENT_ROLE = 'employee';
  CURRENT_USER = '';
  CURRENT_USER_ID = null;
  UNIT_PRICE = 10;
  CURRENT_TAB = 'dashboard';
  ACTIVE_FILTER = 'all';
}

async function fetchJson(url, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(API_BASE + url, Object.assign({}, options, { headers, signal: controller.signal }));
    clearTimeout(timer);
    const ct = response.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await response.json() : await response.text();
    if (response.status === 401) {
      clearSession();
      showLogin();
      return { ok: false, error: 'Session expired — please sign in again.', response };
    }
    if (!response.ok) {
      const errMsg = (data && typeof data === 'object' && data.error) ? data.error : `HTTP ${response.status}`;
      return { ok: false, error: errMsg, response };
    }
    return { ok: true, data, response };
  } catch (error) {
    clearTimeout(timer);
    return { ok: false, error: error.name === 'AbortError' ? 'Request timed out — server may not be running.' : (error.message || String(error)) };
  }
}

async function fetchUnitPrice() {
  const res = await fetchJson('/api/settings');
  if (res.ok && res.data && typeof res.data.unit_price === 'number') {
    UNIT_PRICE = res.data.unit_price;
  }
  document.querySelectorAll('[data-bind="unitPrice"]').forEach(el => { el.textContent = UNIT_PRICE; });
  const input = document.getElementById('unitPriceInput');
  if (input) input.value = UNIT_PRICE;
}

// ---------------- auth UI ----------------

function setMessage(msg, kind = 'info') {
  const box = document.getElementById('loginErr');
  if (!box) return;
  box.textContent = msg;
  box.style.color = kind === 'error' ? '#FF6B6B' : '#2FD1D9';
}

function setResetMessage(msg, kind) {
  const errBox = document.getElementById('resetErr');
  const okBox = document.getElementById('resetOk');
  if (errBox) errBox.textContent = kind === 'error' ? msg : '';
  if (okBox) okBox.textContent = kind === 'ok' ? msg : '';
}

function showLogin() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('app').style.display = 'none';
  document.getElementById('loginForm').style.display = 'block';
  document.getElementById('resetForm').style.display = 'none';
  document.getElementById('registerForm').style.display = 'none';
  setMessage('');
  setResetMessage('', null);
}

function showApp() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('app').style.display = 'block';
}

function toggleResetForm(event) {
  if (event) event.preventDefault();
  const login = document.getElementById('loginForm');
  const reset = document.getElementById('resetForm');
  document.getElementById('registerForm').style.display = 'none';
  const showReset = reset.style.display === 'none';
  login.style.display = showReset ? 'none' : 'block';
  reset.style.display = showReset ? 'block' : 'none';
  setMessage('');
  setResetMessage('', null);
}

function toggleRegisterForm(event) {
  if (event) event.preventDefault();
  const login = document.getElementById('loginForm');
  const register = document.getElementById('registerForm');
  document.getElementById('resetForm').style.display = 'none';
  const showRegister = register.style.display === 'none';
  login.style.display = showRegister ? 'none' : 'block';
  register.style.display = showRegister ? 'block' : 'none';
  setMessage('');
  document.getElementById('registerErr').textContent = '';
}

async function attemptRegister() {
  const username = document.getElementById('registerUsername').value.trim();
  const password = document.getElementById('registerPassword').value;
  const box = document.getElementById('registerErr');
  box.textContent = '';
  if (!username || !password) {
    box.textContent = 'Enter a username and password';
    box.style.color = '#FF6B6B';
    return;
  }
  if (password.length < 8) {
    box.textContent = 'Password must be at least 8 characters';
    box.style.color = '#FF6B6B';
    return;
  }
  const res = await fetchJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    box.textContent = res.error || 'Could not create account';
    box.style.color = '#FF6B6B';
    return;
  }
  saveSession(res.data.token, res.data.user);
  await fetchUnitPrice();
  showApp();
  await initDashboard();
}

document.getElementById('passInput').addEventListener('keydown', e => { if (e.key === 'Enter') attemptLogin(); });
document.getElementById('userInput').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('passInput').focus(); });

async function attemptLogin() {
  const btn = document.querySelector('#loginForm .login-btn');
  const username = document.getElementById('userInput').value.trim();
  const password = document.getElementById('passInput').value;
  setMessage('');
  if (!username || !password) { setMessage('Enter username and password', 'error'); return; }

  if (btn) { btn.disabled = true; btn.textContent = 'Signing in...'; }
  try {
    const res = await fetchJson('/api/auth', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) { setMessage(res.error || 'Invalid credentials', 'error'); return; }

    saveSession(res.data.token, res.data.user);
    await fetchUnitPrice();
    showApp();
    await initDashboard();
  } catch (err) {
    setMessage('Connection failed — is the server running?', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Sign in'; }
  }
}

async function applyResetCode() {
  const username = document.getElementById('resetUsername').value.trim();
  const code = document.getElementById('resetCode').value.trim();
  const newPassword = document.getElementById('resetNewPassword').value;
  setResetMessage('', null);
  if (!username || !code || !newPassword) {
    setResetMessage('All fields are required', 'error'); return;
  }
  if (newPassword.length < 8) {
    setResetMessage('New password must be at least 8 characters', 'error'); return;
  }
  const res = await fetchJson('/api/auth/reset', {
    method: 'POST',
    body: JSON.stringify({ username, code, newPassword }),
  });
  if (!res.ok) { setResetMessage(res.error || 'Could not reset password', 'error'); return; }
  setResetMessage('Password updated. Please sign in.', 'ok');
  document.getElementById('userInput').value = username;
  document.getElementById('passInput').value = '';
  toggleResetForm();
}

function logout() {
  clearSession();
  document.getElementById('userInput').value = '';
  document.getElementById('passInput').value = '';
  showLogin();
}

// ---------------- rehydration ----------------

async function tryRehydrate() {
  const token = getToken();
  const user = getStoredUser();
  if (!token || !user) { showLogin(); return; }
  const res = await fetchJson('/api/auth/me');
  if (!res.ok) { clearSession(); showLogin(); return; }
  CURRENT_ROLE = res.data.user.role;
  CURRENT_USER = res.data.user.username;
  CURRENT_USER_ID = res.data.user.id;
  await fetchUnitPrice();
  showApp();
  await initDashboard();
}

// ---------------- navigation tabs & filters ----------------

function switchTab(tabName) {
  if (tabName === 'admin' && CURRENT_ROLE !== 'admin') return;
  CURRENT_TAB = tabName;
  document.querySelectorAll('.tab-view').forEach(el => { el.style.display = 'none'; });
  document.querySelectorAll('.nav-tab').forEach(el => { el.classList.remove('active'); });

  if (tabName === 'admin') {
    document.getElementById('viewAdmin').style.display = 'block';
    document.getElementById('tab-admin').classList.add('active');
    renderUsers();
  } else if (tabName === 'reports') {
    document.getElementById('viewReports').style.display = 'block';
    document.getElementById('tab-reports').classList.add('active');
    renderReports();
    if (CURRENT_ROLE === 'admin') loadAdminAnalytics();
  } else {
    document.getElementById('viewDashboard').style.display = 'block';
    document.getElementById('tab-dashboard').classList.add('active');
    renderChart();
  }
}

function setDateShortcut(type) {
  const input = document.getElementById('f_date');
  if (!input) return;
  const d = new Date();
  if (type === 'yesterday') d.setDate(d.getDate() - 1);
  input.value = d.toISOString().slice(0, 10);
  input.dispatchEvent(new Event('change'));
}

function loadSelectedRecordIntoForm() {
  const date = selectedOperationsDate();
  const record = RECORDS.find(item => item.date === date);
  document.getElementById('f_produced').value = record ? record.produced : '';
  document.getElementById('f_sold').value = record ? record.sold : '';
  document.getElementById('f_issues').value = record ? record.issues : '';
  document.getElementById('f_notes').value = record ? (record.notes || '') : '';
  updateRevenuePreview();
}

function filterRange(preset) {
  ACTIVE_FILTER = preset;
  document.querySelectorAll('.filter-pill').forEach(el => el.classList.remove('active'));
  const btn = document.getElementById(`btn-filter-${preset}`);
  if (btn) btn.classList.add('active');
  renderHistory();
}

// ---------------- formatters / utilities ----------------

function fmt(n) { return Number(n || 0).toLocaleString(); }
function fmtMoney(n) { return 'NLE ' + Number(n || 0).toLocaleString(); }
function todayISO() { return new Date().toISOString().slice(0, 10); }
function pctChange(curr, prev) {
  if (prev === 0 || prev === undefined || prev === null) return null;
  return ((curr - prev) / prev) * 100;
}

function sachetGauge(pct, color) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const fillH = 52 * (p / 100);
  const fillY = 56 - fillH;
  const uid = 'g' + Math.random().toString(36).slice(2, 8);
  return `<svg viewBox="0 0 34 60" width="34" height="60">
    <defs>
      <clipPath id="clip_${uid}"><path d="M17 2 C 8 2 4 10 4 20 L4 48 C4 54 9 58 17 58 C25 58 30 54 30 48 L30 20 C30 10 26 2 17 2 Z"/></clipPath>
      <linearGradient id="grad_${uid}" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.95"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0.55"/>
      </linearGradient>
    </defs>
    <path d="M17 2 C 8 2 4 10 4 20 L4 48 C4 54 9 58 17 58 C25 58 30 54 30 48 L30 20 C30 10 26 2 17 2 Z"
      fill="rgba(255,255,255,0.04)" stroke="var(--line)" stroke-width="1.5"/>
    <g clip-path="url(#clip_${uid})">
      <rect x="0" y="${fillY}" width="34" height="${fillH}" fill="url(#grad_${uid})"/>
    </g>
  </svg>`;
}

// ---------------- render ----------------

function renderKPIs() {
  const grid = document.getElementById('kpiGrid');
  const last = RECORDS[RECORDS.length - 1];
  const prev = RECORDS[RECORDS.length - 2];

  // Daily target progress
  const targetVal = document.getElementById('targetVal');
  const targetFill = document.getElementById('targetFill');
  const todayRecord = RECORDS.find(r => r.date === todayISO()) || last;
  const todayProduced = todayRecord ? todayRecord.produced : 0;
  const targetGoal = 500;
  const targetPct = Math.min(100, Math.round((todayProduced / targetGoal) * 100));
  if (targetVal) targetVal.textContent = `${fmt(todayProduced)} / ${targetGoal} (${targetPct}%)`;
  if (targetFill) targetFill.style.width = `${targetPct}%`;

  if (!last) {
    grid.innerHTML = `<div class="panel" style="grid-column:1/-1;"><div class="empty-state">No records yet — log today's numbers below.</div></div>`;
    return;
  }

  const produced = last.produced;
  const sold = last.sold;
  const issues = last.issues;
  const revenue = sold * UNIT_PRICE;
  const maxProduced = Math.max(...RECORDS.map(r => r.produced), 1);
  const maxRevenue = Math.max(...RECORDS.map(r => r.sold * UNIT_PRICE), 1);
  const sellThrough = produced > 0 ? (sold / produced) * 100 : 0;
  const issueRate = produced > 0 ? (issues / produced) * 100 : 0;

  const dProduced = prev ? pctChange(produced, prev.produced) : null;
  const dSold = prev ? pctChange(sold, prev.sold) : null;
  const dRevenue = prev ? pctChange(revenue, prev.sold * UNIT_PRICE) : null;
  const dIssues = prev ? pctChange(issues, prev.issues) : null;

  function deltaHtml(val, invert) {
    if (val === null) return `<span class="kpi-delta flat">first entry</span>`;
    const good = invert ? val <= 0 : val >= 0;
    const cls = val === 0 ? 'flat' : (good ? 'up' : 'down');
    const arrow = val === 0 ? '→' : (val > 0 ? '▲' : '▼');
    return `<span class="kpi-delta ${cls}">${arrow} ${Math.abs(val).toFixed(1)}% vs prev day</span>`;
  }

  grid.innerHTML = `
    <div class="kpi-card">
      <div class="gauge-wrap">${sachetGauge((produced / maxProduced) * 100, '#2FD1D9')}</div>
      <div class="info">
        <div class="kpi-label">Produced</div>
        <div class="kpi-value">${fmt(produced)}</div>
        ${deltaHtml(dProduced, false)}
      </div>
    </div>
    <div class="kpi-card">
      <div class="gauge-wrap">${sachetGauge(sellThrough, '#3ECF8E')}</div>
      <div class="info">
        <div class="kpi-label">Sold</div>
        <div class="kpi-value">${fmt(sold)}</div>
        ${deltaHtml(dSold, false)}
      </div>
    </div>
    <div class="kpi-card">
      <div class="gauge-wrap">${sachetGauge(issueRate, '#FF6B6B')}</div>
      <div class="info">
        <div class="kpi-label">Issues / Leakage</div>
        <div class="kpi-value">${fmt(issues)}</div>
        ${deltaHtml(dIssues, true)}
      </div>
    </div>
    <div class="kpi-card">
      <div class="gauge-wrap">${sachetGauge((revenue / maxRevenue) * 100, '#F2B84B')}</div>
      <div class="info">
        <div class="kpi-label">Revenue</div>
        <div class="kpi-value">${fmtMoney(revenue)}</div>
        ${deltaHtml(dRevenue, false)}
      </div>
    </div>
  `;
}

function renderChart() {
  const host = document.getElementById('chartHost');
  if (!host || host.clientWidth === 0) return;
  const last7 = RECORDS.slice(-7);
  if (last7.length === 0) {
    host.innerHTML = `<div class="empty-state">Nothing to chart yet.</div>`;
    return;
  }
  const w = host.clientWidth || 480, h = 220;
  const padL = 36, padB = 26, padT = 10, padR = 8;
  const chartW = w - padL - padR, chartH = h - padT - padB;
  const maxVal = Math.max(...last7.map(r => Math.max(r.produced, r.sold)), 1);
  const bw = chartW / last7.length;
  const barW = Math.min(22, bw * 0.28);
  let bars = '';
  last7.forEach((r, i) => {
    const cx = padL + bw * i + bw / 2;
    const hProd = (r.produced / maxVal) * chartH;
    const hSold = (r.sold / maxVal) * chartH;
    const yProd = padT + chartH - hProd;
    const ySold = padT + chartH - hSold;
    bars += `<rect x="${cx - barW - 2}" y="${yProd}" width="${barW}" height="${hProd}" rx="3" fill="#2FD1D9" opacity="0.9"/>`;
    bars += `<rect x="${cx + 2}" y="${ySold}" width="${barW}" height="${hSold}" rx="3" fill="#3ECF8E" opacity="0.9"/>`;
    bars += `<text x="${cx}" y="${h - 8}" text-anchor="middle" font-size="9.5" fill="#7FA3AC" font-family="JetBrains Mono">${r.date.slice(5)}</text>`;
  });
  let grid = '';
  for (let g = 0; g <= 2; g++) {
    const y = padT + chartH - (chartH / 2) * g;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1F4A5E" stroke-width="1"/>`;
    grid += `<text x="4" y="${y + 3}" font-size="9" fill="#7FA3AC" font-family="JetBrains Mono">${Math.round(maxVal * g / 2)}</text>`;
  }
  host.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${grid}${bars}</svg><div style="display:flex; gap:16px; justify-content:center; margin-top:6px; font-size:0.72rem; color:var(--muted);"><span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#2FD1D9;margin-right:5px;"></span>Produced</span><span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#3ECF8E;margin-right:5px;"></span>Sold</span></div>`;
}

function renderHistory() {
  const body = document.getElementById('historyBody');
  const empty = document.getElementById('emptyState');
  const wrap = document.querySelector('.table-wrap');
  if (!body) return;

  let filtered = [...RECORDS];
  const now = new Date();
  if (ACTIVE_FILTER === 'week') {
    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(now.getDate() - 7);
    filtered = filtered.filter(r => new Date(r.date) >= oneWeekAgo);
  } else if (ACTIVE_FILTER === 'month') {
    const oneMonthAgo = new Date();
    oneMonthAgo.setDate(now.getDate() - 30);
    filtered = filtered.filter(r => new Date(r.date) >= oneMonthAgo);
  }

  if (filtered.length === 0) {
    if (wrap) wrap.style.display = 'none';
    if (empty) empty.style.display = 'block';
    return;
  }
  if (wrap) wrap.style.display = 'block';
  if (empty) empty.style.display = 'none';

  const rows = [...filtered].reverse().map((r, idxRev) => {
    const idx = filtered.length - 1 - idxRev;
    const prev = filtered[idx - 1];
    const revenue = r.sold * UNIT_PRICE;
    const sellThrough = r.produced > 0 ? ((r.sold / r.produced) * 100).toFixed(1) : '0.0';
    const dRev = prev ? pctChange(revenue, prev.sold * UNIT_PRICE) : null;
    let deltaCell = '<span style="color:var(--muted); font-size:0.78rem;">—</span>';
    if (dRev !== null) {
      const cls = dRev >= 0 ? 'good' : 'bad';
      const arrow = dRev >= 0 ? '▲' : '▼';
      deltaCell = `<span class="badge ${cls}">${arrow} ${Math.abs(dRev).toFixed(1)}%</span>`;
    }
    const notesStr = escapeHtml(r.notes || '—');
    const deleteButton = CURRENT_ROLE === 'admin' ? `<td><button class="row-del" onclick="deleteRecord('${r.date}')">Delete</button></td>` : '<td></td>';
    return `<tr><td class="mono-cell">${r.date}</td><td class="mono-cell">${fmt(r.produced)}</td><td class="mono-cell">${fmt(r.sold)}</td><td class="mono-cell">${fmt(r.issues)}</td><td class="mono-cell">${sellThrough}%</td><td class="mono-cell">${fmtMoney(revenue)}</td><td>${deltaCell}</td><td style="font-size:0.78rem; color:var(--muted); max-width:180px; overflow:hidden; text-overflow:ellipsis;">${notesStr}</td>${deleteButton}</tr>`;
  }).join('');
  body.innerHTML = rows;
  filterHistory();
}

function filterHistory() {
  const input = document.getElementById('searchInput');
  if (!input) return;
  const query = (input.value || '').trim().toLowerCase();
  const rows = document.querySelectorAll('#historyBody tr');
  rows.forEach(tr => {
    const text = tr.textContent.toLowerCase();
    tr.style.display = text.includes(query) ? '' : 'none';
  });
}

function exportCSV() {
  if (!RECORDS.length) {
    alert('No records available to export.');
    return;
  }
  const headers = ['Date', 'Bundles Produced', 'Bundles Sold', 'Bundles With Issues', 'Sell-Through (%)', 'Revenue (NLE)', 'Shift Notes'];
  const csvRows = [headers.join(',')];
  RECORDS.forEach(r => {
    const sellThrough = r.produced > 0 ? ((r.sold / r.produced) * 100).toFixed(1) : '0.0';
    const revenue = r.sold * UNIT_PRICE;
    const safeNote = `"${String(r.notes || '').replace(/"/g, '""')}"`;
    csvRows.push([r.date, r.produced, r.sold, r.issues, sellThrough, revenue, safeNote].join(','));
  });

  const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `kaizema_production_history_${todayISO()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function triggerPrint() {
  window.print();
}

// ---------------- shift batch calculator ----------------

function toggleCalculatorModal() {
  const modal = document.getElementById('calcModal');
  if (!modal) return;
  const isShown = modal.style.display !== 'none';
  modal.style.display = isShown ? 'none' : 'flex';
  if (!isShown) runBatchCalc();
}

function runBatchCalc() {
  const targetInput = document.getElementById('calcTarget');
  const revEl = document.getElementById('calcRev');
  const rollsEl = document.getElementById('calcRolls');
  if (!targetInput || !revEl || !rollsEl) return;

  const target = Number(targetInput.value) || 0;
  const rev = target * UNIT_PRICE;
  // ~200 bundles per sachet film roll standard estimate
  const rolls = (target / 200).toFixed(1);

  revEl.textContent = fmtMoney(rev);
  rollsEl.textContent = `~ ${rolls} Rolls`;
}

function applyCalcTarget() {
  const targetInput = document.getElementById('calcTarget');
  if (targetInput) {
    const val = Number(targetInput.value) || 0;
    document.getElementById('f_produced').value = val;
    document.getElementById('f_sold').value = val;
    updateRevenuePreview();
  }
  toggleCalculatorModal();
}

function renderReports() {
  const host = document.getElementById('reportsGrid');
  if (!host) return;

  const totalProduced = RECORDS.reduce((sum, r) => sum + r.produced, 0);
  const totalSold = RECORDS.reduce((sum, r) => sum + r.sold, 0);
  const totalIssues = RECORDS.reduce((sum, r) => sum + r.issues, 0);
  const totalRevenue = totalSold * UNIT_PRICE;
  const avgSellThrough = totalProduced > 0 ? ((totalSold / totalProduced) * 100).toFixed(1) : '0.0';

  host.innerHTML = `
    <div class="report-card">
      <div class="r-title">Total Lifetime Revenue</div>
      <div class="r-val">${fmtMoney(totalRevenue)}</div>
      <div class="r-sub">Across ${RECORDS.length} recorded entry dates</div>
    </div>
    <div class="report-card">
      <div class="r-title">Total Bundles Produced</div>
      <div class="r-val">${fmt(totalProduced)}</div>
      <div class="r-sub">Total manufactured units</div>
    </div>
    <div class="report-card">
      <div class="r-title">Total Bundles Sold</div>
      <div class="r-val">${fmt(totalSold)}</div>
      <div class="r-sub">Total distributed &amp; sold</div>
    </div>
    <div class="report-card">
      <div class="r-title">Overall Sell-Through</div>
      <div class="r-val" style="color:var(--good);">${avgSellThrough}%</div>
      <div class="r-sub">Ratio of sales to production</div>
    </div>
    <div class="report-card">
      <div class="r-title">Total Issues / Leakage</div>
      <div class="r-val" style="color:var(--bad);">${fmt(totalIssues)}</div>
      <div class="r-sub">Total damaged / defective bundles</div>
    </div>
    <div class="report-card">
      <div class="r-title">Current Unit Price</div>
      <div class="r-val" style="color:var(--warn);">NLE ${UNIT_PRICE}</div>
      <div class="r-sub">Price per bundle sold</div>
    </div>
  `;
}

function analyticsDateDefaults() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

async function loadAdminAnalytics() {
  if (CURRENT_ROLE !== 'admin') return;
  const fromInput = document.getElementById('analyticsFrom');
  const toInput = document.getElementById('analyticsTo');
  if (!fromInput.value || !toInput.value) {
    const defaults = analyticsDateDefaults();
    fromInput.value = defaults.from;
    toInput.value = defaults.to;
  }
  const errorHost = document.getElementById('analyticsError');
  errorHost.textContent = '';
  if (fromInput.value > toInput.value) {
    errorHost.textContent = 'The start date must be on or before the end date.';
    return;
  }
  const query = new URLSearchParams({ from: fromInput.value, to: toInput.value });
  const response = await fetchJson(`/api/admin/analytics?${query}`);
  if (!response.ok) {
    errorHost.textContent = response.error || 'Could not load employee analytics.';
    return;
  }
  ADMIN_ANALYTICS = response.data;
  renderAdminAnalytics();
}

function renderAnalyticsTableRows(rows, columns, emptyMessage) {
  if (!rows.length) return `<tr><td colspan="${columns}" class="analytics-empty">${escapeHtml(emptyMessage)}</td></tr>`;
  return rows.join('');
}

function renderAnalyticsBars(hostId, rows, labelKey, valueKey, formatter, color) {
  const host = document.getElementById(hostId);
  if (!rows.length) {
    host.innerHTML = '<div class="analytics-empty">No data in this date range.</div>';
    return;
  }
  const max = Math.max(...rows.map(row => Number(row[valueKey]) || 0), 1);
  host.innerHTML = rows.map(row => {
    const value = Number(row[valueKey]) || 0;
    const width = value > 0 ? Math.max(2, (value / max) * 100) : 0;
    const label = escapeHtml(row[labelKey]);
    return `<div class="analytics-bar-row">
      <span class="analytics-bar-label" title="${label}">${label}</span>
      <span class="analytics-bar-track"><span class="analytics-bar-fill" style="display:block;width:${width}%;${color ? `background:${color};` : ''}"></span></span>
      <span class="analytics-bar-value">${escapeHtml(formatter(value))}</span>
    </div>`;
  }).join('');
}

function renderAdminAnalytics() {
  const data = ADMIN_ANALYTICS;
  if (!data) return;
  const totals = data.totals;
  document.getElementById('adminAnalyticsKpis').innerHTML = [
    ['Bundles sold', fmt(totals.bundles_sold), `${fmt(totals.production_entries)} daily production records`],
    ['Bundles produced', fmt(totals.bundles_produced), `${fmt(totals.bundles_with_issues)} bundles with issues`],
    ['Recorded sales revenue', fmtMoney(totals.sales_revenue), 'Daily production/sales records only'],
    ['Distribution trip sales', fmtMoney(totals.distribution_revenue), `${fmt(totals.distribution_trips)} trips · shown separately to avoid double counting`],
    ['Collections outstanding', fmtMoney(totals.outstanding), `${fmtMoney(totals.collections)} collected from trips`],
    ['Operating expenses', fmtMoney(totals.expenses), 'From daily expense entries'],
    ['Employee attendance', fmt(totals.employees_with_attendance), `${fmt(totals.attendance_sessions)} sessions · ${fmt(totals.active_sessions)} currently open`],
  ].map(([title, value, sub]) => `
    <div class="report-card"><div class="r-title">${escapeHtml(title)}</div><div class="r-val">${escapeHtml(value)}</div><div class="r-sub">${escapeHtml(sub)}</div></div>
  `).join('');

  renderDailyAnalyticsChart((data.daily || []).slice(-14));
  renderAnalyticsBars('analyticsExpenseChart', data.expense_categories || [], 'category', 'total', fmtMoney, '#F2B84B');
  document.getElementById('analyticsUnattributed').textContent =
    `${data.unattributed_note} ${fmt(totals.unattributed_entries)} historical records (${fmt(totals.unattributed_bundles_sold)} bundles sold; ${fmtMoney(totals.unattributed_revenue)}) have no employee attribution.`;

  const employeeRows = (data.employees || []).map(employee => `<tr>
    <td>${escapeHtml(employee.username)}</td>
    <td>${escapeHtml(employee.role)}</td>
    <td>${fmt(employee.records_saved)}</td>
    <td>${fmt(employee.bundles_sold)}</td>
    <td>${fmtMoney(employee.record_revenue)}</td>
    <td>${fmt(employee.attendance_days)}</td>
    <td>${(Number(employee.working_minutes || 0) / 60).toFixed(1)}</td>
    <td>${fmt(employee.active_sessions)}</td>
  </tr>`);
  document.getElementById('analyticsEmployees').innerHTML = renderAnalyticsTableRows(employeeRows, 8, 'No user accounts found.');

  const driverRows = (data.drivers || []).map(driver => `<tr>
    <td>${escapeHtml(driver.name)}</td><td>${fmt(driver.trips)}</td><td>${fmt(driver.bundles_sold)}</td>
    <td>${fmtMoney(driver.revenue)}</td><td>${fmtMoney(driver.collections)}</td><td>${fmtMoney(driver.outstanding)}</td>
  </tr>`);
  document.getElementById('analyticsDrivers').innerHTML = renderAnalyticsTableRows(driverRows, 6, 'No distribution trips in this date range.');

  const attendanceRows = (data.attendance_people || []).map(employee => `<tr>
    <td>${escapeHtml(employee.name)}</td><td>${escapeHtml(employee.position || '—')}</td><td>${fmt(employee.attendance_days)}</td>
    <td>${fmt(employee.sessions)}</td><td>${(Number(employee.working_minutes || 0) / 60).toFixed(1)}</td><td>${fmt(employee.active_sessions)}</td>
  </tr>`);
  document.getElementById('analyticsAttendance').innerHTML = renderAnalyticsTableRows(attendanceRows, 6, 'No attendance sessions in this date range.');

  const expenseRows = (data.expense_responsibles || []).map(person => `<tr>
    <td>${escapeHtml(person.name)}</td><td>${fmt(person.count)}</td><td>${fmtMoney(person.total)}</td>
  </tr>`);
  document.getElementById('analyticsExpensePeople').innerHTML = renderAnalyticsTableRows(expenseRows, 3, 'No expenses with a responsible person in this date range.');
}

function renderDailyAnalyticsChart(rows) {
  const host = document.getElementById('analyticsDailyChart');
  if (!rows.length) {
    host.innerHTML = '<div class="analytics-empty">No data in this date range.</div>';
    return;
  }
  const max = Math.max(...rows.map(row => Math.max(Number(row.produced) || 0, Number(row.sold) || 0)), 1);
  host.innerHTML = rows.map(row => {
    const produced = Number(row.produced) || 0;
    const sold = Number(row.sold) || 0;
    return `<div class="analytics-daily-row">
      <span class="analytics-bar-label">${escapeHtml(row.date)}</span>
      <div class="analytics-dual-bars">
        <span class="analytics-bar-track"><span class="analytics-bar-fill" style="display:block;width:${(produced / max) * 100}%"></span></span>
        <span class="analytics-bar-track"><span class="analytics-bar-fill" style="display:block;width:${(sold / max) * 100}%;background:#3ECF8E"></span></span>
      </div>
      <span class="analytics-bar-value">${fmt(produced)} / ${fmt(sold)}</span>
    </div>`;
  }).join('') + '<div class="analytics-legend"><span>Produced</span><span>Sold</span></div>';
}

async function updateUnitPrice() {
  const input = document.getElementById('unitPriceInput');
  if (!input) return;
  const newPrice = Number(input.value);
  if (!newPrice || newPrice <= 0) {
    alert('Please enter a valid positive unit price');
    return;
  }
  const res = await fetchJson('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ unit_price: newPrice }),
  });
  if (!res.ok) {
    alert(res.error || 'Could not update unit price');
    return;
  }
  UNIT_PRICE = newPrice;
  document.querySelectorAll('[data-bind="unitPrice"]').forEach(el => { el.textContent = UNIT_PRICE; });
  alert(`Unit price successfully updated to NLE ${UNIT_PRICE}`);
  renderAll();
}

function updateRevenuePreview() {
  const sold = Number(document.getElementById('f_sold').value) || 0;
  document.getElementById('revenuePreview').textContent = fmtMoney(sold * UNIT_PRICE);
}

// ---------------- records ----------------

async function saveRecord() {
  const date = document.getElementById('f_date').value || todayISO();
  const produced = Number(document.getElementById('f_produced').value) || 0;
  const sold = Number(document.getElementById('f_sold').value) || 0;
  const issues = Number(document.getElementById('f_issues').value) || 0;
  const notes = document.getElementById('f_notes').value.trim();

  if (sold + issues > produced) {
    if (!confirm('Sold + issues is more than bundles produced for this date. Save anyway?')) return;
  }

  const response = await fetchJson('/api/records', {
    method: 'POST',
    body: JSON.stringify({ date, produced, sold, issues, notes }),
  });
  if (!response.ok) {
    alert(response.error || 'Could not save');
    return;
  }
  await loadRecords();
  renderAll();
  document.getElementById('f_produced').value = '';
  document.getElementById('f_sold').value = '';
  document.getElementById('f_issues').value = '';
  document.getElementById('f_notes').value = '';
  updateRevenuePreview();
}

async function deleteRecord(date) {
  if (!confirm(`Delete the record for ${date}?`)) return;
  const response = await fetchJson(`/api/records/${date}`, { method: 'DELETE' });
  if (!response.ok) {
    alert(response.error || 'Could not delete');
    return;
  }
  await loadRecords();
  renderAll();
}

async function loadRecords() {
  const response = await fetchJson('/api/records');
  if (response.ok) {
    RECORDS = response.data || [];
    RECORDS.sort((a, b) => a.date.localeCompare(b.date));
  } else {
    RECORDS = [];
  }
}

// ---------------- daily operations ----------------

let DAILY_OPERATIONS = null;

function selectedOperationsDate() {
  return document.getElementById('f_date')?.value || todayISO();
}

function updateTripCalculations() {
  const sold = Number(document.getElementById('trip_sold')?.value) || 0;
  const returned = Number(document.getElementById('trip_returned')?.value) || 0;
  const price = Number(document.getElementById('trip_price')?.value) || 0;
  const collected = Number(document.getElementById('trip_collected')?.value) || 0;
  const loaded = sold + returned;
  const revenue = sold * price;
  const outstanding = revenue - collected;
  const host = document.getElementById('tripCalculation');
  if (host) host.textContent = `Loaded: ${fmt(loaded)} · Revenue: ${fmtMoney(revenue)} · Outstanding: ${fmtMoney(outstanding)}`;
}

async function loadDailyOperations() {
  const date = selectedOperationsDate();
  const response = await fetchJson(`/api/operations/${date}`);
  if (!response.ok) {
    DAILY_OPERATIONS = null;
    return;
  }
  DAILY_OPERATIONS = response.data;
  renderDailyOperations();
}

function operationSummaryHtml(items) {
  return items.map(([label, value]) => `
    <div class="operation-summary-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>
  `).join('');
}

function renderDailyOperations() {
  if (!DAILY_OPERATIONS) return;
  const s = DAILY_OPERATIONS.summary || {};
  document.getElementById('tripSummary').innerHTML = operationSummaryHtml([
    ['Trips', fmt(s.trips || 0)],
    ['Loaded', fmt(s.bundles_loaded || 0)],
    ['Sold', fmt(s.bundles_sold || 0)],
    ['Returned', fmt(s.bundles_returned || 0)],
    ['Revenue', fmtMoney(s.distribution_revenue || 0)],
    ['Outstanding', fmtMoney(s.outstanding || 0)],
  ]);
  document.getElementById('expenseSummary').innerHTML = operationSummaryHtml([
    ['Total', fmtMoney(s.expenses || 0)],
    ['Fuel', fmtMoney(s.fuel_expenses || 0)],
    ['Water', fmtMoney(s.water_expenses || 0)],
    ['Repairs', fmtMoney(s.repair_expenses || 0)],
    ['Other', fmtMoney(s.other_expenses || 0)],
  ]);
  document.getElementById('attendanceSummary').innerHTML = operationSummaryHtml([
    ['Working', fmt(s.employees_working || 0)],
    ['Clocked out', fmt(s.employees_clocked_out || 0)],
  ]);
  document.getElementById('dailyOperationsSummary').innerHTML = operationSummaryHtml([
    ['Distribution trips', fmt(s.trips || 0)],
    ['Bundles returned', fmt(s.bundles_returned || 0)],
    ['Distribution revenue', fmtMoney(s.distribution_revenue || 0)],
    ['Operational expenses', fmtMoney(s.expenses || 0)],
    ['Employees working', fmt(s.employees_working || 0)],
    ['Clocked out', fmt(s.employees_clocked_out || 0)],
  ]);

  document.getElementById('tripList').innerHTML = (DAILY_OPERATIONS.trips || []).map(trip => {
    const discrepancy = Number(trip.bundles_loaded) !== Number(trip.bundles_sold) + Number(trip.bundles_returned);
    const deleteButton = CURRENT_ROLE === 'admin'
      ? `<button class="row-del danger" onclick="deleteDistributionTrip(${trip.id})">Delete</button>`
      : '';
    return `<div class="operation-item">
      <div class="operation-item-top"><strong>Trip ${escapeHtml(trip.trip_number)} — ${escapeHtml(trip.vehicle_registration)}</strong>${deleteButton}</div>
      <small>${escapeHtml(trip.driver_name)} → ${escapeHtml(trip.destination)} · Loaded ${fmt(trip.bundles_loaded)} · Sold ${fmt(trip.bundles_sold)} · Returned ${fmt(trip.bundles_returned)}</small>
      <small>Revenue ${fmtMoney(trip.revenue)} · Collected ${fmtMoney(trip.amount_collected)} · Outstanding ${fmtMoney(trip.outstanding_balance)}${discrepancy ? ' · ⚠ Bundle discrepancy' : ''}</small>
    </div>`;
  }).join('') || '<div class="empty-state">No distribution trips for this date.</div>';

  document.getElementById('expenseList').innerHTML = (DAILY_OPERATIONS.expenses || []).map(expense => {
    const deleteButton = CURRENT_ROLE === 'admin'
      ? `<button class="row-del danger" onclick="deleteDailyExpense(${expense.id})">Delete</button>`
      : '';
    return `<div class="operation-item">
      <div class="operation-item-top"><strong>${escapeHtml(expense.category)} — ${fmtMoney(expense.amount)}</strong>${deleteButton}</div>
      <small>${escapeHtml(expense.description || 'No description')} · Responsible: ${escapeHtml(expense.responsible_person || '—')}${expense.notes ? ` · ${escapeHtml(expense.notes)}` : ''}</small>
    </div>`;
  }).join('') || '<div class="empty-state">No expenses for this date.</div>';

  renderAttendanceTimeline();
}

function renderAttendanceTimeline() {
  const sessions = DAILY_OPERATIONS.sessions || [];
  const events = DAILY_OPERATIONS.events || [];
  const employeeMap = new Map();
  sessions.forEach(session => {
    const key = `${session.employee_name}|${session.position}`.toLowerCase();
    if (!employeeMap.has(key)) employeeMap.set(key, { name: session.employee_name, position: session.position, sessions: [] });
    employeeMap.get(key).sessions.push(session);
  });
  if (!employeeMap.size) {
    document.getElementById('attendanceList').innerHTML = '<div class="empty-state">No attendance records for this date.</div>';
    return;
  }
  document.getElementById('attendanceList').innerHTML = [...employeeMap.values()].map(employee => {
    const employeeEvents = events.filter(event => event.employee_name.toLowerCase() === employee.name.toLowerCase());
    const open = employee.sessions.some(session => !session.clock_out_at);
    let totalMinutes = employee.sessions.reduce((sum, session) => {
      if (session.working_minutes != null) return sum + Number(session.working_minutes);
      if (!session.clock_out_at) {
        const elapsed = Math.max(0, Date.now() - new Date(session.clock_in_at).getTime());
        return sum + Math.floor(elapsed / 60000);
      }
      return sum;
    }, 0);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const timeline = employeeEvents.map(event => {
      const type = event.event_type === 'clock_in' ? 'Clocked In' : 'Clocked Out';
      const time = new Date(event.event_at).toLocaleString();
      return `<div class="attendance-event"><strong>${type}</strong><br>${escapeHtml(time)}</div>`;
    }).join('');
    return `<div class="attendance-employee">
      <div class="operation-item-top"><strong>${escapeHtml(employee.name)} · ${escapeHtml(employee.position)}</strong><span class="attendance-status ${open ? 'active' : ''}">${open ? 'Currently Working' : 'Clocked Out'}</span></div>
      <small>Total Working Time: ${hours} hours ${minutes} minutes</small>
      <div class="attendance-timeline">${timeline}</div>
    </div>`;
  }).join('');
}

async function addDistributionTrip() {
  const workDate = selectedOperationsDate();
  const sold = Number(document.getElementById('trip_sold').value) || 0;
  const returned = Number(document.getElementById('trip_returned').value) || 0;
  const loaded = sold + returned;
  const body = {
    work_date: workDate,
    vehicle_registration: document.getElementById('trip_vehicle').value,
    driver_name: document.getElementById('trip_driver').value,
    destination: document.getElementById('trip_destination').value,
    departure_time: document.getElementById('trip_departure').value || null,
    return_time: document.getElementById('trip_return').value || null,
    bundles_loaded: loaded,
    bundles_sold: sold,
    bundles_returned: returned,
    selling_price: Number(document.getElementById('trip_price').value) || 0,
    amount_collected: Number(document.getElementById('trip_collected').value) || 0,
    notes: document.getElementById('trip_notes').value,
  };
  if (!body.vehicle_registration || !body.driver_name || !body.destination) {
    alert('Vehicle, driver, and destination are required.');
    return;
  }
  const response = await fetchJson('/api/operations/trips', { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) { alert(response.error || 'Could not save trip'); return; }
  await loadDailyOperations();
  ['trip_vehicle', 'trip_driver', 'trip_destination', 'trip_notes'].forEach(id => document.getElementById(id).value = '');
  ['trip_departure', 'trip_return'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('trip_sold').value = '0';
  document.getElementById('trip_returned').value = '0';
  document.getElementById('trip_collected').value = '0';
  updateTripCalculations();
}

async function deleteDistributionTrip(id) {
  if (!confirm('Delete this distribution trip?')) return;
  const response = await fetchJson(`/api/operations/trips/${id}`, { method: 'DELETE' });
  if (response.ok) await loadDailyOperations();
  else alert(response.error || 'Could not delete trip');
}

async function addDailyExpense() {
  const body = {
    work_date: selectedOperationsDate(),
    category: document.getElementById('expense_category').value,
    amount: Number(document.getElementById('expense_amount').value) || 0,
    description: document.getElementById('expense_description').value,
    responsible_person: document.getElementById('expense_person').value,
    notes: document.getElementById('expense_notes').value,
  };
  const response = await fetchJson('/api/operations/expenses', { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) { alert(response.error || 'Could not save expense'); return; }
  await loadDailyOperations();
  ['expense_amount', 'expense_description', 'expense_person', 'expense_notes'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('expense_amount').value = '0';
}

async function deleteDailyExpense(id) {
  if (!confirm('Delete this expense?')) return;
  const response = await fetchJson(`/api/operations/expenses/${id}`, { method: 'DELETE' });
  if (response.ok) await loadDailyOperations();
  else alert(response.error || 'Could not delete expense');
}

async function clockAttendance(direction) {
  const employeeName = document.getElementById('attendance_employee').value.trim();
  if (!employeeName) { alert('Enter an employee name'); return; }
  const body = {
    work_date: selectedOperationsDate(),
    employee_name: employeeName,
    position: document.getElementById('attendance_position').value,
  };
  const response = await fetchJson(`/api/operations/attendance/clock-${direction}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!response.ok) { alert(response.error || 'Could not update attendance'); return; }
  await loadDailyOperations();
}

// ---------------- users ----------------

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function renderUsers() {
  const host = document.getElementById('userList');
  if (!host) return;
  if (!USERS.length) {
    host.innerHTML = '<div class="empty-state">No users yet.</div>';
    return;
  }
  host.innerHTML = USERS.map(user => {
    const safeUsername = escapeHtml(user.username);
    const safeRole = escapeHtml(user.role);
    const isSelf = user.id === CURRENT_USER_ID;
    return `
    <div class="panel" style="padding:16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <div>
          <div class="mono" style="font-weight:700; font-size:1rem; color:var(--text);">${safeUsername}</div>
          <div style="font-size:0.75rem; color:var(--muted); text-transform:uppercase; margin-top:2px;">Role: <span class="mono" style="color:var(--cyan);">${safeRole}</span></div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="row-del" data-action="edit-user" data-id="${user.id}" data-username="${safeUsername}" data-role="${safeRole}">Edit</button>
          <button class="row-del" data-action="reset-user" data-id="${user.id}" data-username="${safeUsername}">Reset pass</button>
          ${isSelf ? '' : `<button class="row-del danger" data-action="delete-user" data-id="${user.id}" data-username="${safeUsername}">Delete</button>`}
        </div>
      </div>
    </div>
  `;
  }).join('');
}

async function createUser() {
  const username = document.getElementById('newUserName').value.trim();
  const password = document.getElementById('newUserPassword').value;
  const role = document.getElementById('newUserRole').value;
  if (!username || !password) { alert('Please fill in both username and password'); return; }
  if (password.length < 8) { alert('Password must be at least 8 characters'); return; }
  const response = await fetchJson('/api/users', {
    method: 'POST',
    body: JSON.stringify({ username, password, role }),
  });
  if (!response.ok) { alert(response.error || 'Could not create user'); return; }
  document.getElementById('newUserName').value = '';
  document.getElementById('newUserPassword').value = '';
  await loadUsers();
  renderUsers();
}

async function editUser(id, currentUsername, currentRole) {
  const newName = prompt('Edit username', currentUsername);
  if (newName === null) return;
  const trimmed = newName.trim();
  if (!trimmed) { alert('Username cannot be empty'); return; }
  const newRole = prompt('Edit role (employee/admin)', currentRole);
  if (newRole === null) return;
  if (!['employee', 'admin'].includes(newRole)) { alert('Role must be employee or admin'); return; }

  const newPassword = prompt('Set a new password (leave blank to keep current). At least 8 characters.', '');
  if (newPassword === null) return;
  if (newPassword && newPassword.length < 8) { alert('Password must be at least 8 characters'); return; }

  const body = { username: trimmed, role: newRole };
  if (newPassword) body.password = newPassword;

  const res = await fetchJson(`/api/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  if (!res.ok) { alert(res.error || 'Could not update user'); return; }
  await loadUsers();
  renderUsers();
}

async function triggerPasswordReset(id, username) {
  const res = await fetchJson('/api/auth/forgot', {
    method: 'POST',
    body: JSON.stringify({ user_id: id }),
  });
  if (!res.ok) { alert(res.error || 'Could not issue reset code'); return; }
  showResetCodeModal(res.data);
}

function showResetCodeModal(data) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };

  const safeUsername = escapeHtml(data.user.username);
  const safeCode = escapeHtml(data.code);
  const safeExpires = escapeHtml(new Date(data.expires_at).toLocaleString());

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <h2>Reset code for ${safeUsername}</h2>
      <p style="font-size:0.85rem; color:var(--muted); margin-bottom:12px;">
        Share this code with the user. It expires in 15 minutes and can be used only once.
      </p>
      <div class="code-display" onclick="navigator.clipboard && navigator.clipboard.writeText('${safeCode}')" title="Click to copy">${safeCode}</div>
      <div class="expires">Expires: ${safeExpires}</div>
      <div class="actions">
        <button class="login-btn" onclick="navigator.clipboard && navigator.clipboard.writeText('${safeCode}'); this.textContent='Copied'">Copy code</button>
        <button class="row-del" onclick="this.closest('.modal-backdrop').remove()">Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
}

async function deleteUser(id) {
  if (!confirm('Delete this user?')) return;
  const response = await fetchJson(`/api/users/${id}`, { method: 'DELETE' });
  if (!response.ok) { alert(response.error || 'Could not delete user'); return; }
  await loadUsers();
  renderUsers();
}

async function loadUsers() {
  const response = await fetchJson('/api/users');
  USERS = response.ok ? (response.data || []) : [];
}

// ---------------- delegated handlers ----------------

document.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.getAttribute('data-action');
  const id = btn.getAttribute('data-id');
  const username = btn.getAttribute('data-username');
  const role = btn.getAttribute('data-role');
  if (action === 'edit-user') editUser(id, username, role);
  else if (action === 'reset-user') triggerPasswordReset(id, username);
  else if (action === 'delete-user') deleteUser(id);
});

// ---------------- bootstrap ----------------

function renderAll() {
  document.getElementById('todayPill').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('f_date').value = todayISO();
  document.getElementById('userLabel').textContent = CURRENT_USER;
  document.getElementById('roleBadge').textContent = CURRENT_ROLE === 'admin' ? 'ADMIN' : 'EMPLOYEE';
  document.getElementById('roleBadge').className = CURRENT_ROLE === 'admin' ? 'badge admin' : 'badge employee';
  
  const adminTab = document.getElementById('tab-admin');
  if (adminTab) adminTab.style.display = CURRENT_ROLE === 'admin' ? 'inline-flex' : 'none';
  const adminAnalytics = document.getElementById('adminAnalytics');
  if (adminAnalytics) adminAnalytics.style.display = CURRENT_ROLE === 'admin' ? 'block' : 'none';
  if (CURRENT_ROLE === 'admin') {
    const dates = analyticsDateDefaults();
    const from = document.getElementById('analyticsFrom');
    const to = document.getElementById('analyticsTo');
    if (from && !from.value) from.value = dates.from;
    if (to && !to.value) to.value = dates.to;
  }

  const unitPriceInput = document.getElementById('unitPriceInput');
  if (unitPriceInput) unitPriceInput.value = UNIT_PRICE;

  document.querySelectorAll('[data-bind="unitPrice"]').forEach(el => { el.textContent = UNIT_PRICE; });
  renderKPIs();
  renderChart();
  renderHistory();
  if (CURRENT_ROLE === 'admin') renderUsers();
  renderReports();
}

// ---------------- browser installation ----------------

let deferredInstallPrompt = null;
const isWebOrigin = !IS_TAURI_APP && (
  location.protocol === 'https:' ||
  (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname))
);
const isStandaloneApp = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function installHint() {
  return 'In Chrome or Edge, open the browser menu and choose Apps → Install this site as an app.';
}

function setInstallVisible(visible) {
  ['loginInstallButton', 'appInstallButton'].forEach(id => {
    const button = document.getElementById(id);
    if (button) button.hidden = !visible;
  });
  const hint = document.getElementById('loginInstallHint');
  if (hint && visible && !deferredInstallPrompt) hint.textContent = installHint();
  const appHint = document.getElementById('appInstallHint');
  if (!visible && appHint) {
    appHint.textContent = '';
    appHint.hidden = true;
  }
}

async function installKaizemaApp() {
  if (!deferredInstallPrompt) {
    ['loginInstallHint', 'appInstallHint'].forEach(id => {
      const hint = document.getElementById(id);
      if (hint) {
        hint.textContent = installHint();
        if (id === 'appInstallHint') hint.hidden = false;
      }
    });
    return;
  }
  deferredInstallPrompt.prompt();
  const result = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  if (result.outcome === 'accepted') setInstallVisible(false);
  else setInstallVisible(true);
}

if (isWebOrigin && !isStandaloneApp) {
  setInstallVisible(true);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    setInstallVisible(true);
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    setInstallVisible(false);
  });
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/service-worker.js').catch(error => {
        console.error('Could not register the app service worker:', error);
      });
    });
  }
} else {
  setInstallVisible(false);
}

async function initDashboard() {
  await loadRecords();
  if (CURRENT_ROLE === 'admin') await loadUsers();
  renderAll();
  await loadDailyOperations();
  const dateInput = document.getElementById('f_date');
  if (dateInput && !dateInput.dataset.operationsBound) {
    dateInput.dataset.operationsBound = 'true';
    dateInput.addEventListener('change', async () => {
      await loadDailyOperations();
      loadSelectedRecordIntoForm();
    });
  }
  switchTab('dashboard');
  window.addEventListener('resize', renderChart);
}

(function seedDroplets(){
  const sizes = [60, 90, 40, 120, 70];
  for (let i = 0; i < 5; i++) {
    const d = document.createElement('div');
    d.className = 'droplet';
    const s = sizes[i];
    d.style.width = s + 'px';
    d.style.height = s + 'px';
    d.style.top = (Math.random() * 90) + '%';
    d.style.left = (Math.random() * 95) + '%';
    document.body.appendChild(d);
  }
})();

// Page load — try to rehydrate from localStorage, otherwise show login.
tryRehydrate();