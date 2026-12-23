const express = require('express');
const crypto = require('crypto');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getServiceClient } = require('../middleware/serviceClient');

const router = express.Router();
const EXPENSE_CATEGORIES = new Set(['Fuel', 'Water supply', 'Vehicle damage and repairs', 'Vehicle maintenance', 'Transportation', 'Electricity', 'Other expenses']);
const POSITIONS = new Set(['Operator', 'Manager', 'Driver', 'Apprentice']);

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isClockTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(String(value || ''));
}

function clockTimeSeconds(value) {
  const [hours, minutes, seconds = '0'] = String(value).split(':');
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function normalizeEmployeeName(value) {
  return String(value || '').trim().toLowerCase();
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function listOperations(client, date) {
  const [trips, expenses, sessions, events] = await Promise.all([
    client.from('distribution_trips').select('*').eq('work_date', date).order('trip_number', { ascending: true }),
    client.from('daily_expenses').select('*').eq('work_date', date).order('created_at', { ascending: true }),
    client.from('attendance_sessions').select('*').eq('work_date', date).order('clock_in_at', { ascending: true }),
    client.from('attendance_events').select('*').eq('work_date', date).order('event_at', { ascending: true }),
  ]);
  const firstError = [trips, expenses, sessions, events].find(result => result.error);
  if (firstError) throw new Error(firstError.error.message);

  const tripRows = trips.data || [];
  const expenseRows = expenses.data || [];
  const sessionRows = sessions.data || [];
  const eventRows = events.data || [];

  const summary = {
    trips: tripRows.length,
    bundles_loaded: tripRows.reduce((sum, row) => sum + number(row.bundles_loaded), 0),
    bundles_sold: tripRows.reduce((sum, row) => sum + number(row.bundles_sold), 0),
    bundles_returned: tripRows.reduce((sum, row) => sum + number(row.bundles_returned), 0),
    distribution_revenue: tripRows.reduce((sum, row) => sum + number(row.revenue), 0),
    collections: tripRows.reduce((sum, row) => sum + number(row.amount_collected), 0),
    outstanding: tripRows.reduce((sum, row) => sum + number(row.outstanding_balance), 0),
    expenses: expenseRows.reduce((sum, row) => sum + number(row.amount), 0),
    fuel_expenses: expenseRows.filter(row => row.category === 'Fuel').reduce((sum, row) => sum + number(row.amount), 0),
    water_expenses: expenseRows.filter(row => row.category === 'Water supply').reduce((sum, row) => sum + number(row.amount), 0),
    repair_expenses: expenseRows.filter(row => row.category === 'Vehicle damage and repairs').reduce((sum, row) => sum + number(row.amount), 0),
    other_expenses: expenseRows.filter(row => !['Fuel', 'Water supply', 'Vehicle damage and repairs'].includes(row.category)).reduce((sum, row) => sum + number(row.amount), 0),
    employees_working: sessionRows.filter(row => !row.clock_out_at).length,
    employees_clocked_out: sessionRows.filter(row => row.clock_out_at).length,
  };

  return { trips: tripRows, expenses: expenseRows, sessions: sessionRows, events: eventRows, summary };
}

router.get('/operations/:date', requireAuth, async (req, res) => {
  if (!isIsoDate(req.params.date)) return res.status(400).json({ error: 'Valid date required' });
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  try {
    res.json(await listOperations(client, req.params.date));
  } catch (err) {
    res.status(500).json({ error: err.message || 'Could not load daily operations' });
  }
});

router.post('/operations/trips', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const body = req.body || {};
  if (!isIsoDate(body.work_date)) return res.status(400).json({ error: 'Valid date required' });
  if (!body.vehicle_registration || !body.driver_name || !body.destination) {
    return res.status(400).json({ error: 'Vehicle, driver, and destination are required' });
  }

  const bundlesSold = Math.max(0, number(body.bundles_sold));
  const bundlesReturned = Math.max(0, number(body.bundles_returned));
  const bundlesLoaded = body.bundles_loaded != null
    ? Math.max(0, number(body.bundles_loaded))
    : bundlesSold + bundlesReturned;
  const sellingPrice = Math.max(0, number(body.selling_price));
  const amountCollected = Math.max(0, number(body.amount_collected));
  const revenue = bundlesSold * sellingPrice;

  try {
    const { data: existing, error: listError } = await client
      .from('distribution_trips')
      .select('trip_number')
      .eq('work_date', body.work_date)
      .order('trip_number', { ascending: false })
      .limit(1);
    if (listError) return res.status(500).json({ error: listError.message });
    const tripNumber = number(existing && existing[0] && existing[0].trip_number, 0) + 1;

    const row = {
      work_date: body.work_date,
      trip_number: tripNumber,
      vehicle_registration: String(body.vehicle_registration).trim(),
      driver_name: String(body.driver_name).trim(),
      destination: String(body.destination).trim(),
      departure_time: body.departure_time || null,
      return_time: body.return_time || null,
      bundles_loaded: bundlesLoaded,
      bundles_sold: bundlesSold,
      bundles_returned: bundlesReturned,
      selling_price: sellingPrice,
      revenue,
      amount_collected: amountCollected,
      outstanding_balance: revenue - amountCollected,
      notes: body.notes ? String(body.notes).trim() : null,
      created_by: req.user.id,
    };
    const { data, error } = await client.from('distribution_trips').insert([row]).select('*');
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json({ ok: true, data: data && data[0] });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Could not save trip' });
  }
});

router.delete('/operations/trips/:id', requireAuth, requireAdmin, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const { error } = await client.from('distribution_trips').delete().eq('id', Number(req.params.id));
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

router.post('/operations/expenses', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const body = req.body || {};
  if (!isIsoDate(body.work_date)) return res.status(400).json({ error: 'Valid date required' });
  if (!EXPENSE_CATEGORIES.has(body.category)) return res.status(400).json({ error: 'Invalid expense category' });
  const amount = number(body.amount);
  if (amount < 0) return res.status(400).json({ error: 'Amount cannot be negative' });

  const row = {
    work_date: body.work_date,
    category: body.category,
    description: body.description ? String(body.description).trim() : null,
    amount,
    responsible_person: body.responsible_person ? String(body.responsible_person).trim() : null,
    notes: body.notes ? String(body.notes).trim() : null,
    created_by: req.user.id,
  };
  const { data, error } = await client.from('daily_expenses').insert([row]).select('*');
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ ok: true, data: data && data[0] });
});

router.delete('/operations/expenses/:id', requireAuth, requireAdmin, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const { error } = await client.from('daily_expenses').delete().eq('id', Number(req.params.id));
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

router.post('/operations/attendance/clock-in', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const body = req.body || {};
  if (!isIsoDate(body.work_date) || !body.employee_name || !POSITIONS.has(body.position)) {
    return res.status(400).json({ error: 'Date, employee name, and valid position are required' });
  }

  const { data: open, error: openError } = await client
    .from('attendance_sessions')
    .select('id')
    .eq('work_date', body.work_date)
    .ilike('employee_name', String(body.employee_name).trim())
    .is('clock_out_at', null)
    .limit(1);
  if (openError) return res.status(500).json({ error: openError.message });
  if (open && open.length) return res.status(409).json({ error: 'Employee already has an active clock-in session' });

  const now = new Date().toISOString();
  const sessionId = crypto.randomUUID();
  const session = {
    id: sessionId,
    employee_name: String(body.employee_name).trim(),
    position: body.position,
    work_date: body.work_date,
    clock_in_at: now,
    clock_out_at: null,
    working_minutes: null,
    created_by: req.user.id,
  };
  const { error: sessionError } = await client.from('attendance_sessions').insert([session]);
  if (sessionError) return res.status(500).json({ error: sessionError.message });
  const event = {
    session_id: sessionId,
    employee_name: session.employee_name,
    position: session.position,
    work_date: body.work_date,
    event_type: 'clock_in',
    event_at: now,
    created_by: req.user.id,
  };
  const { error: eventError } = await client.from('attendance_events').insert([event]);
  if (eventError) return res.status(500).json({ error: eventError.message });
  res.status(201).json({ ok: true, session, event });
});

router.post('/operations/attendance/clock-out', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const body = req.body || {};
  if (!isIsoDate(body.work_date) || !body.employee_name) {
    return res.status(400).json({ error: 'Date and employee name are required' });
  }

  const { data: open, error: openError } = await client
    .from('attendance_sessions')
    .select('*')
    .eq('work_date', body.work_date)
    .ilike('employee_name', String(body.employee_name).trim())
    .is('clock_out_at', null)
    .order('clock_in_at', { ascending: false })
    .limit(1);
  if (openError) return res.status(500).json({ error: openError.message });
  if (!open || !open.length) return res.status(409).json({ error: 'Employee has no active clock-in session' });

  const session = open[0];
  const now = new Date();
  const clockIn = new Date(session.clock_in_at);
  const workingMinutes = Math.max(0, Math.floor((now.getTime() - clockIn.getTime()) / 60000));
  const { error: updateError } = await client
    .from('attendance_sessions')
    .update({ clock_out_at: now.toISOString(), working_minutes: workingMinutes })
    .eq('id', session.id);
  if (updateError) return res.status(500).json({ error: updateError.message });
  const event = {
    session_id: session.id,
    employee_name: session.employee_name,
    position: session.position,
    work_date: body.work_date,
    event_type: 'clock_out',
    event_at: now.toISOString(),
    created_by: req.user.id,
  };
  const { error: eventError } = await client.from('attendance_events').insert([event]);
  if (eventError) return res.status(500).json({ error: eventError.message });
  res.json({ ok: true, session: { ...session, clock_out_at: event.event_at, working_minutes: workingMinutes }, event });
});

router.get('/operations/attendance-logbook/:date', requireAuth, async (req, res) => {
  const date = req.params.date;
  if (!isIsoDate(date)) return res.status(400).json({ error: 'Valid date required' });
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const { data, error } = await client.from('attendance_logbook').select('*')
    .eq('work_date', date)
    .order('employee_name', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

router.post('/operations/attendance-logbook', requireAuth, async (req, res) => {
  const body = req.body || {};
  if (!isIsoDate(body.work_date) || !String(body.employee_name || '').trim() ||
      !POSITIONS.has(body.position) || !isClockTime(body.clock_in_time) ||
      !isClockTime(body.clock_out_time)) {
    return res.status(400).json({ error: 'Date, employee, valid position, clock-in, and clock-out are required' });
  }
  if (clockTimeSeconds(body.clock_out_time) < clockTimeSeconds(body.clock_in_time)) {
    return res.status(400).json({ error: 'Clock-out cannot be earlier than clock-in' });
  }

  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const employeeName = String(body.employee_name).trim();
  const employeeKey = normalizeEmployeeName(employeeName);
  const { data: existing, error: findError } = await client.from('attendance_logbook')
    .select('id')
    .eq('work_date', body.work_date)
    .eq('employee_key', employeeKey)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (existing) return res.status(409).json({ error: 'Attendance is already recorded for this employee and date' });

  const { data, error } = await client.from('attendance_logbook').insert([{
    employee_name: employeeName,
    employee_key: employeeKey,
    position: body.position,
    work_date: body.work_date,
    clock_in_time: body.clock_in_time,
    clock_out_time: body.clock_out_time,
    attendance_status: 'present',
    created_by: req.user.id,
    updated_by: req.user.id,
  }]).select('*');
  if (error) return res.status(error.code === '23505' ? 409 : 500).json({ error: error.message });
  res.status(201).json({ ok: true, data: data && data[0] });
});

router.put('/operations/attendance-logbook/:id', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Database credentials not configured' });
  const { data: existing, error: findError } = await client.from('attendance_logbook')
    .select('*')
    .eq('id', req.params.id)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Attendance record not found' });

  const body = req.body || {};
  const employeeName = Object.prototype.hasOwnProperty.call(body, 'employee_name')
    ? String(body.employee_name || '').trim()
    : existing.employee_name;
  const position = Object.prototype.hasOwnProperty.call(body, 'position') ? body.position : existing.position;
  const workDate = Object.prototype.hasOwnProperty.call(body, 'work_date') ? body.work_date : existing.work_date;
  const clockIn = Object.prototype.hasOwnProperty.call(body, 'clock_in_time') ? body.clock_in_time : existing.clock_in_time;
  const clockOut = Object.prototype.hasOwnProperty.call(body, 'clock_out_time') ? body.clock_out_time : existing.clock_out_time;
  if (!employeeName || !POSITIONS.has(position) || !isIsoDate(workDate) ||
      !isClockTime(clockIn) || !isClockTime(clockOut)) {
    return res.status(400).json({ error: 'Attendance details are invalid' });
  }
  if (clockTimeSeconds(clockOut) < clockTimeSeconds(clockIn)) {
    return res.status(400).json({ error: 'Clock-out cannot be earlier than clock-in' });
  }

  const update = {
    employee_name: employeeName,
    employee_key: normalizeEmployeeName(employeeName),
    position,
    work_date: workDate,
    clock_in_time: clockIn,
    clock_out_time: clockOut,
    updated_at: new Date().toISOString(),
    updated_by: req.user.id,
  };
  const { data, error } = await client.from('attendance_logbook')
    .update(update)
    .eq('id', req.params.id)
    .select('*');
  if (error) return res.status(error.code === '23505' ? 409 : 500).json({ error: error.message });
  res.json({ ok: true, data: data && data[0] });
});

module.exports = router;
