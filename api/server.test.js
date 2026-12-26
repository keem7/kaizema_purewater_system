// api/server.test.js
// Integration tests for the auth, settings, records, and users routes.
// Runs under `node --test`. Supabase is replaced with an in-memory fake
// via setServiceClientOverride (set up in api/middleware/serviceClient.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const XLSX = require('@e965/xlsx');

process.env.JWT_SECRET = 'test-secret-do-not-use-32-chars-long-xx';

const svc = require('./middleware/serviceClient');
const { signToken, verifyToken } = require('./middleware/auth');
const { runMigrations } = require('./middleware/migrate');

// ---------------------- in-memory Supabase fake ----------------------
function makeFakeDb(seedUsers = [], seedRecords = []) {
  const tables = {
    users: seedUsers.map(u => ({ ...u })),
    records: seedRecords.map(r => ({ ...r })),
    settings: [{ id: 1, unit_price: 10, updated_at: new Date().toISOString() }],
    distribution_trips: [],
    daily_expenses: [],
    historical_stock_entries: [],
    historical_production_entries: [],
    historical_sales_entries: [],
    historical_trip_entries: [],
    attendance_sessions: [],
    attendance_events: [],
    attendance_logbook: [],
    record_imports: [],
  };
  const nextId = { users: tables.users.length, records: tables.records.length, distribution_trips: 0, daily_expenses: 0, historical_stock_entries: 0, historical_production_entries: 0, historical_sales_entries: 0, historical_trip_entries: 0, attendance_sessions: 0, attendance_events: 0, attendance_logbook: 0, record_imports: 0 };

  function tableRows(table) {
    if (table === 'users') return tables.users;
    if (table === 'records') return tables.records;
    if (table === 'settings') return tables.settings;
    if (table === 'distribution_trips') return tables.distribution_trips;
    if (table === 'daily_expenses') return tables.daily_expenses;
    if (table === 'historical_stock_entries') return tables.historical_stock_entries;
    if (table === 'historical_production_entries') return tables.historical_production_entries;
    if (table === 'historical_sales_entries') return tables.historical_sales_entries;
    if (table === 'historical_trip_entries') return tables.historical_trip_entries;
    if (table === 'attendance_sessions') return tables.attendance_sessions;
    if (table === 'attendance_events') return tables.attendance_events;
    if (table === 'attendance_logbook') return tables.attendance_logbook;
    if (table === 'record_imports') return tables.record_imports;
    throw new Error('unknown table ' + table);
  }

  function match(row, filters) {
    for (const [k, v] of Object.entries(filters)) {
      if (k.endsWith('__gte')) {
        if (!(String(row[k.slice(0, -5)]) >= String(v))) return false;
        continue;
      }
      if (k.endsWith('__lte')) {
        if (!(String(row[k.slice(0, -5)]) <= String(v))) return false;
        continue;
      }
      if (v == null) continue;
      if (typeof v === 'object' && v !== null) {
        if ('eq' in v) { if (row[k] !== v.eq) return false; continue; }
        if ('neq' in v) { if (row[k] === v.neq) return false; continue; }
        if ('ilike' in v) {
          if (!String(row[k] || '').toLowerCase().includes(String(v.ilike).toLowerCase())) return false;
          continue;
        }
        if ('in' in v) { if (!v.in.includes(row[k])) return false; continue; }
        if ('is' in v) {
          if (v.is === null) { if (row[k] != null) return false; continue; }
          if (row[k] !== v.is) return false;
          continue;
        }
        if ('gt' in v) {
          if (!(String(row[k]) > String(v.gt))) return false;
          continue;
        }
        if ('gte' in v) {
          if (!(String(row[k]) >= String(v.gte))) return false;
          continue;
        }
        if ('lte' in v) {
          if (!(String(row[k]) <= String(v.lte))) return false;
          continue;
        }
        if ('not' in v) { if (row[k] === v.not) return false; continue; }
      }
      if (row[k] !== v) return false;
    }
    return true;
  }

  function project(row, cols) {
    if (!cols || cols === '*') return { ...row };
    const out = {};
    cols.split(',').map(s => s.trim()).filter(Boolean).forEach(c => { out[c] = row[c]; });
    return out;
  }

  function build(table) {
    const state = { table, filters: {}, cols: '*', order: [], limit: null, range: null };
    function snapshot() {
      let data = tableRows(state.table).filter(r => match(r, state.filters)).map(r => project(r, state.cols));
      if (state.order.length) {
        data = [...data].sort((a, b) => {
          for (const [col, opts] of state.order) {
            if (a[col] < b[col]) return opts && opts.ascending === false ? 1 : -1;
            if (a[col] > b[col]) return opts && opts.ascending === false ? -1 : 1;
          }
          return 0;
        });
      }
      if (state.limit != null) data = data.slice(0, state.limit);
      if (state.range) data = data.slice(state.range[0], state.range[1] + 1);
      return data;
    }
    const q = {
      select(cols) { state.cols = cols || '*'; return q; },
      eq(col, val) { state.filters[col] = { eq: val }; return q; },
      gte(col, val) { state.filters[`${col}__gte`] = val; return q; },
      lte(col, val) { state.filters[`${col}__lte`] = val; return q; },
      neq(col, val) { state.filters[col] = { neq: val }; return q; },
      ilike(col, val) { state.filters[col] = { ilike: val }; return q; },
      in(col, vals) { state.filters[col] = { in: vals }; return q; },
      is(col, val) { state.filters[col] = { is: val }; return q; },
      gt(col, val) { state.filters[col] = { gt: val }; return q; },
      not(col, val) { state.filters[col] = { not: val }; return q; },
      order(col, opts) { state.order.push([col, opts || {}]); return q; },
      limit(n) { state.limit = n; return q; },
      range(start, end) { state.range = [start, end]; return q; },
      maybeSingle() { return Promise.resolve({ data: snapshot()[0] || null, error: null }); },
      single() { return Promise.resolve({ data: snapshot()[0] || null, error: null }); },
      then(resolve, reject) { return Promise.resolve({ data: snapshot(), error: null, count: snapshot().length }).then(resolve, reject); },
    };
    return q;
  }

  const client = {
    from(table) {
      return {
        select(cols) { return build(table).select(cols); },
        insert(rows) {
          const arr = Array.isArray(rows) ? rows : [rows];
          const target = tableRows(table);
          const sourceImportDuplicate = ['daily_expenses', 'historical_stock_entries', 'historical_production_entries', 'historical_sales_entries', 'historical_trip_entries'].includes(table) && arr.some(row =>
            row.import_source_key && target.some(existing => existing.import_source_key === row.import_source_key));
          if (sourceImportDuplicate) {
            const errorResult = { data: null, error: { code: '23505', message: 'duplicate import source row' } };
            return {
              select() {
                const result = Promise.resolve(errorResult);
                result.single = () => Promise.resolve(errorResult);
                result.maybeSingle = result.single;
                return result;
              },
              then(resolve) { return Promise.resolve(errorResult).then(resolve); },
            };
          }
          arr.forEach(r => {
            nextId[table] = (nextId[table] || 0) + 1;
            if (r.id == null) {
              r.id = ['attendance_logbook', 'record_imports'].includes(table)
                ? `test-${table}-${nextId[table]}`
                : nextId[table];
            }
            target.push({ ...r });
          });
          return {
            select(cols) {
              const result = Promise.resolve({ data: arr.map(r => project(r, cols || '*')), error: null });
              result.maybeSingle = () => Promise.resolve({
                data: arr.map(r => project(r, cols || '*'))[0] || null,
                error: null,
              });
              result.single = result.maybeSingle;
              return result;
            },
            then(resolve) { return Promise.resolve({ data: arr, error: null }).then(resolve); },
          };
        },
        update(patch) {
          let filters = {};
          function apply(cols) {
            const changed = tableRows(table).filter(r => match(r, filters));
            changed.forEach(r => Object.assign(r, patch));
            return changed.map(r => project(r, cols || '*'));
          }
          const builder = {
            eq(col, val) { filters[col] = { eq: val }; return builder; },
            select(cols) {
              return Promise.resolve({ data: apply(cols), error: null });
            },
            then(resolve) {
              return Promise.resolve({ data: apply('*'), error: null }).then(resolve);
            },
          };
          return builder;
        },
        upsert(row, opts) {
          const target = tableRows(table);
          if (table === 'records' && opts && opts.onConflict) {
            const key = opts.onConflict;
            const idx = target.findIndex(r => r[key] === row[key]);
            if (idx >= 0) target[idx] = { ...target[idx], ...row };
            else target.push({ ...row });
          } else {
            target.push({ ...row });
          }
          return {
            select() { return Promise.resolve({ data: [project(row, '*')], error: null }); },
            then(resolve) { return Promise.resolve({ data: [project(row, '*')], error: null }).then(resolve); },
          };
        },
        delete() {
          let filters = {};
          const builder = {
            eq(col, val) { filters[col] = { eq: val }; return builder; },
            then(resolve) {
              const target = tableRows(table);
              for (let i = target.length - 1; i >= 0; i--) if (match(target[i], filters)) target.splice(i, 1);
              return Promise.resolve({ data: null, error: null }).then(resolve);
            },
          };
          return builder;
        },
      };
    },
    _tables: tables,
  };
  return client;
}

function withFakeClient(fake, fn) {
  svc.setServiceClientOverride(fake);
  return Promise.resolve(fn()).finally(() => { svc.clearOverrides(); });
}

function listen(app) {
  return new Promise(resolve => { const server = app.listen(0, () => resolve(server)); });
}

async function withServer(app, fn) {
  const server = await listen(app);
  const port = server.address().port;
  try { return await fn(port); } finally { await new Promise(r => server.close(r)); }
}

function makeWorkbookBuffer(bookType) {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Production Day', 'Made Units', 'Sold Units', 'Damaged Units', 'Shift Remarks'],
    [new Date(Date.UTC(2026, 5, 15)), 100, 80, 2, 'June entry'],
    [new Date(Date.UTC(2026, 6, 20)), 90, 65, 1, 'July entry'],
  ]);
  sheet.A2.z = 'dd/mm/yyyy';
  sheet.A3.z = 'dd/mm/yyyy';
  XLSX.utils.book_append_sheet(workbook, sheet, 'Past Production');
  return XLSX.write(workbook, { type: 'buffer', bookType });
}

function makeExpenseWorkbookBuffer() {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Expenditure Tracking'],
    [null, null, null, null, new Date(Date.UTC(2026, 6, 1))],
    ['Date', 'Description', 'Qty', 'Unit Cost', 'Total (Le)'],
    [new Date(Date.UTC(2026, 5, 29)), 'Diesel for BAI 593', 51, 35, 1785],
    [new Date(Date.UTC(2026, 5, 30)), '10Kl water', 1, 2000, 2000],
    [new Date(Date.UTC(2026, 5, 30)), null, null, null, 0],
    [new Date(Date.UTC(2026, 6, 1)), null, 1, null, 0],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Expense');
  const fuel = XLSX.utils.aoa_to_sheet([
    ['Fuel Expenditure Tracking'],
    ['Date', 'Description', 'Odometer Before', 'Odometer After', 'km', 'Qty', 'Unit Cost', 'Total (Le)'],
    [new Date(Date.UTC(2026, 5, 30)), 'BAI 593', 231939, 232247, 308, 51, 35, 1785],
    [new Date(Date.UTC(2026, 6, 4)), null, 232247, 232542, 295, 45, 35, 1575],
    [new Date(Date.UTC(2026, 6, 11)), null, 232542, null, -232542, 47, null, 0],
  ]);
  XLSX.utils.book_append_sheet(workbook, fuel, 'BAI 593');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function workbookForm(buffer, filename) {
  const form = new FormData();
  form.append('workbook', new Blob([buffer]), filename);
  return form;
}

// ----------------------------- tests -----------------------------

test('health endpoint responds ok', async () => {
  const app = require('./index');
  await withServer(app, async port => {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
  });
});

test('GET /api/records without token returns 401', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/records`);
      assert.equal(res.status, 401);
    });
  });
});

test('GET /api/admin/analytics is admin-only and aggregates employee sales', async () => {
  const hash = await bcrypt.hash('password123', 4);
  const fake = makeFakeDb([
    { id: 1, username: 'Admin', role: 'admin', password_hash: hash, password_algo: 'bcrypt' },
    { id: 2, username: 'Musa', role: 'employee', password_hash: hash, password_algo: 'bcrypt' },
  ], [
    { date: '2026-12-18', produced: 100, sold: 80, issues: 2, revenue: 800, recorded_by: 2 },
    { date: '2026-12-17', produced: 50, sold: 40, issues: 1, revenue: 400, recorded_by: null },
  ]);
  fake._tables.distribution_trips.push({
    work_date: '2026-12-18', driver_name: 'Musa', bundles_sold: 5, bundles_returned: 1,
    revenue: 50, amount_collected: 40, outstanding_balance: 10,
  });
  fake._tables.daily_expenses.push({ work_date: '2026-12-18', category: 'Fuel', amount: 25, responsible_person: 'Musa' });
  fake._tables.attendance_sessions.push({
    employee_name: 'Musa', position: 'Driver', work_date: '2026-12-18',
    clock_in_at: '2026-12-18T08:00:00.000Z', clock_out_at: '2026-12-18T16:00:00.000Z',
    working_minutes: 480,
  });
  const adminToken = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const employeeToken = await signToken({ id: 2, username: 'Musa', role: 'employee' });
  const app = require('./index');

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const forbidden = await fetch(`http://127.0.0.1:${port}/api/admin/analytics?from=2026-12-01&to=2026-12-31`, {
        headers: { Authorization: `Bearer ${employeeToken}` },
      });
      assert.equal(forbidden.status, 403);

      const response = await fetch(`http://127.0.0.1:${port}/api/admin/analytics?from=2026-12-18&to=2026-12-18`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.totals.bundles_sold, 80);
      assert.equal(data.totals.sales_revenue, 800);
      assert.equal(data.totals.distribution_revenue, 50);
      assert.equal(data.totals.expenses, 25);
      assert.equal(data.employees.find(user => user.username === 'Musa').bundles_sold, 80);
      assert.equal(data.employees.find(user => user.username === 'Musa').working_minutes, 480);
      assert.equal(data.drivers[0].name, 'Musa');
      assert.equal(data.totals.unattributed_entries, 0);
    });
  });
});

test('GET /api/admin/reports includes complete records from both selected boundary dates', async () => {
  const fake = makeFakeDb([
    { id: 1, username: 'Admin', role: 'admin', password_hash: 'unused', password_algo: 'bcrypt' },
  ], [
    { date: '2026-12-09', produced: 900, sold: 900, issues: 0, revenue: 9000 },
    { date: '2026-12-10', produced: 100, sold: 80, issues: 2, revenue: 800, notes: 'From boundary' },
    { date: '2026-12-20', produced: 50, sold: 40, issues: 1, revenue: 400, notes: 'To boundary' },
    { date: '2026-12-21', produced: 700, sold: 700, issues: 0, revenue: 7000 },
  ]);
  fake._tables.distribution_trips.push({
    work_date: '2026-12-20', vehicle_registration: 'KA-123', driver_name: 'Musa',
    bundles_loaded: 20, bundles_sold: 15, bundles_returned: 5, revenue: 150,
  });
  fake._tables.daily_expenses.push({ work_date: '2026-12-20', category: 'Fuel', description: 'Trip fuel', amount: 25 });
  fake._tables.attendance_sessions.push({
    employee_name: 'Musa', position: 'Driver', work_date: '2026-12-20',
    clock_in_at: '2026-12-20T08:00:00.000Z', clock_out_at: '2026-12-20T16:00:00.000Z', working_minutes: 480,
  });
  fake._tables.historical_stock_entries.push(
    { work_date: '2026-12-09', entry_data: { item: 'Outside range', quantity_in: 100 } },
    { work_date: '2026-12-10', entry_data: { item: 'Roll Sachet', quantity_in: 25, quantity_used: 2, total_cost: 2160 } },
  );
  fake._tables.historical_production_entries.push({
    work_date: '2026-12-20', entry_data: { quantity: 50, supply_to_sales: 40 },
  });
  fake._tables.historical_sales_entries.push({
    work_date: '2026-12-20', entry_data: { b_sales: 4260, total_amount: 4300 },
  });
  fake._tables.historical_trip_entries.push({
    work_date: '2026-12-20', entry_data: { bundles_per_day: 480, total_revenue: 4800 },
  });
  const adminToken = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const app = require('./index');

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const response = await fetch(`http://127.0.0.1:${port}/api/admin/reports?from=2026-12-10&to=2026-12-20`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(response.status, 200);
      const report = await response.json();
      assert.deepEqual(report.records.map(row => row.date), ['2026-12-10', '2026-12-20']);
      assert.equal(report.totals.bundles_produced, 150);
      assert.equal(report.totals.distribution_trips, 1);
      assert.equal(report.totals.bundles_returned, 5);
      assert.equal(report.totals.fuel_expenses, 25);
      assert.equal(report.stock_entries.length, 1);
      assert.equal(report.totals.stock_quantity_in, 25);
      assert.equal(report.totals.stock_total_cost, 2160);
      assert.equal(report.production_entries.length, 1);
      assert.equal(report.totals.production_sheet_quantity, 50);
      assert.equal(report.sales_entries.length, 1);
      assert.equal(report.totals.sales_sheet_amount, 4260);
      assert.equal(report.trip_system_entries.length, 1);
      assert.equal(report.totals.trip_system_bundles, 480);
      assert.equal(report.sessions[0].working_hours, 8);
      assert.equal(report.from, '2026-12-10');
      assert.equal(report.to, '2026-12-20');
    });
  });
});

test('employees can use existing date-range reports but still cannot access admin analytics', async () => {
  const fake = makeFakeDb([], [
    { date: '2026-12-18', produced: 100, sold: 80, issues: 2, revenue: 800 },
  ]);
  const employeeToken = await signToken({ id: 2, username: 'Musa', role: 'employee' });
  const app = require('./index');

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const headers = { Authorization: `Bearer ${employeeToken}` };
      const report = await fetch(`http://127.0.0.1:${port}/api/admin/reports?from=2026-12-18&to=2026-12-18`, { headers });
      assert.equal(report.status, 200);
      assert.equal((await report.json()).records.length, 1);

      const analytics = await fetch(`http://127.0.0.1:${port}/api/admin/analytics?from=2026-12-18&to=2026-12-18`, { headers });
      assert.equal(analytics.status, 403);
    });
  });
});

test('GET /api/admin/reports reads report rows beyond the database page limit', async () => {
  const records = Array.from({ length: 1001 }, () => ({
    date: '2026-12-20', produced: 1, sold: 1, issues: 0, revenue: 10,
  }));
  const fake = makeFakeDb([
    { id: 1, username: 'Admin', role: 'admin', password_hash: 'unused', password_algo: 'bcrypt' },
  ], records);
  const adminToken = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const app = require('./index');

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const response = await fetch(`http://127.0.0.1:${port}/api/admin/reports?from=2026-12-20&to=2026-12-20`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(response.status, 200);
      const report = await response.json();
      assert.equal(report.records.length, 1001);
      assert.equal(report.totals.bundles_produced, 1001);
    });
  });
});

test('POST /api/auth issues a JWT for a valid bcrypt user', async () => {
  const hash = await bcrypt.hash('bangs001', 4);
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee', password_hash: hash, password_algo: 'bcrypt' }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Musa', password: 'bangs001' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.token && body.token.length > 20);
      assert.equal(body.user.username, 'Musa');
      assert.equal(body.user.role, 'employee');
      assert.equal('password' in body.user, false);
      assert.equal('password_hash' in body.user, false);
    });
  });
});

test('POST /api/auth rejects an unmigrated plaintext-password user', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee', password: 'bangs001', password_algo: 'plain' }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Musa', password: 'bangs001' }),
      });
      assert.equal(res.status, 401);
    });
  });
});

test('POST /api/auth/register is disabled for non-admins', async () => {
  const fake = makeFakeDb([]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'NewUser', password: 'newpass123' }),
      });
      assert.equal(res.status, 403);
      assert.match((await res.json()).error, /Self-registration is disabled/);
      assert.equal(fake._tables.users.length, 0);
    });
  });
});

test('POST /api/auth rejects wrong password', async () => {
  const hash = await bcrypt.hash('rightpw', 4);
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee', password_hash: hash, password_algo: 'bcrypt' }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Musa', password: 'wrong' }),
      });
      assert.equal(res.status, 401);
    });
  });
});

test('POST /api/auth with missing fields returns 400', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(res.status, 400);
    });
  });
});

test('GET /api/auth/me returns the authenticated user', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 7, username: 'Musa', role: 'employee' });
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.user.id, 7);
      assert.equal(body.user.role, 'employee');
    });
  });
});

test('GET /api/auth/me rejects an expired token', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const { SignJWT } = require('jose');
      const secret = new TextEncoder().encode(process.env.JWT_SECRET);
      const expired = await new SignJWT({ username: 'x', role: 'employee' })
        .setProtectedHeader({ alg: 'HS256' }).setSubject('1')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(secret);
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${expired}` },
      });
      assert.equal(res.status, 401);
    });
  });
});

test('DELETE /api/records/:date is admin-only (employee gets 403)', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 1, username: 'Musa', role: 'employee' });
      const res = await fetch(`http://127.0.0.1:${port}/api/records/2026-08-13`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 403);
    });
  });
});

test('DELETE /api/records/:date as admin removes the record', async () => {
  const fake = makeFakeDb([], [{ date: '2026-08-13', produced: 10, sold: 5, issues: 1, revenue: 50 }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/records/2026-08-13`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      assert.equal(fake._tables.records.length, 0);
    });
  });
});

test('POST /api/records computes revenue from cached unit_price', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    // settings table starts at 10
    const token = await signToken({ id: 1, username: 'Musa', role: 'employee' });
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/records`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ date: '2026-08-13', produced: 100, sold: 25, issues: 0 }),
      });
      assert.equal(res.status, 200);
      // revenue = 25 * 10 = 250
      const rec = fake._tables.records[0];
      assert.equal(rec.revenue, 250);
      assert.equal(rec.recorded_by, 1);
    });
  });
});

test('employee can edit an existing daily record without replacing untouched fields', async () => {
  const record = {
    date: '2026-08-13', produced: 100, sold: 25, issues: 2, notes: 'Keep this note',
    revenue: 250, recorded_by: 3,
  };
  const fake = makeFakeDb([], [record]);
  const token = await signToken({ id: 1, username: 'Musa', role: 'employee' });
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const read = await fetch(`http://127.0.0.1:${port}/api/records/2026-08-13`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(read.status, 200);
      assert.equal((await read.json()).notes, 'Keep this note');

      const response = await fetch(`http://127.0.0.1:${port}/api/records/2026-08-13`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ produced: 120 }),
      });
      assert.equal(response.status, 200);
      assert.equal(fake._tables.records.length, 1);
      assert.equal(fake._tables.records[0].produced, 120);
      assert.equal(fake._tables.records[0].sold, 25);
      assert.equal(fake._tables.records[0].issues, 2);
      assert.equal(fake._tables.records[0].notes, 'Keep this note');
      assert.equal(fake._tables.records[0].revenue, 250);
    });
  });
});

test('historical Excel import maps dates, protects duplicates, and records import history', async () => {
  const fake = makeFakeDb([
    { id: 1, username: 'CEO', role: 'admin' },
    { id: 2, username: 'Manager', role: 'employee' },
    { id: 3, username: 'Employee', role: 'employee' },
  ], [{
    date: '2026-12-18', produced: 50, sold: 40, issues: '1', notes: 'December stays unchanged', revenue: 400,
  }]);
  const adminToken = await signToken({ id: 1, username: 'CEO', role: 'admin' });
  const managerToken = await signToken({ id: 2, username: 'Manager', role: 'employee' });
  const employeeToken = await signToken({ id: 3, username: 'Employee', role: 'employee' });
  const app = require('./index');

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const managerHeaders = { Authorization: `Bearer ${managerToken}` };
      const access = await fetch(`http://127.0.0.1:${port}/api/imports/access`, { headers: managerHeaders });
      assert.deepEqual(await access.json(), { allowed: true, is_admin: false });

      const employeeAccess = await fetch(`http://127.0.0.1:${port}/api/imports/access`, {
        headers: { Authorization: `Bearer ${employeeToken}` },
      });
      assert.deepEqual(await employeeAccess.json(), { allowed: true, is_admin: false });

      const employeeInspect = await fetch(`http://127.0.0.1:${port}/api/imports/inspect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${employeeToken}` },
        body: workbookForm(makeWorkbookBuffer('xlsx'), 'historical-report.xlsx'),
      });
      assert.equal(employeeInspect.status, 200);

      const xlsxInspect = await fetch(`http://127.0.0.1:${port}/api/imports/inspect`, {
        method: 'POST',
        headers: managerHeaders,
        body: workbookForm(makeWorkbookBuffer('xlsx'), 'historical-report.xlsx'),
      });
      assert.equal(xlsxInspect.status, 200);
      const workbook = await xlsxInspect.json();
      assert.deepEqual(workbook.sheets[0].rows[0], [
        'Production Day', 'Made Units', 'Sold Units', 'Damaged Units', 'Shift Remarks',
      ]);
      assert.equal(workbook.sheets[0].rows[1][0], '2026-06-15T00:00:00.000Z');
      assert.equal(workbook.sheets[0].rows[2][0], '2026-07-20T00:00:00.000Z');

      const xlsInspect = await fetch(`http://127.0.0.1:${port}/api/imports/inspect`, {
        method: 'POST',
        headers: managerHeaders,
        body: workbookForm(makeWorkbookBuffer('biff8'), 'historical-report.xls'),
      });
      assert.equal(xlsInspect.status, 200);

      const rows = [
        { row_number: 2, date: '2026-06-15', produced: 100, sold: 80, issues: 2, notes: 'June entry' },
        { row_number: 3, date: '2026-07-20', produced: 90, sold: 65, issues: 1, notes: 'July entry' },
        { row_number: 4, date: '2026-12-18', produced: 10, sold: 5, issues: 0, notes: 'Conflict' },
        { row_number: 5, date: '2026-06-16', produced: 'bad', sold: 2, issues: 0 },
        { row_number: 6, date: '2026-06-17', produced: 2, sold: 1, issues: 0 },
        { row_number: 7, date: '2026-06-17', produced: 3, sold: 2, issues: 0 },
      ];
      const preview = await fetch(`http://127.0.0.1:${port}/api/imports/preview`, {
        method: 'POST',
        headers: { ...managerHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows, notes_mapped: true }),
      });
      assert.equal(preview.status, 200);
      const previewRows = (await preview.json()).rows;
      assert.deepEqual(previewRows.map(row => row.status), [
        'ready', 'ready', 'duplicate_existing', 'needs_attention', 'needs_attention', 'needs_attention',
      ]);

      const replaceForbidden = await fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { ...managerHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'historical-report.xlsx', rows: [rows[0]], notes_mapped: true, duplicate_action: 'replace',
        }),
      });
      assert.equal(replaceForbidden.status, 403);

      const imported = await fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { ...managerHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'historical-report.xlsx', rows, notes_mapped: true, duplicate_action: 'skip',
        }),
      });
      assert.equal(imported.status, 200);
      const importSummary = await imported.json();
      assert.equal(importSummary.records_imported, 2);
      assert.equal(importSummary.records_skipped, 1);
      assert.equal(importSummary.records_attention, 3);
      assert.equal(fake._tables.records.length, 3);
      assert.equal(fake._tables.records.find(record => record.date === '2026-06-15').date, '2026-06-15');
      assert.equal(fake._tables.records.find(record => record.date === '2026-07-20').date, '2026-07-20');
      assert.equal(fake._tables.records.find(record => record.date === '2026-12-18').notes, 'December stays unchanged');

      const retry = await fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { ...managerHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'historical-report.xlsx', rows, notes_mapped: true, duplicate_action: 'skip',
        }),
      });
      assert.equal(retry.status, 200);
      assert.equal((await retry.json()).records_imported, 0);
      assert.equal(fake._tables.records.length, 3);

      const adminReplace = await fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'historical-report.xlsx',
          rows: [{ row_number: 2, date: '2026-06-15', produced: 100, sold: 70, issues: 2 }],
          notes_mapped: false,
          duplicate_action: 'replace',
        }),
      });
      assert.equal(adminReplace.status, 200);
      const replaced = await adminReplace.json();
      assert.equal(replaced.records_replaced, 1);
      const juneRecord = fake._tables.records.find(record => record.date === '2026-06-15');
      assert.equal(juneRecord.sold, 70);
      assert.equal(juneRecord.notes, 'June entry');

      const employeeImport = await fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${employeeToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'employee-history.xlsx',
          rows: [{ row_number: 2, date: '2026-07-21', produced: 70, sold: 60, issues: 1 }],
          notes_mapped: false,
          duplicate_action: 'skip',
        }),
      });
      assert.equal(employeeImport.status, 200);
      assert.equal((await employeeImport.json()).records_imported, 1);
      assert.equal(fake._tables.records.find(record => record.date === '2026-07-21').sold, 60);

      const history = await fetch(`http://127.0.0.1:${port}/api/imports/history`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(history.status, 200);
      assert.equal((await history.json()).length, 4);
      const managerHistory = await fetch(`http://127.0.0.1:${port}/api/imports/history`, {
        headers: managerHeaders,
      });
      assert.equal(managerHistory.status, 403);
    });
  });
});

test('historical expense import preserves ledger dates, flags incomplete rows, and is retry-safe', async () => {
  const fake = makeFakeDb([
    { id: 2, username: 'Manager', role: 'employee' },
  ]);
  const managerToken = await signToken({ id: 2, username: 'Manager', role: 'employee' });
  const app = require('./index');
  fake._tables.daily_expenses.push({
    work_date: '2026-12-18', category: 'Fuel', description: 'Existing December fuel',
    amount: 350, created_by: 2, import_source_key: null,
  });

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const headers = { Authorization: `Bearer ${managerToken}` };
      const inspected = await fetch(`http://127.0.0.1:${port}/api/imports/inspect`, {
        method: 'POST',
        headers,
        body: workbookForm(makeExpenseWorkbookBuffer(), 'KAIZEMA Daily Diary - June - July.xlsx'),
      });
      assert.equal(inspected.status, 200);
      const workbook = await inspected.json();
      assert.deepEqual(workbook.sheets.map(sheet => sheet.name), ['Expense', 'BAI 593']);
      assert.equal(workbook.workbook_key.length, 64);
      assert.deepEqual(workbook.sheets[0].rows[2].slice(0, 5), [
        'Date', 'Description', 'Qty', 'Unit Cost', 'Total (Le)',
      ]);
      assert.equal(workbook.sheets[1].rows[4][5], 47);

      const rows = [
        {
          row_number: 4, date: '2026-06-29', description: 'Diesel for BAI 593',
          amount: 1785, category: 'Fuel', sheet_name: 'Expense',
        },
        {
          row_number: 5, date: '2026-06-30', description: '10Kl water', amount: 2000,
          category: 'Water supply', sheet_name: 'Expense',
        },
        {
          row_number: 6, date: '2026-06-30', description: '', amount: 0,
          category: 'Other expenses', sheet_name: 'Expense',
        },
        {
          row_number: 7, date: '2026-07-01', description: '', amount: 0,
          category: 'Other expenses', has_other_data: true, sheet_name: 'Expense',
        },
      ];
      const preview = await fetch(`http://127.0.0.1:${port}/api/imports/preview`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_type: 'daily_expenses',
          rows,
          workbook_key: workbook.workbook_key,
          source_sheet: 'Expense',
        }),
      });
      assert.equal(preview.status, 200);
      assert.deepEqual((await preview.json()).rows.map(row => row.status), [
        'ready', 'ready', 'empty', 'needs_attention',
      ]);
      const fuelPreview = await fetch(`http://127.0.0.1:${port}/api/imports/preview`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_type: 'daily_expenses',
          rows: [{
            row_number: 5, date: '2026-07-11', description: '', amount: 0,
            category: 'Fuel', has_other_data: true,
          }],
          workbook_key: workbook.workbook_key,
          source_sheet: 'BAI 593',
        }),
      });
      assert.equal(fuelPreview.status, 200);
      const incompleteFuelRow = (await fuelPreview.json()).rows[0];
      assert.equal(incompleteFuelRow.status, 'needs_attention');
      assert.ok(incompleteFuelRow.validation_issues.includes('Missing expense description'));
      assert.ok(incompleteFuelRow.validation_issues.includes('Expense amount is zero while other row values are present'));

      const execute = async () => fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_type: 'daily_expenses',
          filename: 'KAIZEMA Daily Diary - June - July.xlsx',
          rows,
          workbook_key: workbook.workbook_key,
          source_sheet: 'Expense',
          duplicate_action: 'skip',
        }),
      });
      const imported = await execute();
      assert.equal(imported.status, 200);
      const importedSummary = await imported.json();
      assert.deepEqual({
        records_imported: importedSummary.records_imported,
        records_replaced: importedSummary.records_replaced,
        records_skipped: importedSummary.records_skipped,
        records_attention: importedSummary.records_attention,
      }, {
        records_imported: 2,
        records_replaced: 0,
        records_skipped: 1,
        records_attention: 1,
      });
      assert.equal(fake._tables.daily_expenses.length, 3);
      assert.equal(fake._tables.daily_expenses[1].work_date, '2026-06-29');
      assert.equal(fake._tables.daily_expenses[1].amount, 1785);
      assert.equal(fake._tables.daily_expenses[2].work_date, '2026-06-30');
      assert.equal(fake._tables.daily_expenses[2].amount, 2000);
      assert.equal(fake._tables.daily_expenses[0].work_date, '2026-12-18');
      assert.equal(fake._tables.daily_expenses[0].description, 'Existing December fuel');
      assert.equal(fake._tables.daily_expenses[0].import_source_key, null);
      assert.match(fake._tables.daily_expenses[1].import_source_key, /^[a-f0-9]{64}$/);

      const retried = await execute();
      assert.equal(retried.status, 200);
      assert.equal((await retried.json()).records_imported, 0);
      assert.equal(fake._tables.daily_expenses.length, 3);

      const history = await fetch(`http://127.0.0.1:${port}/api/imports/history`, { headers });
      assert.equal(history.status, 403);
      const adminHistory = await fetch(`http://127.0.0.1:${port}/api/imports/history`, {
        headers: { Authorization: `Bearer ${await signToken({ id: 1, username: 'CEO', role: 'admin' })}` },
      });
      assert.equal(adminHistory.status, 200);
      const historyRows = await adminHistory.json();
      assert.equal(historyRows[0].import_type, 'daily_expenses');
      assert.equal(historyRows[0].records_imported, 2);
    });
  });
});

test('historical operational worksheet imports preserve source rows and safely skip retries', async () => {
  const fake = makeFakeDb([
    { id: 2, username: 'Manager', role: 'employee' },
  ], [
    { date: '2026-12-18', produced: 10, sold: 5, issues: '0', notes: 'Keep December' },
  ]);
  const managerToken = await signToken({ id: 2, username: 'Manager', role: 'employee' });
  const app = require('./index');
  const workbookKey = 'a'.repeat(64);
  const imports = [
    {
      type: 'stock',
      sheet: 'Stock',
      rows: [
        { row_number: 4, date: '2026-11-02', fields: { item: 'Roll Sachet', quantity_in: 25, unit_cost: 'bad' } },
        { row_number: 5, date: '2026-11-02', fields: { item: 'Outer', quantity_in: 15, quantity_used: 2, used_date: '2026-11-02', balance: 13, unit_cost: 800, total_cost: 1600 } },
        { row_number: 6, date: '2026-11-02', fields: { item: 'Diesel for genset', quantity_used: 25, used_date: '1900-11-02' } },
      ],
      table: 'historical_stock_entries',
    },
    {
      type: 'production',
      sheet: 'Production',
      rows: [
        { row_number: 4, date: '2026-11-02', fields: { description: 'Total production', quantity: 750, total: 750, supply_to_sales: 480, balance: 270 } },
        { row_number: 5, date: '2026-11-02', fields: { description: 'Additional row', quantity: 0, total: 750, supply_to_sales: 0, balance: 270 } },
      ],
      table: 'historical_production_entries',
    },
    {
      type: 'sales',
      sheet: 'Sales',
      rows: [
        { row_number: 5, date: '2026-11-02', fields: { description: 'Production', supply: 480, total_amount: 4800, food_toll_gate: 40, b_sales: 4760 } },
        { row_number: 6, date: '2026-11-02', fields: { description: 'No numeric values' } },
      ],
      table: 'historical_sales_entries',
    },
    {
      type: 'trip_system',
      sheet: 'Trip System',
      rows: [
        { row_number: 3, date: '2026-11-02', fields: { bundles_per_day: 480, total_revenue: 4800, total_profit: -713.395 } },
      ],
      table: 'historical_trip_entries',
    },
  ];

  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const headers = { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' };
      for (const entry of imports) {
        const requestBody = {
          data_type: entry.type,
          workbook_key: workbookKey,
          source_sheet: entry.sheet,
          rows: entry.rows,
        };
        const preview = await fetch(`http://127.0.0.1:${port}/api/imports/preview`, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
        });
        assert.equal(preview.status, 200);
        const previewRows = (await preview.json()).rows;
        if (entry.type === 'stock') {
          assert.deepEqual(previewRows.map(row => row.status), ['needs_attention', 'ready', 'needs_attention']);
          assert.match(previewRows[0].validation_issues[0], /Invalid numerical value/);
          assert.ok(previewRows[2].validation_issues.some(issue => issue.includes('verify the source date')));
        } else if (entry.type === 'sales') {
          assert.deepEqual(previewRows.map(row => row.status), ['ready', 'needs_attention']);
        } else {
          assert.ok(previewRows.every(row => row.status === 'ready'));
        }

        const executeBody = {
          ...requestBody,
          filename: 'Kaizema_Sales-Nov-1.xlsx',
          duplicate_action: 'skip',
        };
        const execute = () => fetch(`http://127.0.0.1:${port}/api/imports/execute`, {
          method: 'POST',
          headers,
          body: JSON.stringify(executeBody),
        });
        const saved = await execute();
        assert.equal(saved.status, 200);
        const summary = await saved.json();
        assert.equal(summary.records_imported, entry.type === 'production' ? 2 : 1);
        assert.equal(summary.records_attention, entry.type === 'stock' ? 2 : entry.type === 'sales' ? 1 : 0);
        assert.ok(fake._tables[entry.table].every(row => row.work_date === '2026-11-02'));

        const retried = await execute();
        assert.equal(retried.status, 200);
        assert.equal((await retried.json()).records_imported, 0);
      }

      assert.equal(fake._tables.historical_production_entries.length, 2);
      assert.equal(fake._tables.historical_stock_entries[0].entry_data.total_cost, 1600);
      assert.equal(fake._tables.historical_stock_entries[0].entry_data.used_date, '2026-11-02');
      assert.equal(fake._tables.historical_trip_entries[0].entry_data.total_profit, -713.395);
      assert.equal(fake._tables.records[0].date, '2026-12-18');
      assert.equal(fake._tables.records[0].notes, 'Keep December');
      assert.deepEqual(fake._tables.record_imports.map(row => row.import_type), [
        'stock', 'stock', 'production', 'production', 'sales', 'sales', 'trip_system', 'trip_system',
      ]);
    });
  });
});

test('GET /api/settings is public and returns unit_price', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/settings`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(typeof body.unit_price, 'number');
      assert.equal(body.unit_price, 10);
    });
  });
});

test('PUT /api/settings as employee returns 403', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 1, username: 'Musa', role: 'employee' });
      const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ unit_price: 12 }),
      });
      assert.equal(res.status, 403);
    });
  });
});

test('PUT /api/settings as admin updates and re-GET returns new value', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const put = await fetch(`http://127.0.0.1:${port}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ unit_price: 12 }),
      });
      assert.equal(put.status, 200);
      const get = await fetch(`http://127.0.0.1:${port}/api/settings`);
      const body = await get.json();
      assert.equal(body.unit_price, 12);
    });
  });
});

test('PUT /api/settings with bad price returns 400', async () => {
  const fake = makeFakeDb();
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ unit_price: -1 }),
      });
      assert.equal(res.status, 400);
    });
  });
});

test('POST /api/auth/reset endpoints are unavailable', async () => {
  const app = require('./index');
  await withServer(app, async port => {
    for (const endpoint of ['/api/auth/forgot', '/api/auth/reset']) {
      const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(response.status, 404);
    }
  });
});

test('GET /api/users does not include password or password_hash', async () => {
  const fake = makeFakeDb([
    { id: 1, username: 'Musa', role: 'employee', password_hash: 'h', password_algo: 'bcrypt' },
    { id: 2, username: 'Hakeem', role: 'admin', password_hash: 'h', password_algo: 'bcrypt' },
  ]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/users`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      for (const u of body) {
        assert.equal('password' in u, false);
        assert.equal('password_hash' in u, false);
        assert.equal(typeof u.username, 'string');
        assert.equal(typeof u.role, 'string');
      }
    });
  });
});

test('DELETE /api/users/:id blocks deleting the last admin', async () => {
  const fake = makeFakeDb([
    { id: 1, username: 'Musa', role: 'employee', password_hash: 'h', password_algo: 'bcrypt' },
    { id: 2, username: 'Hakeem', role: 'admin', password_hash: 'h', password_algo: 'bcrypt' },
  ]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/users/2`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 400);
      // user still present
      assert.equal(fake._tables.users.length, 2);
    });
  });
});

test('POST /api/users rejects duplicate username', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee', password_hash: 'h', password_algo: 'bcrypt' }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username: 'musa', password: 'password123', role: 'employee' }),
      });
      assert.equal(res.status, 400);
    });
  });
});

test('POST /api/users creates a user with hashed password', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee', password_hash: 'h', password_algo: 'bcrypt' }]);
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const token = await signToken({ id: 2, username: 'Hakeem', role: 'admin' });
      const res = await fetch(`http://127.0.0.1:${port}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username: 'NewUser', password: 'password123', role: 'employee' }),
      });
      assert.equal(res.status, 200);
      const created = fake._tables.users.find(u => u.username === 'NewUser');
      assert.ok(created, 'user inserted');
      assert.notEqual(created.password_hash, 'password123');
      assert.ok(created.password_hash.startsWith('$2'));
      assert.equal(created.password_algo, 'bcrypt');
    });
  });
});

test('POST /api/operations/trips calculates distribution totals', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Admin', role: 'admin', password_hash: 'h', password_algo: 'bcrypt' }]);
  const token = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/operations/trips`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          work_date: '2026-12-18', vehicle_registration: 'KA-100', driver_name: 'John',
          destination: 'Freetown', bundles_sold: 20, bundles_returned: 5,
          selling_price: 10, amount_collected: 150,
        }),
      });
      assert.equal(res.status, 201);
      const trip = fake._tables.distribution_trips[0];
      assert.equal(trip.trip_number, 1);
      assert.equal(trip.bundles_loaded, 25);
      assert.equal(trip.revenue, 200);
      assert.equal(trip.outstanding_balance, 50);
    });
  });
});

test('POST /api/operations/expenses stores and aggregates expenses', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Admin', role: 'admin', password_hash: 'h', password_algo: 'bcrypt' }]);
  const token = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const res = await fetch(`http://127.0.0.1:${port}/api/operations/expenses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ work_date: '2026-12-18', category: 'Fuel', amount: 75, description: 'Truck fuel' }),
      });
      assert.equal(res.status, 201);
      const summary = await fetch(`http://127.0.0.1:${port}/api/operations/2026-12-18`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(summary.status, 200);
      const data = await summary.json();
      assert.equal(data.summary.expenses, 75);
      assert.equal(data.summary.fuel_expenses, 75);
    });
  });
});

test('attendance clock-in and clock-out create a timed session', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Admin', role: 'admin', password_hash: 'h', password_algo: 'bcrypt' }]);
  const token = await signToken({ id: 1, username: 'Admin', role: 'admin' });
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
      const clockIn = await fetch(`http://127.0.0.1:${port}/api/operations/attendance/clock-in`, {
        method: 'POST', headers,
        body: JSON.stringify({ work_date: '2026-12-18', employee_name: 'Jane', position: 'Operator' }),
      });
      assert.equal(clockIn.status, 201);
      assert.equal(fake._tables.attendance_events[0].event_type, 'clock_in');

      const clockOut = await fetch(`http://127.0.0.1:${port}/api/operations/attendance/clock-out`, {
        method: 'POST', headers,
        body: JSON.stringify({ work_date: '2026-12-18', employee_name: 'Jane' }),
      });
      assert.equal(clockOut.status, 200);
      assert.equal(fake._tables.attendance_events[1].event_type, 'clock_out');
      assert.notEqual(fake._tables.attendance_sessions[0].clock_out_at, null);
    });
  });
});

test('attendance logbook supports retrospective entry, duplicate prevention, and correction', async () => {
  const fake = makeFakeDb([{ id: 1, username: 'Musa', role: 'employee' }]);
  const token = await signToken({ id: 1, username: 'Musa', role: 'employee' });
  const app = require('./index');
  await withFakeClient(fake, async () => {
    await withServer(app, async port => {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
      const entry = {
        work_date: '2026-12-18', employee_name: 'Jane Doe', position: 'Operator',
        clock_in_time: '08:00', clock_out_time: '16:00',
      };
      const created = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook`, {
        method: 'POST', headers, body: JSON.stringify(entry),
      });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.data.attendance_status, 'present');

      const duplicate = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook`, {
        method: 'POST', headers,
        body: JSON.stringify({ ...entry, employee_name: 'jane doe' }),
      });
      assert.equal(duplicate.status, 409);

      const invalid = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook`, {
        method: 'POST', headers,
        body: JSON.stringify({ ...entry, clock_out_time: '07:59' }),
      });
      assert.equal(invalid.status, 400);

      const secondEntry = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook`, {
        method: 'POST', headers,
        body: JSON.stringify({
          work_date: '2026-12-18', employee_name: 'Charlie', position: 'Manager',
          clock_in_time: '09:00', clock_out_time: '17:00',
        }),
      });
      assert.equal(secondEntry.status, 201);

      const corrected = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook/${createdBody.data.id}`, {
        method: 'PUT', headers, body: JSON.stringify({ clock_out_time: '16:30' }),
      });
      assert.equal(corrected.status, 200);
      assert.equal(fake._tables.attendance_logbook.length, 2);
      assert.equal(fake._tables.attendance_logbook[0].clock_in_time, '08:00');
      assert.equal(fake._tables.attendance_logbook[0].clock_out_time, '16:30');

      const history = await fetch(`http://127.0.0.1:${port}/api/operations/attendance-logbook/2026-12-18`, {
        headers,
      });
      assert.equal(history.status, 200);
      assert.equal((await history.json()).length, 2);
    });
  });
});

test('hash migration is idempotent', async () => {
  const fake = makeFakeDb([
    { id: 1, username: 'Musa', role: 'employee', password: 'bangs001', password_algo: 'plain' },
    { id: 2, username: 'Hakeem', role: 'admin', password: 'keem001', password_algo: 'plain' },
  ]);
  const r1 = await runMigrations(fake);
  assert.equal(r1.migrated, 2);
  for (const u of fake._tables.users) {
    assert.equal(u.password_algo, 'bcrypt');
    assert.ok(u.password_hash && u.password_hash.startsWith('$2'));
    assert.equal(u.password, null);
  }
  const r2 = await runMigrations(fake);
  assert.equal(r2.migrated, 0);
});

test('signToken / verifyToken roundtrip works', async () => {
  const token = await signToken({ id: 42, username: 'X', role: 'employee' });
  const payload = await verifyToken(token);
  assert.equal(payload.id, 42);
  assert.equal(payload.username, 'X');
  assert.equal(payload.role, 'employee');
});