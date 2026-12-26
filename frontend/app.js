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
let REPORT_PREVIEW_DATA = null;
let REPORT_PREVIEW_CATEGORIES = [];
let RECORD_EDIT_DATE = null;
let ATTENDANCE_LOGBOOK = [];
let ATTENDANCE_LOGBOOK_EDIT_ID = null;
let CAN_IMPORT_HISTORICAL = false;
let IMPORT_WORKBOOK = null;
let IMPORT_DATA_TYPE = 'daily_records';
let IMPORT_PREVIEW_ROWS = null;
let IMPORT_NOTES_MAPPED = false;
let IMPORT_PREVIEW_STALE = false;
let IMPORT_REQUEST_CONTROLLER = null;
let IMPORT_SAVING = false;
let IMPORT_SAVE_COMPLETED = false;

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
  CAN_IMPORT_HISTORICAL = false;
  IMPORT_WORKBOOK = null;
  IMPORT_PREVIEW_ROWS = null;
  IMPORT_NOTES_MAPPED = false;
  IMPORT_PREVIEW_STALE = false;
  UNIT_PRICE = 10;
  CURRENT_TAB = 'dashboard';
  ACTIVE_FILTER = 'all';
}

async function fetchJson(url, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  const timeoutMs = options.timeoutMs || 10000;
  const callerSignal = options.signal;
  const fetchOptions = Object.assign({}, options);
  delete fetchOptions.timeoutMs;
  delete fetchOptions.signal;
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', abortFromCaller, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(API_BASE + url, Object.assign({}, fetchOptions, { headers, signal: controller.signal }));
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
    if (callerSignal) callerSignal.removeEventListener('abort', abortFromCaller);
    if (callerSignal && callerSignal.aborted) return { ok: false, cancelled: true, error: 'Request cancelled.' };
    return { ok: false, error: error.name === 'AbortError' ? 'Request timed out — server may not be running.' : (error.message || String(error)) };
  } finally {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener('abort', abortFromCaller);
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

function showLogin() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('app').style.display = 'none';
  document.getElementById('loginForm').style.display = 'block';
  setMessage('');
}

function showApp() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('app').style.display = 'block';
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
  if (tabName === 'imports' && !CAN_IMPORT_HISTORICAL) return;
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
  } else if (tabName === 'imports') {
    document.getElementById('viewImports').style.display = 'block';
    document.getElementById('tab-imports').classList.add('active');
    if (CURRENT_ROLE === 'admin') loadImportHistory();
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
  RECORD_EDIT_DATE = record ? date : null;
  document.getElementById('recordSaveButton').textContent = record ? 'Update saved record' : 'Save record';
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
  const wrap = document.getElementById('recordsTableWrap');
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

  const rows = filtered.map((r, idx) => {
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
    const actions = `<td><button class="tool-btn" onclick="editRecord('${r.date}')">Edit</button>${CURRENT_ROLE === 'admin' ? ` <button class="row-del" onclick="deleteRecord('${r.date}')">Delete</button>` : ''}</td>`;
    return `<tr><td class="mono-cell">${r.date}</td><td class="mono-cell">${fmt(r.produced)}</td><td class="mono-cell">${fmt(r.sold)}</td><td class="mono-cell">${fmt(r.issues)}</td><td class="mono-cell">${sellThrough}%</td><td class="mono-cell">${fmtMoney(revenue)}</td><td>${deltaCell}</td><td style="font-size:0.78rem; color:var(--muted); max-width:180px; overflow:hidden; text-overflow:ellipsis;">${notesStr}</td>${actions}</tr>`;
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

function reportDateString(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function applyReportPreset() {
  invalidateReportPreview();
  const preset = document.getElementById('reportPeriodPreset').value;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from = new Date(today);
  let to = new Date(today);
  if (preset === 'this_week' || preset === 'last_week') {
    const mondayOffset = (today.getDay() + 6) % 7;
    from.setDate(today.getDate() - mondayOffset - (preset === 'last_week' ? 7 : 0));
    to = new Date(from);
    to.setDate(from.getDate() + 6);
  } else if (preset === 'this_month') {
    from = new Date(today.getFullYear(), today.getMonth(), 1);
    to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  } else if (preset === 'last_month') {
    from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    to = new Date(today.getFullYear(), today.getMonth(), 0);
  } else if (preset === 'this_year') {
    from = new Date(today.getFullYear(), 0, 1);
    to = new Date(today.getFullYear(), 11, 31);
  } else if (preset === 'custom') {
    document.getElementById('reportToField').style.display = '';
    return;
  }
  document.getElementById('reportFrom').value = reportDateString(from);
  document.getElementById('reportTo').value = reportDateString(preset === 'single_day' ? from : to);
  document.getElementById('reportToField').style.display = preset === 'single_day' ? 'none' : '';
}

function getSelectedReportCategories() {
  if (document.getElementById('reportComplete').checked) {
    return [...document.querySelectorAll('input[name="reportCategory"]')].map(input => input.value);
  }
  return [...document.querySelectorAll('input[name="reportCategory"]:checked')].map(input => input.value);
}

function toggleCompleteReport() {
  invalidateReportPreview();
  const complete = document.getElementById('reportComplete').checked;
  document.querySelectorAll('input[name="reportCategory"]').forEach(input => {
    input.checked = complete;
    input.disabled = complete;
  });
}

function invalidateReportPreview() {
  REPORT_PREVIEW_DATA = null;
  const preview = document.getElementById('reportPreview');
  if (preview) preview.style.display = 'none';
  document.querySelectorAll('.report-actions button').forEach((button, index) => {
    if (index > 0) button.disabled = true;
  });
}

function reportRows(data, category) {
  const expenseRows = data.expenses || [];
  const expenseColumns = ['Date', 'Category', 'Description', 'Amount (NLE)', 'Responsible person'];
  const asExpense = rows => rows.map(row => [row.work_date, row.category, row.description || '', fmtMoney(Number(row.amount || 0)), row.responsible_person || '']);
  const tripColumns = ['Date', 'Vehicle', 'Driver', 'Trip', 'Destination', 'Loaded', 'Sold', 'Returned', 'Revenue (NLE)'];
  const trips = (data.trips || []).map(row => [
    row.work_date, row.vehicle_registration || '', row.driver_name || '', row.trip_number ?? '',
    row.destination || '', fmt(row.bundles_loaded), fmt(row.bundles_sold), fmt(row.bundles_returned), fmtMoney(Number(row.revenue || 0)),
  ]);
  const productionColumns = ['Date', 'Bundles produced', 'Bundles sold', 'Issues', 'Revenue (NLE)', 'Notes'];
  const production = (data.records || []).map(row => [
    row.date, fmt(row.produced), fmt(row.sold), fmt(row.issues), fmtMoney(Number(row.revenue || 0)), row.notes || '',
  ]);
  const attendanceColumns = ['Date', 'Employee', 'Position', 'Clock in', 'Clock out', 'Working hours'];
  const attendance = (data.sessions || []).map(row => [
    row.work_date, row.employee_name || '', row.position || '', reportTime(row.clock_in_at),
    row.clock_out_at ? reportTime(row.clock_out_at) : 'Still working', Number(row.working_hours || 0).toFixed(2),
  ]);
  const importedLedgers = {
    stock_entries: {
      title: 'Historical Stock Movements',
      source: data.stock_entries || [],
      labels: OPERATIONAL_IMPORT_FIELD_LABELS.stock,
    },
    production_entries: {
      title: 'Historical Production Worksheet',
      source: data.production_entries || [],
      labels: OPERATIONAL_IMPORT_FIELD_LABELS.production,
    },
    sales_entries: {
      title: 'Historical Sales Worksheet',
      source: data.sales_entries || [],
      labels: OPERATIONAL_IMPORT_FIELD_LABELS.sales,
    },
    trip_system_entries: {
      title: 'Historical Trip System Worksheet',
      source: data.trip_system_entries || [],
      labels: OPERATIONAL_IMPORT_FIELD_LABELS.trip_system,
    },
  };
  if (importedLedgers[category]) {
    const ledger = importedLedgers[category];
    const fields = Object.keys(ledger.labels).filter(field => field !== 'date');
    return {
      title: ledger.title,
      columns: ['Date', ...fields.map(field => ledger.labels[field])],
      rows: ledger.source.map(row => [
        row.work_date,
        ...fields.map(field => row.entry_data && row.entry_data[field] != null ? row.entry_data[field] : ''),
      ]),
    };
  }
  if (category === 'production') return { title: 'Production Records', columns: productionColumns, rows: production };
  if (category === 'distribution') return { title: 'Distribution Trips', columns: tripColumns, rows: trips };
  if (category === 'bundles') return { title: 'Bundles Sold and Returned', columns: ['Date', 'Vehicle', 'Driver', 'Trip', 'Bundles loaded', 'Bundles sold', 'Bundles returned'], rows: trips.map(row => [row[0], row[1], row[2], row[3], row[5], row[6], row[7]]) };
  if (category === 'sales') return {
    title: 'Sales Revenue',
    columns: ['Date', 'Source', 'Bundles sold', 'Revenue (NLE)'],
    rows: [
      ...(data.records || []).map(row => [row.date, 'Production records', fmt(row.sold), fmtMoney(Number(row.revenue || 0))]),
      ...(data.trips || []).map(row => [row.work_date, `Distribution - ${row.driver_name || ''}`, fmt(row.bundles_sold), fmtMoney(Number(row.revenue || 0))]),
    ],
  };
  if (category === 'daily_expenses') return { title: 'Daily Expenses', columns: expenseColumns, rows: asExpense(expenseRows) };
  if (category === 'fuel_expenses') return { title: 'Fuel Expenses', columns: expenseColumns, rows: asExpense(expenseRows.filter(row => row.category === 'Fuel')) };
  if (category === 'water_expenses') return { title: 'Water Supply Expenses', columns: expenseColumns, rows: asExpense(expenseRows.filter(row => row.category === 'Water supply')) };
  if (category === 'repairs') return { title: 'Vehicle Damage and Repairs', columns: expenseColumns, rows: asExpense(expenseRows.filter(row => row.category === 'Vehicle damage and repairs')) };
  if (category === 'attendance') return { title: 'Employee Attendance', columns: attendanceColumns, rows: attendance };
  const byEmployee = new Map();
  (data.sessions || []).forEach(session => {
    const name = String(session.employee_name || 'Unknown employee');
    const key = name.toLocaleLowerCase();
    if (!byEmployee.has(key)) byEmployee.set(key, { name, position: session.position || '', sessions: 0, hours: 0 });
    const employee = byEmployee.get(key);
    employee.sessions += 1;
    employee.hours += Number(session.working_hours || 0);
  });
  return {
    title: 'Employee Working Hours',
    columns: ['Employee', 'Position', 'Attendance sessions', 'Total working hours'],
    rows: [...byEmployee.values()].map(row => [row.name, row.position, row.sessions, row.hours.toFixed(2)]),
  };
}

function reportTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function reportSummaryMetrics(report, categories) {
  const selected = new Set(categories);
  const includes = (...values) => values.some(value => selected.has(value));
  const metrics = [];
  const add = (label, value, format = 'number') => metrics.push([label, value, format]);
  if (includes('production', 'sales')) {
    if (includes('production')) {
      add('Production entries', report.totals.production_entries);
      add('Bundles produced', report.totals.bundles_produced);
    }
    add('Production bundles sold', report.totals.production_bundles_sold);
    add('Production sales revenue', report.totals.sales_revenue, 'money');
  }
  if (includes('distribution', 'bundles', 'sales')) {
    if (includes('distribution')) add('Distribution trips', report.totals.distribution_trips);
    if (includes('distribution', 'bundles')) {
      add('Bundles loaded', report.totals.bundles_loaded);
      add('Distribution bundles sold', report.totals.distribution_bundles_sold);
      add('Bundles returned', report.totals.bundles_returned);
    }
    add('Distribution revenue', report.totals.distribution_revenue, 'money');
  }
  if (includes('daily_expenses')) add('Daily expenses', report.totals.expenses, 'money');
  if (selected.has('stock_entries')) {
    add('Historical stock entries', report.totals.stock_entries);
    add('Stock quantity in', report.totals.stock_quantity_in);
    add('Stock quantity used', report.totals.stock_quantity_used);
    add('Stock total cost', report.totals.stock_total_cost, 'money');
  }
  if (selected.has('production_entries')) {
    add('Historical production entries', report.totals.production_sheet_entries);
    add('Historical quantity produced', report.totals.production_sheet_quantity);
    add('Historical supply to sales', report.totals.production_sheet_supply);
  }
  if (selected.has('sales_entries')) {
    add('Historical sales entries', report.totals.sales_sheet_entries);
    add('Historical sales amount', report.totals.sales_sheet_amount, 'money');
  }
  if (selected.has('trip_system_entries')) {
    add('Historical Trip System entries', report.totals.trip_system_entries);
    add('Historical Trip System bundles', report.totals.trip_system_bundles);
    add('Historical Trip System revenue', report.totals.trip_system_revenue, 'money');
  }
  if (includes('fuel_expenses')) add('Fuel expenses', report.totals.fuel_expenses, 'money');
  if (includes('water_expenses')) add('Water supply expenses', report.totals.water_expenses, 'money');
  if (includes('repairs')) add('Vehicle repairs', report.totals.repair_expenses, 'money');
  if (includes('attendance', 'working_hours')) {
    add('Attendance sessions', report.totals.attendance_sessions);
    add('Total working hours', Number(report.totals.working_hours || 0), 'hours');
  }
  return metrics;
}

function renderReportPreview() {
  const report = REPORT_PREVIEW_DATA;
  if (!report) return;
  const summary = reportSummaryMetrics(report, REPORT_PREVIEW_CATEGORIES);
  const sections = REPORT_PREVIEW_CATEGORIES.filter(category => category !== 'complete').map(category => reportRows(report, category));
  const host = document.getElementById('reportPreview');
  host.innerHTML = `
    <h2>Kaizema Pure Water — Management Report</h2>
    <div class="report-meta">Reporting period: ${escapeHtml(report.from)} to ${escapeHtml(report.to)}<br>
      Date generated: ${escapeHtml(new Date(report.generated_at).toLocaleString())}</div>
    <h3>Operational and financial summary</h3>
    <div class="report-summary">${summary.map(([label, value, format]) => {
      const formatted = format === 'money' ? fmtMoney(value) : format === 'hours' ? Number(value).toFixed(2) : fmt(value);
      return `<div class="report-summary-card"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(formatted)}</span></div>`;
    }).join('')}</div>
    ${sections.map(section => `
      <h3>${escapeHtml(section.title)}</h3>
      <div class="report-table-wrap"><table><thead><tr>${section.columns.map(column => `<th>${escapeHtml(column)}</th>`).join('')}</tr></thead>
      <tbody>${section.rows.length
        ? section.rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value == null ? '' : value)}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${section.columns.length}">No records in this reporting period.</td></tr>`}</tbody></table></div>
    `).join('')}
  `;
  host.style.display = 'block';
}

async function generateReportPreview() {
  invalidateReportPreview();
  const errorHost = document.getElementById('reportError');
  errorHost.textContent = '';
  const preset = document.getElementById('reportPeriodPreset').value;
  const from = document.getElementById('reportFrom').value;
  const to = preset === 'single_day' ? from : document.getElementById('reportTo').value;
  const categories = getSelectedReportCategories();
  if (!from || !to || from > to) {
    errorHost.textContent = 'Select a valid reporting period with a start date on or before the end date.';
    return;
  }
  if (!categories.length) {
    errorHost.textContent = 'Select at least one report category or choose the complete operational report.';
    return;
  }
  const query = new URLSearchParams({ from, to });
  const response = await fetchJson(`/api/admin/reports?${query}`);
  if (!response.ok) {
    errorHost.textContent = response.error || 'Could not load report records.';
    return;
  }
  REPORT_PREVIEW_DATA = response.data;
  REPORT_PREVIEW_CATEGORIES = categories;
  renderReportPreview();
  document.querySelectorAll('.report-actions button').forEach(button => { button.disabled = false; });
}

function csvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadReportFile(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportReportCSV() {
  if (!REPORT_PREVIEW_DATA) return;
  const report = REPORT_PREVIEW_DATA;
  const rows = [
    ['Company', 'Kaizema Pure Water'],
    ['Reporting period', `${report.from} to ${report.to}`],
    ['Date generated', new Date(report.generated_at).toLocaleString()],
    [],
    ['Financial and operational summary'],
    ['Metric', 'Total'],
    ...reportSummaryMetrics(report, REPORT_PREVIEW_CATEGORIES).map(([label, value]) => [label, value]),
  ];
  REPORT_PREVIEW_CATEGORIES.filter(category => category !== 'complete').forEach(category => {
    const section = reportRows(report, category);
    rows.push([], [section.title], section.columns);
    section.rows.forEach(row => rows.push(row));
  });
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  downloadReportFile(`\uFEFF${csv}`, 'text/csv;charset=utf-8', `kaizema_report_${report.from}_${report.to}.csv`);
}

function excelCellColumn(index) {
  let column = '';
  while (index > 0) {
    const remainder = (index - 1) % 26;
    column = String.fromCharCode(65 + remainder) + column;
    index = Math.floor((index - 1) / 26);
  }
  return column;
}

function excelWorksheetXml(rows) {
  const xmlRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      if (value == null || value === '') return '';
      const ref = `${excelCellColumn(columnIndex + 1)}${rowIndex + 1}`;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`;
}

function xmlEscape(value) {
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]);
}

function reportExcelSheets(report, categories) {
  const sheets = [{
    name: 'Summary',
    rows: [
      ['Company', 'Kaizema Pure Water'],
      ['Reporting period', `${report.from} to ${report.to}`],
      ['Date generated', report.generated_at],
      [],
      ['Metric', 'Total'],
      ...reportSummaryMetrics(report, categories).map(([label, value]) => [label, value]),
    ],
  }];
  const expenses = report.expenses || [];
  const trips = report.trips || [];
  const records = report.records || [];
  const sessionRows = report.sessions || [];
  const add = (name, headers, rows) => sheets.push({ name, rows: [headers, ...rows] });
  categories.filter(category => category !== 'complete').forEach(category => {
    if (['stock_entries', 'production_entries', 'sales_entries', 'trip_system_entries'].includes(category)) {
      const section = reportRows(report, category);
      add(section.title.slice(0, 31), section.columns, section.rows);
    } else if (category === 'production') {
      add('Production', ['Date', 'Produced', 'Sold', 'Issues', 'Revenue (NLE)', 'Notes'], records.map(row => [
        row.date, Number(row.produced || 0), Number(row.sold || 0), Number(row.issues || 0), Number(row.revenue || 0), row.notes || '',
      ]));
    } else if (category === 'distribution') {
      add('Distribution', ['Date', 'Vehicle', 'Driver', 'Trip', 'Destination', 'Loaded', 'Sold', 'Returned', 'Revenue (NLE)'], trips.map(row => [
        row.work_date, row.vehicle_registration || '', row.driver_name || '', Number(row.trip_number || 0), row.destination || '',
        Number(row.bundles_loaded || 0), Number(row.bundles_sold || 0), Number(row.bundles_returned || 0), Number(row.revenue || 0),
      ]));
    } else if (category === 'bundles') {
      add('Bundles', ['Date', 'Vehicle', 'Driver', 'Trip', 'Loaded', 'Sold', 'Returned'], trips.map(row => [
        row.work_date, row.vehicle_registration || '', row.driver_name || '', Number(row.trip_number || 0),
        Number(row.bundles_loaded || 0), Number(row.bundles_sold || 0), Number(row.bundles_returned || 0),
      ]));
    } else if (category === 'sales') {
      add('Sales', ['Date', 'Source', 'Bundles sold', 'Revenue (NLE)'], [
        ...records.map(row => [row.date, 'Production records', Number(row.sold || 0), Number(row.revenue || 0)]),
        ...trips.map(row => [row.work_date, `Distribution - ${row.driver_name || ''}`, Number(row.bundles_sold || 0), Number(row.revenue || 0)]),
      ]);
    } else if (['daily_expenses', 'fuel_expenses', 'water_expenses', 'repairs'].includes(category)) {
      const match = {
        fuel_expenses: 'Fuel',
        water_expenses: 'Water supply',
        repairs: 'Vehicle damage and repairs',
      }[category];
      const categoryRows = match ? expenses.filter(row => row.category === match) : expenses;
      const name = { daily_expenses: 'Daily Expenses', fuel_expenses: 'Fuel Expenses', water_expenses: 'Water Expenses', repairs: 'Vehicle Repairs' }[category];
      add(name, ['Date', 'Category', 'Description', 'Amount (NLE)', 'Responsible person', 'Notes'], categoryRows.map(row => [
        row.work_date, row.category, row.description || '', Number(row.amount || 0), row.responsible_person || '', row.notes || '',
      ]));
    } else if (category === 'attendance') {
      add('Attendance', ['Date', 'Employee', 'Position', 'Clock in', 'Clock out', 'Working hours'], sessionRows.map(row => [
        row.work_date, row.employee_name || '', row.position || '', row.clock_in_at || '', row.clock_out_at || 'Still working', Number(row.working_hours || 0),
      ]));
    } else if (category === 'working_hours') {
      const byEmployee = new Map();
      sessionRows.forEach(row => {
        const key = String(row.employee_name || 'Unknown employee').toLocaleLowerCase();
        if (!byEmployee.has(key)) byEmployee.set(key, { name: row.employee_name || 'Unknown employee', position: row.position || '', sessions: 0, hours: 0 });
        const person = byEmployee.get(key);
        person.sessions += 1;
        person.hours += Number(row.working_hours || 0);
      });
      add('Working Hours', ['Employee', 'Position', 'Attendance sessions', 'Total working hours'], [...byEmployee.values()].map(row => [
        row.name, row.position, row.sessions, Number(row.hours.toFixed(2)),
      ]));
    }
  });
  return sheets;
}

function zipU16(value) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return bytes;
}

function zipU32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value >>> 0, true);
  return bytes;
}

function joinBytes(parts) {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(size);
  let offset = 0;
  parts.forEach(part => { output.set(part, offset); offset += part.length; });
  return output;
}

function zipCrc32(bytes) {
  let crc = 0xFFFFFFFF;
  bytes.forEach(byte => {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
  });
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createStoredZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  files.forEach(file => {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.content);
    const crc = zipCrc32(data);
    const header = joinBytes([
      zipU32(0x04034B50), zipU16(20), zipU16(0x0800), zipU16(0), zipU16(0), zipU16(0),
      zipU32(crc), zipU32(data.length), zipU32(data.length), zipU16(name.length), zipU16(0), name,
    ]);
    localParts.push(header, data);
    centralParts.push(joinBytes([
      zipU32(0x02014B50), zipU16(20), zipU16(20), zipU16(0x0800), zipU16(0), zipU16(0), zipU16(0),
      zipU32(crc), zipU32(data.length), zipU32(data.length), zipU16(name.length), zipU16(0), zipU16(0),
      zipU16(0), zipU16(0), zipU32(0), zipU32(localOffset), name,
    ]));
    localOffset += header.length + data.length;
  });
  const centralDirectory = joinBytes(centralParts);
  const end = joinBytes([
    zipU32(0x06054B50), zipU16(0), zipU16(0), zipU16(files.length), zipU16(files.length),
    zipU32(centralDirectory.length), zipU32(localOffset), zipU16(0),
  ]);
  return joinBytes([...localParts, centralDirectory, end]);
}

function createXlsxBlob(report, categories) {
  const sheets = reportExcelSheets(report, categories);
  const files = [
    { name: '[Content_Types].xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}</Relationships>` },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, content: excelWorksheetXml(sheet.rows) })),
  ];
  return new Blob([createStoredZip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function exportReportExcel() {
  if (!REPORT_PREVIEW_DATA) return;
  const report = REPORT_PREVIEW_DATA;
  const categories = REPORT_PREVIEW_CATEGORIES;
  const workbook = createXlsxBlob(report, categories);
  downloadReportFile(workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `kaizema_report_${report.from}_${report.to}.xlsx`);
}

function printReportPreview() {
  if (!REPORT_PREVIEW_DATA) return;
  document.body.classList.add('report-printing');
  window.print();
  window.setTimeout(() => document.body.classList.remove('report-printing'), 500);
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

  const editing = RECORD_EDIT_DATE === date;
  const response = await fetchJson(editing ? `/api/records/${date}` : '/api/records', {
    method: editing ? 'PUT' : 'POST',
    body: JSON.stringify({ date, produced, sold, issues, notes }),
  });
  if (!response.ok) {
    alert(response.error || 'Could not save');
    return;
  }
  await loadRecords();
  renderAll();
  RECORD_EDIT_DATE = null;
  document.getElementById('formNote').textContent = 'Record saved successfully.';
  document.getElementById('f_produced').value = '';
  document.getElementById('f_sold').value = '';
  document.getElementById('f_issues').value = '';
  document.getElementById('f_notes').value = '';
  updateRevenuePreview();
}

async function editRecord(date) {
  const response = await fetchJson(`/api/records/${encodeURIComponent(date)}`);
  if (!response.ok) {
    alert(response.error || 'Could not load the selected record.');
    return;
  }
  const record = response.data;
  document.getElementById('f_date').value = date;
  await loadDailyOperations();
  await loadAttendanceLogbook();
  loadSelectedRecordIntoForm();
  document.getElementById('f_produced').value = record.produced;
  document.getElementById('f_sold').value = record.sold;
  document.getElementById('f_issues').value = record.issues;
  document.getElementById('f_notes').value = record.notes || '';
  RECORD_EDIT_DATE = date;
  document.getElementById('formNote').textContent = `Editing the saved record for ${date}.`;
  updateRevenuePreview();
  document.getElementById('employeePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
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

async function loadAttendanceLogbook() {
  const date = encodeURIComponent(selectedOperationsDate());
  const response = await fetchJson(`/api/operations/attendance-logbook/${date}`);
  const note = document.getElementById('attendanceLogbookNote');
  if (!response.ok) {
    ATTENDANCE_LOGBOOK = [];
    if (note) note.textContent = response.error || 'Could not load attendance logbook.';
    renderAttendanceLogbook();
    return;
  }
  ATTENDANCE_LOGBOOK = response.data || [];
  if (note) note.textContent = 'Select the work date above. Logbook times can be entered retrospectively.';
  renderAttendanceLogbook();
}

function renderAttendanceLogbook() {
  const body = document.getElementById('attendanceLogbookBody');
  const empty = document.getElementById('attendanceLogbookEmpty');
  if (!body || !empty) return;
  if (!ATTENDANCE_LOGBOOK.length) {
    body.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  body.innerHTML = ATTENDANCE_LOGBOOK.map(entry => `<tr>
    <td>${escapeHtml(entry.employee_name)}</td>
    <td>${escapeHtml(entry.position)}</td>
    <td class="mono-cell">${escapeHtml(entry.clock_in_time.slice(0, 5))}</td>
    <td class="mono-cell">${escapeHtml(entry.clock_out_time.slice(0, 5))}</td>
    <td class="mono-cell">${escapeHtml(entry.work_date)}</td>
    <td>${escapeHtml(entry.attendance_status)}</td>
    <td><button class="tool-btn" onclick="editAttendanceLogbook('${escapeHtml(entry.id)}')">Edit</button></td>
  </tr>`).join('');
}

function editAttendanceLogbook(id) {
  const entry = ATTENDANCE_LOGBOOK.find(item => String(item.id) === String(id));
  if (!entry) {
    alert('Could not find the selected attendance entry.');
    return;
  }
  document.getElementById('f_date').value = entry.work_date;
  document.getElementById('attendance_employee').value = entry.employee_name;
  document.getElementById('attendance_position').value = entry.position;
  document.getElementById('attendance_clock_in').value = entry.clock_in_time.slice(0, 5);
  document.getElementById('attendance_clock_out').value = entry.clock_out_time.slice(0, 5);
  ATTENDANCE_LOGBOOK_EDIT_ID = entry.id;
  document.getElementById('attendanceLogbookNote').textContent = `Editing ${entry.employee_name}'s attendance for ${entry.work_date}.`;
}

async function saveAttendanceLogbook() {
  const body = {
    work_date: selectedOperationsDate(),
    employee_name: document.getElementById('attendance_employee').value.trim(),
    position: document.getElementById('attendance_position').value,
    clock_in_time: document.getElementById('attendance_clock_in').value,
    clock_out_time: document.getElementById('attendance_clock_out').value,
  };
  const editing = ATTENDANCE_LOGBOOK_EDIT_ID != null;
  const url = editing
    ? `/api/operations/attendance-logbook/${encodeURIComponent(ATTENDANCE_LOGBOOK_EDIT_ID)}`
    : '/api/operations/attendance-logbook';
  const response = await fetchJson(url, { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
  if (!response.ok) {
    document.getElementById('attendanceLogbookNote').textContent = response.error || 'Could not save attendance.';
    return;
  }
  ATTENDANCE_LOGBOOK_EDIT_ID = null;
  document.getElementById('attendanceLogbookNote').textContent = 'Attendance saved successfully.';
  await loadAttendanceLogbook();
}

// ---------------- historical workbook imports ----------------

const IMPORT_FIELD_LABELS = {
  date: 'Manufacturing date (required)',
  produced: 'Bundles produced (required)',
  sold: 'Bundles sold (required)',
  issues: 'Bundles with issues (required)',
  notes: 'Shift notes (optional)',
};
const EXPENSE_IMPORT_FIELD_LABELS = {
  date: 'Expense date (required)',
  description: 'Description (required)',
  amount: 'Amount (required)',
};
const OPERATIONAL_IMPORT_FIELD_LABELS = {
  stock: {
    date: 'Stock date (required)',
    item: 'Item (required)',
    quantity_in: 'Quantity in',
    quantity_used: 'Quantity used',
    used_date: 'Date used',
    balance: 'Balance',
    unit_cost: 'Unit cost',
    total_cost: 'Total cost',
  },
  production: {
    date: 'Production date (required)',
    description: 'Description',
    quantity: 'Quantity produced',
    total: 'Total inventory',
    supply_to_sales: 'Supply to sales',
    balance: 'Balance',
  },
  sales: {
    date: 'Sales date (required)',
    description: 'Description',
    receipt: 'Receipt',
    inventory: 'Inventory',
    total: 'Total',
    supply: 'Supply',
    unit_cost: 'Unit cost',
    stock_balance: 'Stock balance',
    total_amount: 'Total amount',
    food_toll_gate: 'Food and toll gate',
    b_sales: 'B sales / net sales',
  },
  trip_system: {
    date: 'Trip date (required)',
    trip_1: 'Trip 1',
    trip_2: 'Trip 2',
    trip_3: 'Trip 3',
    trip_4: 'Trip 4',
    trip_5: 'Trip 5',
    total_trips: 'Total trip count',
    bundles_per_day: 'Bundles per day',
    unit_cost: 'Unit cost',
    total_revenue: 'Total revenue',
    cost_per_trip: 'Cost per trip',
    trip_cost_per_day: 'Trip cost per day',
    food_toll: 'Food and toll',
    price_cost_per_bundle: 'Plastic cost per bundle',
    operator_cost_per_bundle: 'Operator cost per bundle',
    water_cost_per_bundle: 'Water cost per bundle',
    operator_cost_per_day: 'Operator cost per day',
    vehicle_fuel_per_trip: 'Vehicle fuel per trip',
    vehicle_fuel_cost_per_trip: 'Vehicle fuel cost per trip',
    vehicle_fuel_total_cost: 'Vehicle fuel total cost',
    generator_fuel_cost: 'Generator fuel cost',
    consumable_cost_per_day: 'Consumable cost per day',
    breakage_cost: 'Breakage cost',
    stipend: 'Stipend',
    total_cost: 'Total cost',
    total_profit: 'Total profit / loss',
  },
};
const IMPORT_HEADER_ALIASES = {
  date: ['manufacturing date', 'manufacture date', 'production date', 'date of production', 'record date', 'work date', 'date', 'day'],
  produced: ['bundles produced', 'produced bundles', 'quantity produced', 'qty produced', 'production quantity', 'total production', 'units produced', 'made units', 'produced', 'production', 'manufactured', 'output', 'made'],
  sold: ['bundles sold', 'sold bundles', 'quantity sold', 'qty sold', 'sales quantity', 'units sold', 'sold', 'sales'],
  issues: ['damaged bundles', 'bundles damaged', 'damaged units', 'defective', 'defects', 'damaged', 'damage', 'issues', 'wastage', 'waste', 'rejected', 'faulty', 'leaking'],
  notes: ['shift notes', 'remarks', 'comments', 'notes', 'description'],
};
const EXPENSE_IMPORT_HEADER_ALIASES = {
  date: IMPORT_HEADER_ALIASES.date,
  description: ['expense description', 'description', 'details', 'item', 'particulars', 'expense'],
  amount: ['total le', 'total amount', 'amount paid', 'amount', 'total', 'cost', 'value'],
};
const OPERATIONAL_IMPORT_HEADER_ALIASES = {
  stock: {
    date: IMPORT_HEADER_ALIASES.date,
    item: ['item', 'stock item', 'description', 'particulars'],
    quantity_in: ['qty in', 'quantity in', 'quantity received', 'received'],
    quantity_used: ['qty used', 'quantity used', 'used quantity', 'quantity issued'],
    used_date: ['date of used', 'date used', 'used date'],
    balance: ['balance', 'closing balance', 'stock balance'],
    unit_cost: ['unit cost', 'cost per unit'],
    total_cost: ['t cost', 'total cost', 'cost total'],
  },
  production: {
    date: IMPORT_HEADER_ALIASES.date,
    description: ['description', 'particulars', 'item'],
    quantity: ['qty', 'quantity', 'quantity produced', 'production quantity'],
    total: ['total', 'total inventory', 'cumulative total'],
    supply_to_sales: ['supply to sales', 'supply', 'quantity supplied', 'sales supply'],
    balance: ['balance', 'closing balance', 'stock balance'],
  },
  sales: {
    date: IMPORT_HEADER_ALIASES.date,
    description: ['description', 'particulars', 'item'],
    receipt: ['receipt', 'received', 'quantity received'],
    inventory: ['inventory', 'opening inventory'],
    total: ['total', 'total inventory'],
    supply: ['supply', 'quantity supplied', 'quantity sold'],
    unit_cost: ['unit cost', 'price per unit'],
    stock_balance: ['stock balance', 'closing stock'],
    total_amount: ['total le', 'total amount', 'sales amount', 'revenue'],
    food_toll_gate: ['food t gate', 'food toll gate', 'food and toll', 't gate'],
    b_sales: ['b sales', 'net sales', 'sales after expenses'],
  },
  trip_system: {
    date: IMPORT_HEADER_ALIASES.date,
    trip_1: ['1 trip', 'trip 1', '1st trip'],
    trip_2: ['2 trip', 'trip 2', '2nd trip'],
    trip_3: ['3 trip', 'trip 3', '3rd trip'],
    trip_4: ['4 trip', 'trip 4', '4th trip'],
    trip_5: ['5 trip', 'trip 5', '5th trip'],
    total_trips: ['t trip', 'total trips', 'trip count'],
    bundles_per_day: ['tbundles day', 't bundles day', 'bundles day', 'bundles per day'],
    unit_cost: ['unit cost', 'price per bundle'],
    total_revenue: ['t revenue', 'total revenue', 'revenue'],
    cost_per_trip: ['cost trip', 'cost per trip'],
    trip_cost_per_day: ['tc day', 'trip cost day', 'trip cost per day'],
    food_toll: ['food toll', 'food t gate', 'food and toll'],
    price_cost_per_bundle: ['pc bun', 'plastic cost bundle', 'plastic cost per bundle'],
    operator_cost_per_bundle: ['oc bun', 'operator cost bundle', 'operator cost per bundle'],
    water_cost_per_bundle: ['wc bun', 'water cost bundle', 'water cost per bundle'],
    operator_cost_per_day: ['opc day', 'operator cost day', 'operator cost per day'],
    vehicle_fuel_per_trip: ['vfuel trip', 'vehicle fuel trip', 'vehicle fuel per trip'],
    vehicle_fuel_cost_per_trip: ['vfc trip', 'vehicle fuel cost trip', 'vehicle fuel cost per trip'],
    vehicle_fuel_total_cost: ['vft cost', 'vehicle fuel total cost'],
    generator_fuel_cost: ['gfuel cost', 'generator fuel cost'],
    consumable_cost_per_day: ['cons cost day', 'consumable cost day', 'consumable cost per day'],
    breakage_cost: ['breakage cost', 'breakage'],
    stipend: ['stipen', 'stipend'],
    total_cost: ['t cost', 'total cost'],
    total_profit: ['t profit', 'total profit', 'profit loss'],
  },
};
const EXPENSE_CATEGORY_OPTIONS = [
  'Fuel',
  'Water supply',
  'Vehicle damage and repairs',
  'Vehicle maintenance',
  'Transportation',
  'Electricity',
  'Other expenses',
];

function importFieldLabels(dataType = IMPORT_DATA_TYPE) {
  return OPERATIONAL_IMPORT_FIELD_LABELS[dataType] ||
    (dataType === 'daily_expenses' ? EXPENSE_IMPORT_FIELD_LABELS : IMPORT_FIELD_LABELS);
}

function importHeaderAliases(dataType = IMPORT_DATA_TYPE, sheetName = '') {
  if (dataType === 'daily_expenses') return EXPENSE_IMPORT_HEADER_ALIASES;
  if (OPERATIONAL_IMPORT_HEADER_ALIASES[dataType]) return OPERATIONAL_IMPORT_HEADER_ALIASES[dataType];
  const aliases = { ...IMPORT_HEADER_ALIASES };
  const normalizedSheetName = normalizeImportHeader(sheetName);
  if (normalizedSheetName === 'production') {
    aliases.produced = [...aliases.produced, 'qty', 'quantity'];
    aliases.sold = [...aliases.sold, 'supply to sales'];
  }
  if (normalizedSheetName === 'sales') {
    aliases.sold = [...aliases.sold, 'supply'];
  }
  return aliases;
}

function normalizeImportHeader(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function scoreImportHeader(header, field, dataType = IMPORT_DATA_TYPE, sheetName = '') {
  const normalized = normalizeImportHeader(header);
  if (!normalized) return 0;
  return Math.max(...importHeaderAliases(dataType, sheetName)[field].map(alias => {
    if (field === 'produced' && alias === 'production' && /\b(date|day)\b/.test(normalized)) return 0;
    if (normalized === alias) return 100 + alias.length / 100;
    return ` ${normalized} `.includes(` ${alias} `) ? 80 + alias.length / 100 : 0;
  }));
}

function mapImportHeaders(headers, dataType = IMPORT_DATA_TYPE, sheetName = '') {
  const candidates = Object.keys(importFieldLabels(dataType)).map(field => ({
    field,
    matches: headers.map((header, index) => ({ index, score: scoreImportHeader(header, field, dataType, sheetName) }))
      .filter(match => match.score >= 80)
      .sort((a, b) => b.score - a.score),
  })).sort((a, b) => (b.matches[0]?.score || 0) - (a.matches[0]?.score || 0));
  const mapping = {};
  const usedColumns = new Set();
  for (const candidate of candidates) {
    const first = candidate.matches[0];
    if (!first) continue;
    const second = candidate.matches.find(match => match.index !== first.index);
    if (second && first.score - second.score < 2) continue;
    const match = candidate.matches.find(item => !usedColumns.has(item.index));
    if (match) {
      mapping[candidate.field] = match.index;
      usedColumns.add(match.index);
    }
  }
  return mapping;
}

function importRequiredFields(dataType = IMPORT_DATA_TYPE) {
  if (dataType === 'daily_expenses') return ['date', 'description', 'amount'];
  if (dataType === 'stock') return ['date', 'item'];
  if (OPERATIONAL_IMPORT_FIELD_LABELS[dataType]) return ['date'];
  return ['date', 'produced', 'sold', 'issues'];
}

function detectImportLayout(sheet, dataType = IMPORT_DATA_TYPE) {
  if (!sheet || !Array.isArray(sheet.rows)) return null;
  const maxHeaderRows = Math.min(sheet.rows.length, 30);
  let best = null;
  for (let index = 0; index < maxHeaderRows; index++) {
    const headers = sheet.rows[index] || [];
    if (!Array.isArray(headers) || !headers.some(value => normalizeImportHeader(value))) continue;
    const mapping = mapImportHeaders(headers, dataType, sheet.name);
    const requiredFields = importRequiredFields(dataType);
    const requiredMatches = requiredFields.filter(field => mapping[field] != null).length;
    const mappedFields = Object.keys(mapping).length;
    const dataRows = sheet.rows.slice(index + 1, index + 4)
      .filter(row => Array.isArray(row) && row.some(value => value != null && String(value).trim() !== '')).length;
    const score = requiredMatches * 1000 + mappedFields * 100 + dataRows * 10 - index;
    if (!best || score > best.score) best = { headerRow: index + 1, mapping, score };
  }
  return best || { headerRow: 1, mapping: {}, score: 0 };
}

function detectWorkbookImportLayout(workbook, dataType = IMPORT_DATA_TYPE) {
  let best = null;
  workbook.sheets.forEach((sheet, sheetIndex) => {
    const layout = detectImportLayout(sheet, dataType);
    if (!layout) return;
    if (!best || layout.score > best.score) best = { ...layout, sheetIndex };
  });
  return best;
}

async function loadImportAccess() {
  const response = await fetchJson('/api/imports/access');
  CAN_IMPORT_HISTORICAL = Boolean(response.ok && response.data && response.data.allowed);
  const tab = document.getElementById('tab-imports');
  if (tab) tab.style.display = CAN_IMPORT_HISTORICAL ? 'inline-flex' : 'none';
  const historyPanel = document.getElementById('importHistoryPanel');
  if (historyPanel) historyPanel.style.display = CURRENT_ROLE === 'admin' ? 'block' : 'none';
}

function importSheet() {
  if (!IMPORT_WORKBOOK) return null;
  const select = document.getElementById('importSheet');
  const index = select ? Number(select.value) : 0;
  return IMPORT_WORKBOOK.sheets[index] || null;
}

function setImportDataType(dataType) {
  if (!['daily_records', 'daily_expenses', ...Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS)].includes(dataType)) return;
  IMPORT_DATA_TYPE = dataType;
  document.getElementById('importExpenseNote').style.display = dataType === 'daily_expenses' ? 'block' : 'none';
  document.getElementById('importOperationalNote').style.display =
    OPERATIONAL_IMPORT_FIELD_LABELS[dataType] ? 'block' : 'none';
  document.getElementById('importDuplicateAction').disabled = dataType !== 'daily_records';
  document.getElementById('importDuplicateAction').value = 'skip';
  if (IMPORT_WORKBOOK) renderImportMapping(true);
}

function clearHistoricalPreview() {
  if (IMPORT_REQUEST_CONTROLLER && !IMPORT_SAVING) {
    IMPORT_REQUEST_CONTROLLER.abort();
    IMPORT_REQUEST_CONTROLLER = null;
  }
  IMPORT_PREVIEW_ROWS = null;
  IMPORT_PREVIEW_STALE = false;
  const progress = document.getElementById('historicalImportProgress');
  const previewButton = document.getElementById('previewHistoricalImport');
  if (progress) progress.hidden = true;
  if (previewButton) previewButton.disabled = false;
  const preview = document.getElementById('historicalPreview');
  const confirmButton = document.getElementById('confirmHistoricalImport');
  if (preview) preview.style.display = 'none';
  if (confirmButton) confirmButton.disabled = true;
}

function cancelHistoricalImport() {
  if (IMPORT_SAVING) return;
  if (IMPORT_REQUEST_CONTROLLER) {
    IMPORT_REQUEST_CONTROLLER.abort();
    IMPORT_REQUEST_CONTROLLER = null;
  }
  IMPORT_WORKBOOK = null;
  IMPORT_NOTES_MAPPED = false;
  clearHistoricalPreview();
  document.getElementById('historicalWorkbook').value = '';
  document.getElementById('historicalMapping').style.display = 'none';
  document.getElementById('importMappingFields').innerHTML = '';
  document.getElementById('importError').textContent = '';
  document.getElementById('historicalImportProgress').hidden = true;
  document.getElementById('importStatus').textContent = IMPORT_SAVE_COMPLETED
    ? 'Previous import cleared. Choose a workbook whenever you are ready.'
    : 'Import cancelled. Choose a workbook whenever you are ready.';
  IMPORT_SAVE_COMPLETED = false;
  const cancelButton = document.getElementById('cancelHistoricalImport');
  cancelButton.disabled = true;
  cancelButton.textContent = 'Cancel import';
}

function renderImportMapping(autoSelectBestSheet = false) {
  if (!IMPORT_WORKBOOK) return;
  clearHistoricalPreview();
  const sheetSelect = document.getElementById('importSheet');
  if (autoSelectBestSheet) {
    const best = detectWorkbookImportLayout(IMPORT_WORKBOOK, IMPORT_DATA_TYPE);
    if (best) sheetSelect.value = String(best.sheetIndex);
  }
  const sheet = importSheet();
  const layout = detectImportLayout(sheet, IMPORT_DATA_TYPE);
  const header = document.getElementById('importHeaderRow');
  const maxHeader = Math.max(1, (sheet && sheet.rows.length) || 1);
  header.max = maxHeader;
  header.value = String(layout ? layout.headerRow : 1);
  const fieldHost = document.getElementById('importMappingFields');
  fieldHost.innerHTML = '';
  loadImportColumnMapping(layout ? layout.mapping : {});
}

function loadImportColumnMapping(suggestedMapping) {
  const sheet = importSheet();
  if (!sheet) return;
  const headerNumber = Number(document.getElementById('importHeaderRow').value);
  if (!Number.isInteger(headerNumber) || headerNumber < 1 || headerNumber > sheet.rows.length) {
    document.getElementById('importError').textContent = 'Choose a header row within the selected worksheet.';
    return;
  }
  const headers = sheet.rows[headerNumber - 1] || [];
  if (!headers.length) {
    document.getElementById('importError').textContent = 'The selected header row has no columns.';
    return;
  }
  if (headers.length > 100) {
    document.getElementById('importError').textContent = 'The selected worksheet has too many columns.';
    return;
  }
  document.getElementById('importError').textContent = '';
  const mapping = suggestedMapping || mapImportHeaders(headers, IMPORT_DATA_TYPE, sheet.name);
  clearHistoricalPreview();
  const mappedColumns = new Map(Object.entries(mapping).map(([field, index]) => [index, field]));
  document.getElementById('importMappingFields').innerHTML = `
    <div class="table-wrap">
      <table class="import-mapping-table">
        <thead><tr><th>Report column</th><th>Heading in your Excel file</th><th>Kaizema field</th></tr></thead>
        <tbody>${headers.map((heading, index) => {
    const title = String(heading == null || String(heading).trim() === '' ? `Column ${index + 1}` : heading);
    const selectedField = mappedColumns.get(index) || '';
    const options = ['<option value="">Ignore this column</option>']
      .concat(Object.entries(importFieldLabels()).map(([field, label]) =>
        `<option value="${field}"${selectedField === field ? ' selected' : ''}>${escapeHtml(label)}</option>`));
    return `<tr>
      <td class="mono-cell">Column ${index + 1}</td>
      <td>${escapeHtml(title)}</td>
      <td><select id="importMapColumn${index}" data-import-column="${index}" aria-label="Map Excel column ${index + 1}"
        onchange="syncImportMappingOptions(); clearHistoricalPreview()">${options.join('')}</select></td>
    </tr>`;
  }).join('')}</tbody>
      </table>
    </div>`;
  syncImportMappingOptions();
  const requiredFields = importRequiredFields(IMPORT_DATA_TYPE);
  const requiredMatches = requiredFields.filter(field => mapping[field] != null).length;
  if (mapping.date != null) {
    document.getElementById('importStatus').textContent =
      `Automatically matched ${requiredMatches} of ${requiredFields.length} fields in "${sheet.name}". Checking the preview now; missing values will be flagged for correction.`;
    previewHistoricalImport();
  } else {
    document.getElementById('importStatus').textContent =
      `Automatically matched ${requiredMatches} of ${requiredFields.length} fields in "${sheet.name}". Match the date column, then preview; other missing values can be corrected in the preview.`;
  }
}

function syncImportMappingOptions() {
  const selects = [...document.querySelectorAll('#importMappingFields select[data-import-column]')];
  const selectedFields = new Set(selects.map(select => select.value).filter(Boolean));
  selects.forEach(select => {
    [...select.options].forEach(option => {
      option.disabled = Boolean(option.value && selectedFields.has(option.value) && option.value !== select.value);
    });
  });
}

function validImportIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function excelCellDateToIso(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100000) {
    const day = Math.floor(value);
    if (day === 60) return '';
    const adjustedDay = day < 60 ? day + 1 : day;
    return new Date(Date.UTC(1899, 11, 30) + adjustedDay * 86400000).toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(text);
  if (isoMatch) return validImportIsoDate(isoMatch[1]) ? isoMatch[1] : '';

  const yearFirst = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(text);
  if (yearFirst) {
    const candidate = `${yearFirst[1]}-${yearFirst[2].padStart(2, '0')}-${yearFirst[3].padStart(2, '0')}`;
    return validImportIsoDate(candidate) ? candidate : '';
  }
  const other = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text);
  if (!other) return '';
  const first = Number(other[1]);
  const second = Number(other[2]);
  let day;
  let month;
  if (first > 12 && second <= 12) {
    day = first;
    month = second;
  } else if (second > 12 && first <= 12) {
    day = second;
    month = first;
  } else if (first === second && first <= 12) {
    day = first;
    month = second;
  } else {
    return '';
  }
  const candidate = `${other[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return validImportIsoDate(candidate) ? candidate : '';
}

function guessExpenseCategory(description, sheetName) {
  const text = `${description || ''} ${sheetName || ''}`.toLowerCase();
  if (/\b(fuel|diesel|petrol|gasoline|genset|bai\s*593)\b/.test(text)) return 'Fuel';
  if (/\b(water|10kl)\b/.test(text)) return 'Water supply';
  if (/\b(breakdown|damage|repair|tyre|tire)\b/.test(text)) return 'Vehicle damage and repairs';
  if (/\b(maintenance|maint)\b/.test(text)) return 'Vehicle maintenance';
  if (/\b(toll|transport|food)\b/.test(text)) return 'Transportation';
  if (/\b(energy|electric|electricity)\b/.test(text)) return 'Electricity';
  return 'Other expenses';
}

function buildMappedImportRows() {
  const sheet = importSheet();
  if (!sheet) return null;
  const labels = importFieldLabels();
  const indexes = Object.fromEntries(Object.keys(labels).map(field => [field, null]));
  document.querySelectorAll('#importMappingFields select[data-import-column]').forEach(select => {
    if (select.value) indexes[select.value] = Number(select.getAttribute('data-import-column'));
  });
  if (indexes.date == null) {
    document.getElementById('importError').textContent = 'Map the date column before previewing.';
    return null;
  }
  const headerIndex = Number(document.getElementById('importHeaderRow').value) - 1;
  const rows = [];
  sheet.rows.forEach((source, index) => {
    if (index <= headerIndex || !Array.isArray(source)) return;
    const getValue = field => indexes[field] == null ? null : source[indexes[field]];
    const mappedValues = Object.values(indexes)
      .filter(columnIndex => columnIndex != null)
      .map(columnIndex => source[columnIndex]);
    if (!mappedValues.some(value =>
      value != null && String(value).trim() !== '' && !(typeof value === 'number' && value === 0))) return;
    const row = { row_number: index + 1, date: excelCellDateToIso(getValue('date')) };
    if (IMPORT_DATA_TYPE === 'daily_expenses') {
      const description = getValue('description');
      row.description = description == null ? '' : String(description).trim();
      row.amount = getValue('amount');
      row.category = guessExpenseCategory(row.description, sheet.name);
      const mappedColumns = new Set([indexes.date, indexes.description, indexes.amount]);
      row.has_other_data = source.some((value, columnIndex) =>
        !mappedColumns.has(columnIndex) && value != null && String(value).trim() !== '' &&
        !(typeof value === 'number' && value === 0));
    } else if (OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]) {
      row.fields = {};
      Object.keys(labels).filter(field => field !== 'date').forEach(field => {
        const value = getValue(field);
        row.fields[field] = field === 'used_date'
          ? excelCellDateToIso(value)
          : value;
      });
    } else {
      row.produced = getValue('produced');
      row.sold = getValue('sold');
      row.issues = getValue('issues');
      if (indexes.notes != null) row.notes = getValue('notes');
    }
    rows.push(row);
  });
  IMPORT_NOTES_MAPPED = IMPORT_DATA_TYPE === 'daily_records' && indexes.notes != null;
  if (!rows.length) {
    document.getElementById('importError').textContent = 'No data rows were found below the selected header.';
    return null;
  }
  if (rows.length > 2000) {
    document.getElementById('importError').textContent = 'A maximum of 2000 data rows can be previewed at a time.';
    return null;
  }
  document.getElementById('importError').textContent = '';
  return rows;
}

function collectEditedImportRows() {
  return [...document.querySelectorAll('#importPreviewRows tr[data-row-number]')].map(tr => {
    const value = field => tr.querySelector(`[data-import-value="${field}"]`).value;
    if (IMPORT_DATA_TYPE === 'daily_expenses') {
      return {
        row_number: Number(tr.getAttribute('data-row-number')),
        date: value('date'),
        description: value('description'),
        amount: value('amount'),
        category: value('category'),
        has_other_data: tr.getAttribute('data-has-other-data') === 'true',
      };
    }
    if (OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]) {
      const fields = {};
      Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE])
        .filter(field => field !== 'date')
        .forEach(field => { fields[field] = value(field); });
      return {
        row_number: Number(tr.getAttribute('data-row-number')),
        date: value('date'),
        fields,
      };
    }
    return {
      row_number: Number(tr.getAttribute('data-row-number')),
      date: value('date'),
      produced: value('produced'),
      sold: value('sold'),
      issues: value('issues'),
      ...(IMPORT_NOTES_MAPPED ? { notes: value('notes') } : {}),
    };
  });
}

function invalidateHistoricalPreview() {
  IMPORT_PREVIEW_STALE = true;
  const button = document.getElementById('confirmHistoricalImport');
  if (button) button.disabled = true;
  document.getElementById('importStatus').textContent = 'Preview changed. Re-run validation before confirming the import.';
}

function importStatusText(row) {
  if (row.status === 'empty') return 'No expense details; skipped';
  if (row.status === 'ready') return 'Ready to import';
  if (row.status === 'duplicate_existing') {
    if (IMPORT_DATA_TYPE !== 'daily_records') return 'Already imported from this workbook row';
    const existing = row.existing_record || {};
    return `Existing record: produced ${existing.produced}, sold ${existing.sold}, issues ${existing.issues}`;
  }
  return (row.validation_issues || []).join('; ');
}

function renderImportPreview() {
  const area = document.getElementById('historicalPreview');
  const host = document.getElementById('importPreviewRows');
  const button = document.getElementById('confirmHistoricalImport');
  const headers = document.getElementById('importPreviewHeaders');
  const ready = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'ready').length;
  const conflicts = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'duplicate_existing').length;
  const attention = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'needs_attention').length;
  const empty = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'empty').length;
  document.getElementById('importPreviewSummary').textContent = IMPORT_DATA_TYPE === 'daily_expenses'
    ? `${IMPORT_PREVIEW_ROWS.length} rows · ${ready} new expenses · ${conflicts} already imported · ${empty} empty rows skipped · ${attention} need attention`
    : OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]
    ? `${IMPORT_PREVIEW_ROWS.length} rows · ${ready} new entries · ${conflicts} already imported · ${attention} need attention`
    : `${IMPORT_PREVIEW_ROWS.length} rows · ${ready} new · ${conflicts} existing-date conflicts · ${attention} need attention`;
  if (IMPORT_DATA_TYPE === 'daily_expenses') {
    headers.innerHTML = '<th>Excel row</th><th>Expense date</th><th>Description</th><th>Amount</th><th>Category</th><th>Validation / conflict</th>';
    host.innerHTML = IMPORT_PREVIEW_ROWS.map(row => {
      const rowClass = row.status === 'ready' ? 'import-row-ready' : row.status === 'duplicate_existing' ? 'import-row-conflict' : 'import-row-attention';
      const categoryOptions = EXPENSE_CATEGORY_OPTIONS.map(category =>
        `<option value="${escapeHtml(category)}"${row.category === category ? ' selected' : ''}>${escapeHtml(category)}</option>`).join('');
      return `<tr class="${rowClass}" data-row-number="${row.row_number}" data-has-other-data="${row.has_other_data ? 'true' : 'false'}">
        <td class="mono-cell">${row.row_number}</td>
        <td><input type="date" data-import-value="date" value="${validImportIsoDate(row.date) ? escapeHtml(row.date) : ''}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="text" data-import-value="description" value="${escapeHtml(row.description || '')}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="number" min="0" step="0.01" data-import-value="amount" value="${row.amount == null ? '' : escapeHtml(row.amount)}" oninput="invalidateHistoricalPreview()"></td>
        <td><select data-import-value="category" onchange="invalidateHistoricalPreview()">${categoryOptions}</select></td>
        <td>${escapeHtml(importStatusText(row))}</td>
      </tr>`;
    }).join('');
  } else if (OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]) {
    const fields = Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]).filter(field => field !== 'date');
    const numberFields = new Set({
      stock: ['quantity_in', 'quantity_used', 'balance', 'unit_cost', 'total_cost'],
      production: ['quantity', 'total', 'supply_to_sales', 'balance'],
      sales: ['receipt', 'inventory', 'total', 'supply', 'unit_cost', 'stock_balance', 'total_amount', 'food_toll_gate', 'b_sales'],
      trip_system: Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS.trip_system).filter(field => field !== 'date'),
    }[IMPORT_DATA_TYPE]);
    headers.innerHTML = `<th>Excel row</th><th>Record date</th>${fields.map(field =>
      `<th>${escapeHtml(OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE][field])}</th>`).join('')}<th>Validation / duplicate</th>`;
    host.innerHTML = IMPORT_PREVIEW_ROWS.map(row => {
      const rowClass = row.status === 'ready' ? 'import-row-ready' : row.status === 'duplicate_existing' ? 'import-row-conflict' : 'import-row-attention';
      const fieldCells = fields.map(field => {
        const value = row.fields && row.fields[field] != null ? row.fields[field] : '';
        const inputType = field === 'used_date' ? 'date' : numberFields.has(field) ? 'number' : 'text';
        const step = numberFields.has(field) ? ' step="any"' : '';
        const safeValue = inputType === 'date' && !validImportIsoDate(value) ? '' : value;
        return `<td><input type="${inputType}"${step} data-import-value="${field}" value="${escapeHtml(safeValue)}" oninput="invalidateHistoricalPreview()"></td>`;
      }).join('');
      return `<tr class="${rowClass}" data-row-number="${row.row_number}">
        <td class="mono-cell">${row.row_number}</td>
        <td><input type="date" data-import-value="date" value="${validImportIsoDate(row.date) ? escapeHtml(row.date) : ''}" oninput="invalidateHistoricalPreview()"></td>
        ${fieldCells}
        <td>${escapeHtml(importStatusText(row))}</td>
      </tr>`;
    }).join('');
  } else {
    headers.innerHTML = '<th>Excel row</th><th>Manufacturing date</th><th>Produced</th><th>Sold</th><th>Issues</th><th>Notes</th><th>Validation / conflict</th>';
    host.innerHTML = IMPORT_PREVIEW_ROWS.map(row => {
      const rowClass = row.status === 'ready' ? 'import-row-ready' : row.status === 'duplicate_existing' ? 'import-row-conflict' : 'import-row-attention';
      const notesValue = IMPORT_NOTES_MAPPED ? row.notes : '';
      return `<tr class="${rowClass}" data-row-number="${row.row_number}">
        <td class="mono-cell">${row.row_number}</td>
        <td><input type="date" data-import-value="date" value="${validImportIsoDate(row.date) ? escapeHtml(row.date) : ''}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="number" min="0" step="1" data-import-value="produced" value="${row.produced == null ? '' : escapeHtml(row.produced)}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="number" min="0" step="1" data-import-value="sold" value="${row.sold == null ? '' : escapeHtml(row.sold)}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="number" min="0" step="1" data-import-value="issues" value="${row.issues == null ? '' : escapeHtml(row.issues)}" oninput="invalidateHistoricalPreview()"></td>
        <td><input type="text" data-import-value="notes" value="${escapeHtml(notesValue == null ? '' : notesValue)}" oninput="invalidateHistoricalPreview()" ${IMPORT_NOTES_MAPPED ? '' : 'disabled'}></td>
        <td>${escapeHtml(importStatusText(row))}</td>
      </tr>`;
    }).join('');
  }
  document.getElementById('importReplaceOption').style.display =
    IMPORT_DATA_TYPE === 'daily_records' && CURRENT_ROLE === 'admin' ? '' : 'none';
  document.getElementById('importDuplicateAction').closest('div').style.display =
    IMPORT_DATA_TYPE === 'daily_records' ? '' : 'none';
  area.style.display = 'block';
  button.disabled = IMPORT_PREVIEW_ROWS.length === 0;
}

async function inspectHistoricalWorkbook(file) {
  if (IMPORT_SAVING) return;
  IMPORT_DATA_TYPE = document.getElementById('importDataType').value;
  document.getElementById('importExpenseNote').style.display =
    IMPORT_DATA_TYPE === 'daily_expenses' ? 'block' : 'none';
  document.getElementById('importOperationalNote').style.display =
    OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE] ? 'block' : 'none';
  document.getElementById('importDuplicateAction').disabled = IMPORT_DATA_TYPE !== 'daily_records';
  clearHistoricalPreview();
  IMPORT_SAVE_COMPLETED = false;
  IMPORT_WORKBOOK = null;
  document.getElementById('historicalMapping').style.display = 'none';
  document.getElementById('importError').textContent = '';
  if (!file) return;
  const cancelButton = document.getElementById('cancelHistoricalImport');
  cancelButton.textContent = 'Cancel import';
  cancelButton.disabled = false;
  if (!/\.(xlsx|xls)$/i.test(file.name)) {
    document.getElementById('importError').textContent = 'Choose a workbook with an .xlsx or .xls extension.';
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    document.getElementById('importError').textContent = 'Workbook is too large. Maximum file size is 4 MB.';
    return;
  }
  const progress = document.getElementById('historicalImportProgress');
  progress.hidden = false;
  document.getElementById('importStatus').textContent = 'Uploading and reading workbook worksheets…';
  const form = new FormData();
  form.append('workbook', file);
  const controller = new AbortController();
  IMPORT_REQUEST_CONTROLLER = controller;
  const response = await fetchJson('/api/imports/inspect', {
    method: 'POST',
    body: form,
    timeoutMs: 30000,
    signal: controller.signal,
  });
  if (IMPORT_REQUEST_CONTROLLER !== controller) return;
  IMPORT_REQUEST_CONTROLLER = null;
  progress.hidden = true;
  if (response.cancelled) return;
  if (!response.ok) {
    document.getElementById('importError').textContent = response.error || 'Could not read the Excel workbook.';
    return;
  }
  IMPORT_WORKBOOK = response.data;
  const sheetSelect = document.getElementById('importSheet');
  sheetSelect.innerHTML = IMPORT_WORKBOOK.sheets.map((sheet, index) =>
    `<option value="${index}">${escapeHtml(sheet.name)}</option>`).join('');
  document.getElementById('historicalMapping').style.display = 'block';
  renderImportMapping(true);
}

async function previewHistoricalImport() {
  if (IMPORT_SAVING) return;
  const rows = IMPORT_PREVIEW_STALE ? collectEditedImportRows() : buildMappedImportRows();
  if (!rows) return;
  const progress = document.getElementById('historicalImportProgress');
  const previewButton = document.getElementById('previewHistoricalImport');
  previewButton.disabled = true;
  progress.hidden = false;
  document.getElementById('importStatus').textContent = IMPORT_DATA_TYPE === 'daily_expenses'
    ? `Validating ${rows.length} expense rows against previous imports…`
    : OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE]
    ? `Validating ${rows.length} ${IMPORT_DATA_TYPE.replace(/_/g, ' ')} rows against previous imports…`
    : `Validating ${rows.length} spreadsheet rows against saved records…`;
  const controller = new AbortController();
  IMPORT_REQUEST_CONTROLLER = controller;
  const response = await fetchJson('/api/imports/preview', {
    method: 'POST',
    body: JSON.stringify({
      data_type: IMPORT_DATA_TYPE,
      rows,
      notes_mapped: IMPORT_NOTES_MAPPED,
      ...(['daily_expenses', ...Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS)].includes(IMPORT_DATA_TYPE) ? {
        workbook_key: IMPORT_WORKBOOK.workbook_key,
        source_sheet: importSheet().name,
      } : {}),
    }),
    timeoutMs: 30000,
    signal: controller.signal,
  });
  if (IMPORT_REQUEST_CONTROLLER !== controller) return;
  IMPORT_REQUEST_CONTROLLER = null;
  previewButton.disabled = false;
  progress.hidden = true;
  if (response.cancelled) return;
  if (!response.ok) {
    document.getElementById('importError').textContent = response.error || 'Could not validate spreadsheet rows.';
    return;
  }
  IMPORT_PREVIEW_ROWS = response.data.rows || [];
  IMPORT_PREVIEW_STALE = false;
  document.getElementById('importError').textContent = '';
  renderImportPreview();
  document.getElementById('importStatus').textContent = 'Review every row. Correct flagged values and preview again before confirming.';
}

async function executeHistoricalImport() {
  if (!IMPORT_PREVIEW_ROWS || IMPORT_PREVIEW_STALE || IMPORT_SAVING) return;
  const action = IMPORT_DATA_TYPE === 'daily_expenses' ? 'skip' : document.getElementById('importDuplicateAction').value;
  const conflicts = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'duplicate_existing').length;
  const ready = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'ready').length;
  const attention = IMPORT_PREVIEW_ROWS.filter(row => row.status === 'needs_attention').length;
  const replaceWarning = IMPORT_DATA_TYPE !== 'daily_records'
    ? ''
    : action === 'replace'
    ? ` This will explicitly replace ${conflicts} existing daily record(s).`
    : ` ${conflicts} existing date conflict(s) will be skipped.`;
  const itemName = IMPORT_DATA_TYPE === 'daily_expenses'
    ? 'expense(s)'
    : OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE] ? 'entry(ies)' : 'record(s)';
  if (!confirm(`Import ${ready} new ${itemName}? ${attention} row(s) need attention and will not be imported.${replaceWarning}`)) return;

  const progress = document.getElementById('historicalImportProgress');
  const button = document.getElementById('confirmHistoricalImport');
  const cancelButton = document.getElementById('cancelHistoricalImport');
  progress.hidden = false;
  button.disabled = true;
  cancelButton.disabled = true;
  cancelButton.textContent = 'Saving import…';
  document.getElementById('historicalWorkbook').disabled = true;
  document.getElementById('importDataType').disabled = true;
  document.querySelectorAll('#historicalMapping input, #historicalMapping select, #importDuplicateAction')
    .forEach(element => { element.disabled = true; });
  IMPORT_SAVING = true;
  document.getElementById('importStatus').textContent =
    `Saving ${IMPORT_PREVIEW_ROWS.length} reviewed rows. Saving cannot be cancelled safely; please wait for the result.`;
  const response = await fetchJson('/api/imports/execute', {
    method: 'POST',
    body: JSON.stringify({
      filename: IMPORT_WORKBOOK.filename,
      data_type: IMPORT_DATA_TYPE,
      ...(['daily_expenses', ...Object.keys(OPERATIONAL_IMPORT_FIELD_LABELS)].includes(IMPORT_DATA_TYPE) ? {
        workbook_key: IMPORT_WORKBOOK.workbook_key,
        source_sheet: importSheet().name,
      } : {}),
      rows: IMPORT_PREVIEW_ROWS.map(row => ({
        row_number: row.row_number,
        date: row.date,
        ...(IMPORT_DATA_TYPE === 'daily_expenses' ? {
          description: row.description,
          amount: row.amount,
          category: row.category,
          has_other_data: row.has_other_data,
        } : OPERATIONAL_IMPORT_FIELD_LABELS[IMPORT_DATA_TYPE] ? {
          fields: row.fields,
        } : {
          produced: row.produced,
          sold: row.sold,
          issues: row.issues,
          ...(IMPORT_NOTES_MAPPED ? { notes: row.notes } : {}),
        }),
      })),
      notes_mapped: IMPORT_NOTES_MAPPED,
      duplicate_action: action,
    }),
    timeoutMs: 60000,
  });
  IMPORT_SAVING = false;
  document.getElementById('historicalWorkbook').disabled = false;
  document.getElementById('importDataType').disabled = false;
  document.querySelectorAll('#historicalMapping input, #historicalMapping select, #importDuplicateAction')
    .forEach(element => { element.disabled = false; });
  cancelButton.disabled = false;
  progress.hidden = true;
  if (!response.ok) {
    cancelButton.textContent = 'Cancel / start over';
    button.disabled = false;
    document.getElementById('importError').textContent = response.error || 'The import could not be completed.';
    return;
  }
  IMPORT_SAVE_COMPLETED = true;
  cancelButton.textContent = 'Start another import';
  const summary = response.data;
  document.getElementById('importError').textContent = '';
  document.getElementById('importStatus').textContent =
    `${IMPORT_DATA_TYPE === 'daily_expenses' ? 'Expense import' : 'Import'} finished: ${summary.records_imported} imported, ${summary.records_skipped} skipped, ` +
    `${summary.records_attention} need attention, ${summary.records_replaced} replaced.`;
  button.disabled = true;
  if (IMPORT_DATA_TYPE === 'daily_records') {
    await loadRecords();
    renderKPIs();
    renderChart();
    renderHistory();
  } else if (IMPORT_DATA_TYPE === 'daily_expenses') {
    await loadDailyOperations();
  }
  if (CURRENT_ROLE === 'admin') await loadImportHistory();
}

async function loadImportHistory() {
  if (CURRENT_ROLE !== 'admin') return;
  const response = await fetchJson('/api/imports/history');
  if (!response.ok) {
    document.getElementById('importStatus').textContent = response.error || 'Could not load import history.';
    return;
  }
  const rows = response.data || [];
  const host = document.getElementById('importHistoryRows');
  const empty = document.getElementById('importHistoryEmpty');
  empty.style.display = rows.length ? 'none' : 'block';
  host.innerHTML = rows.map(entry => {
    const user = USERS.find(item => String(item.id) === String(entry.imported_by));
    const importedAt = entry.imported_at ? new Date(entry.imported_at).toLocaleString() : '';
    const importTypeLabels = {
      daily_records: 'Daily records',
      daily_expenses: 'Daily expenses',
      stock: 'Stock',
      production: 'Production sheet',
      sales: 'Sales sheet',
      trip_system: 'Trip System',
    };
    return `<tr>
      <td>${escapeHtml(entry.original_filename)}</td>
      <td>${escapeHtml(importTypeLabels[entry.import_type] || entry.import_type)}</td>
      <td>${escapeHtml(importedAt)}</td>
      <td>${escapeHtml(user ? user.username : entry.imported_by || '—')}</td>
      <td>${fmt(entry.records_imported)}</td>
      <td>${fmt(entry.records_skipped)}</td>
      <td>${fmt(entry.records_attention)}</td>
      <td>${fmt(entry.records_replaced)}</td>
      <td>${escapeHtml(entry.status)}</td>
    </tr>`;
  }).join('');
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
    body: JSON.stringify({
      username,
      password,
      role,
    }),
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
  const importTab = document.getElementById('tab-imports');
  if (importTab) importTab.style.display = CAN_IMPORT_HISTORICAL ? 'inline-flex' : 'none';
  const adminAnalytics = document.getElementById('adminPerformanceAnalytics');
  if (adminAnalytics) adminAnalytics.style.display = CURRENT_ROLE === 'admin' ? 'grid' : 'none';
  if (CURRENT_ROLE === 'admin') {
    const dates = analyticsDateDefaults();
    const from = document.getElementById('analyticsFrom');
    const to = document.getElementById('analyticsTo');
    if (from && !from.value) from.value = dates.from;
    if (to && !to.value) to.value = dates.to;
    if (!document.getElementById('reportFrom').value) applyReportPreset();
  }

  const unitPriceInput = document.getElementById('unitPriceInput');
  if (unitPriceInput) unitPriceInput.value = UNIT_PRICE;

  document.querySelectorAll('[data-bind="unitPrice"]').forEach(el => { el.textContent = UNIT_PRICE; });
  renderKPIs();
  renderChart();
  renderHistory();
  loadSelectedRecordIntoForm();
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
  await loadImportAccess();
  renderAll();
  await loadDailyOperations();
  await loadAttendanceLogbook();
  const dateInput = document.getElementById('f_date');
  if (dateInput && !dateInput.dataset.operationsBound) {
    dateInput.dataset.operationsBound = 'true';
    dateInput.addEventListener('change', async () => {
      await Promise.all([loadDailyOperations(), loadAttendanceLogbook()]);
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