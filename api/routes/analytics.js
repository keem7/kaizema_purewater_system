const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getServiceClient } = require('../middleware/serviceClient');
const { getUnitPrice } = require('../middleware/settings');

const router = express.Router();
const REPORT_PAGE_SIZE = 1000;

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function addTo(map, key, initial, update) {
  if (!map.has(key)) map.set(key, initial);
  update(map.get(key));
}

function getReportRange(query) {
  const { from, to } = query;
  if (!isValidDate(from) || !isValidDate(to) || from > to) return null;
  return { from, to };
}

async function loadReportData(client, from, to) {
  const [records, trips, expenses, sessions, stockEntries, productionEntries, salesEntries, tripEntries] = await Promise.all([
    loadReportRows(client, 'records', 'date', from, to),
    loadReportRows(client, 'distribution_trips', 'work_date', from, to),
    loadReportRows(client, 'daily_expenses', 'work_date', from, to),
    loadReportRows(client, 'attendance_sessions', 'work_date', from, to),
    loadReportRows(client, 'historical_stock_entries', 'work_date', from, to),
    loadReportRows(client, 'historical_production_entries', 'work_date', from, to),
    loadReportRows(client, 'historical_sales_entries', 'work_date', from, to),
    loadReportRows(client, 'historical_trip_entries', 'work_date', from, to),
  ]);
  const now = Date.now();
  const timedSessions = sessions.map(session => {
    const elapsed = session.clock_out_at
      ? Math.max(0, Math.floor((new Date(session.clock_out_at).getTime() - new Date(session.clock_in_at).getTime()) / 60000))
      : Math.max(0, Math.floor((now - new Date(session.clock_in_at).getTime()) / 60000));
    const workingMinutes = session.working_minutes == null ? elapsed : Number(session.working_minutes);
    return { ...session, working_minutes: workingMinutes, working_hours: workingMinutes / 60 };
  });
  const unitPrice = getUnitPrice();
  const expenseTotal = rows => rows.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);

  return {
    from,
    to,
    generated_at: new Date().toISOString(),
    records: records.map(record => ({
      ...record,
      revenue: Number(record.revenue ?? Number(record.sold || 0) * unitPrice),
    })),
    trips,
    expenses,
    sessions: timedSessions,
    stock_entries: stockEntries,
    production_entries: productionEntries,
    sales_entries: salesEntries,
    trip_system_entries: tripEntries,
    totals: {
      production_entries: records.length,
      bundles_produced: records.reduce((sum, record) => sum + Number(record.produced || 0), 0),
      production_bundles_sold: records.reduce((sum, record) => sum + Number(record.sold || 0), 0),
      bundles_with_issues: records.reduce((sum, record) => sum + Number(record.issues || 0), 0),
      sales_revenue: records.reduce((sum, record) => sum + Number(record.revenue ?? Number(record.sold || 0) * unitPrice), 0),
      distribution_trips: trips.length,
      bundles_loaded: trips.reduce((sum, trip) => sum + Number(trip.bundles_loaded || 0), 0),
      distribution_bundles_sold: trips.reduce((sum, trip) => sum + Number(trip.bundles_sold || 0), 0),
      bundles_returned: trips.reduce((sum, trip) => sum + Number(trip.bundles_returned || 0), 0),
      distribution_revenue: trips.reduce((sum, trip) => sum + Number(trip.revenue || 0), 0),
      expenses: expenseTotal(expenses),
      stock_entries: stockEntries.length,
      stock_quantity_in: stockEntries.reduce((sum, row) => sum + Number(row.entry_data.quantity_in || 0), 0),
      stock_quantity_used: stockEntries.reduce((sum, row) => sum + Number(row.entry_data.quantity_used || 0), 0),
      stock_total_cost: stockEntries.reduce((sum, row) => sum + Number(row.entry_data.total_cost || 0), 0),
      production_sheet_entries: productionEntries.length,
      production_sheet_quantity: productionEntries.reduce((sum, row) => sum + Number(row.entry_data.quantity || 0), 0),
      production_sheet_supply: productionEntries.reduce((sum, row) => sum + Number(row.entry_data.supply_to_sales || 0), 0),
      sales_sheet_entries: salesEntries.length,
      sales_sheet_amount: salesEntries.reduce((sum, row) => sum + Number(row.entry_data.b_sales ?? row.entry_data.total_amount ?? 0), 0),
      trip_system_entries: tripEntries.length,
      trip_system_bundles: tripEntries.reduce((sum, row) => sum + Number(row.entry_data.bundles_per_day || 0), 0),
      trip_system_revenue: tripEntries.reduce((sum, row) => sum + Number(row.entry_data.total_revenue || 0), 0),
      fuel_expenses: expenseTotal(expenses.filter(row => row.category === 'Fuel')),
      water_expenses: expenseTotal(expenses.filter(row => row.category === 'Water supply')),
      repair_expenses: expenseTotal(expenses.filter(row => row.category === 'Vehicle damage and repairs')),
      attendance_sessions: timedSessions.length,
      working_hours: timedSessions.reduce((sum, session) => sum + session.working_hours, 0),
    },
  };
}

async function loadReportRows(client, table, dateColumn, from, to) {
  const rows = [];
  for (let offset = 0; ; offset += REPORT_PAGE_SIZE) {
    const { data, error } = await client.from(table).select('*')
      .gte(dateColumn, from).lte(dateColumn, to)
      .order(dateColumn, { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + REPORT_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < REPORT_PAGE_SIZE) return rows;
  }
}

router.get('/admin/reports', requireAuth, async (req, res) => {
  const range = getReportRange(req.query);
  if (!range) return res.status(400).json({ error: 'Provide a valid date range with from on or before to' });
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  try {
    res.json(await loadReportData(client, range.from, range.to));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Could not load report data' });
  }
});

router.get('/admin/analytics', requireAuth, requireAdmin, async (req, res) => {
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(`${to}T00:00:00.000Z`);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 29);
  const from = req.query.from || defaultFrom.toISOString().slice(0, 10);

  if (!isValidDate(from) || !isValidDate(to) || from > to) {
    return res.status(400).json({ error: 'Provide a valid date range with from on or before to' });
  }

  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });

  try {
    const [recordsResult, usersResult, tripsResult, expensesResult, sessionsResult] = await Promise.all([
      client.from('records').select('date, produced, sold, issues, revenue, recorded_by').gte('date', from).lte('date', to).order('date', { ascending: true }),
      client.from('users').select('id, username, role').order('username', { ascending: true }),
      client.from('distribution_trips').select('work_date, driver_name, bundles_sold, bundles_returned, revenue, amount_collected, outstanding_balance').gte('work_date', from).lte('work_date', to),
      client.from('daily_expenses').select('work_date, category, amount, responsible_person').gte('work_date', from).lte('work_date', to),
      client.from('attendance_sessions').select('employee_name, position, work_date, clock_in_at, clock_out_at, working_minutes').gte('work_date', from).lte('work_date', to),
    ]);

    const results = [recordsResult, usersResult, tripsResult, expensesResult, sessionsResult];
    const failed = results.find(result => result.error);
    if (failed) return res.status(500).json({ error: failed.error.message });

    const records = recordsResult.data || [];
    const users = usersResult.data || [];
    const trips = tripsResult.data || [];
    const expenses = expensesResult.data || [];
    const sessions = sessionsResult.data || [];
    const price = getUnitPrice();
    const byDate = new Map();
    const byEmployeeId = new Map();
    const byDriver = new Map();
    const byCategory = new Map();
    const byExpensePerson = new Map();
    const attendanceByName = new Map();

    records.forEach(record => {
      const revenue = Number(record.revenue ?? Number(record.sold || 0) * price);
      addTo(byDate, record.date, { date: record.date, produced: 0, sold: 0, issues: 0, revenue: 0, entries: 0 }, day => {
        day.produced += Number(record.produced || 0);
        day.sold += Number(record.sold || 0);
        day.issues += Number(record.issues || 0);
        day.revenue += revenue;
        day.entries += 1;
      });

      if (record.recorded_by != null) {
        const key = String(record.recorded_by);
        addTo(byEmployeeId, key, { user_id: record.recorded_by, records_saved: 0, bundles_sold: 0, record_revenue: 0 }, employee => {
          employee.records_saved += 1;
          employee.bundles_sold += Number(record.sold || 0);
          employee.record_revenue += revenue;
        });
      }
    });

    trips.forEach(trip => {
      const name = String(trip.driver_name || 'Unknown driver').trim();
      const key = name.toLocaleLowerCase();
      addTo(byDriver, key, { name, trips: 0, bundles_sold: 0, bundles_returned: 0, revenue: 0, collections: 0, outstanding: 0 }, driver => {
        driver.trips += 1;
        driver.bundles_sold += Number(trip.bundles_sold || 0);
        driver.bundles_returned += Number(trip.bundles_returned || 0);
        driver.revenue += Number(trip.revenue || 0);
        driver.collections += Number(trip.amount_collected || 0);
        driver.outstanding += Number(trip.outstanding_balance || 0);
      });
      addTo(byDate, trip.work_date, { date: trip.work_date, produced: 0, sold: 0, issues: 0, revenue: 0, entries: 0 }, day => {
        day.distribution_trips = (day.distribution_trips || 0) + 1;
        day.distribution_revenue = (day.distribution_revenue || 0) + Number(trip.revenue || 0);
      });
    });

    expenses.forEach(expense => {
      const amount = Number(expense.amount || 0);
      addTo(byCategory, expense.category, { category: expense.category, total: 0, count: 0 }, category => {
        category.total += amount;
        category.count += 1;
      });
      if (expense.responsible_person) {
        const name = String(expense.responsible_person).trim();
        const key = name.toLocaleLowerCase();
        addTo(byExpensePerson, key, { name, total: 0, count: 0 }, person => {
          person.total += amount;
          person.count += 1;
        });
      }
      addTo(byDate, expense.work_date, { date: expense.work_date, produced: 0, sold: 0, issues: 0, revenue: 0, entries: 0 }, day => {
        day.expenses = (day.expenses || 0) + amount;
      });
    });

    sessions.forEach(session => {
      const name = String(session.employee_name || 'Unknown employee').trim();
      const key = name.toLocaleLowerCase();
      const elapsedMinutes = session.clock_out_at
        ? Math.max(0, Math.floor((new Date(session.clock_out_at).getTime() - new Date(session.clock_in_at).getTime()) / 60000))
        : Math.max(0, Math.floor((Date.now() - new Date(session.clock_in_at).getTime()) / 60000));
      const minutes = session.working_minutes == null ? elapsedMinutes : Number(session.working_minutes);
      addTo(attendanceByName, key, { name, position: session.position, sessions: 0, working_minutes: 0, active_sessions: 0, days: new Set() }, employee => {
        employee.sessions += 1;
        employee.working_minutes += minutes;
        employee.active_sessions += session.clock_out_at ? 0 : 1;
        employee.days.add(session.work_date);
        employee.position = session.position || employee.position;
      });
    });

    const employees = users.map(user => {
      const sales = byEmployeeId.get(String(user.id)) || { records_saved: 0, bundles_sold: 0, record_revenue: 0 };
      const attendance = attendanceByName.get(String(user.username).toLocaleLowerCase());
      return {
        user_id: user.id,
        username: user.username,
        role: user.role,
        ...sales,
        attendance_sessions: attendance ? attendance.sessions : 0,
        attendance_days: attendance ? attendance.days.size : 0,
        working_minutes: attendance ? attendance.working_minutes : 0,
        active_sessions: attendance ? attendance.active_sessions : 0,
      };
    });

    const attributedSales = records.filter(record => record.recorded_by != null);
    const totals = {
      production_entries: records.length,
      bundles_produced: records.reduce((sum, record) => sum + Number(record.produced || 0), 0),
      bundles_sold: records.reduce((sum, record) => sum + Number(record.sold || 0), 0),
      bundles_with_issues: records.reduce((sum, record) => sum + Number(record.issues || 0), 0),
      sales_revenue: records.reduce((sum, record) => sum + Number(record.revenue ?? Number(record.sold || 0) * price), 0),
      distribution_trips: trips.length,
      distribution_bundles_sold: trips.reduce((sum, trip) => sum + Number(trip.bundles_sold || 0), 0),
      distribution_revenue: trips.reduce((sum, trip) => sum + Number(trip.revenue || 0), 0),
      collections: trips.reduce((sum, trip) => sum + Number(trip.amount_collected || 0), 0),
      outstanding: trips.reduce((sum, trip) => sum + Number(trip.outstanding_balance || 0), 0),
      expenses: expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
      attendance_sessions: sessions.length,
      employees_with_attendance: attendanceByName.size,
      active_sessions: sessions.filter(session => !session.clock_out_at).length,
      attributed_entries: attributedSales.length,
      unattributed_entries: records.length - attributedSales.length,
      unattributed_bundles_sold: records.filter(record => record.recorded_by == null).reduce((sum, record) => sum + Number(record.sold || 0), 0),
      unattributed_revenue: records.filter(record => record.recorded_by == null).reduce((sum, record) => sum + Number(record.revenue ?? Number(record.sold || 0) * price), 0),
    };

    const daily = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const periodDays = Math.max(1, Math.floor((new Date(`${to}T00:00:00.000Z`) - new Date(`${from}T00:00:00.000Z`)) / 86400000) + 1);
    const performance = employees.map(employee => ({
      ...employee,
      bundles_per_record: employee.records_saved ? employee.bundles_sold / employee.records_saved : 0,
    })).sort((a, b) => b.record_revenue - a.record_revenue);

    res.json({
      from,
      to,
      period_days: periodDays,
      totals,
      daily,
      employees: performance,
      drivers: [...byDriver.values()].sort((a, b) => b.revenue - a.revenue),
      attendance_people: [...attendanceByName.values()].map(person => ({
        name: person.name,
        position: person.position,
        sessions: person.sessions,
        attendance_days: person.days.size,
        working_minutes: person.working_minutes,
        active_sessions: person.active_sessions,
      })).sort((a, b) => a.name.localeCompare(b.name)),
      expense_categories: [...byCategory.values()].sort((a, b) => b.total - a.total),
      expense_responsibles: [...byExpensePerson.values()].sort((a, b) => b.total - a.total),
      unattributed_note: 'Historical daily records without recorded_by are shown as unattributed and are not assigned retroactively.',
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Could not load analytics' });
  }
});

module.exports = router;
