// api/routes/records.js
// Daily production/sales records. Reads and writes require a valid token;
// deletes are admin-only.

const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getServiceClient } = require('../middleware/serviceClient');
const { getUnitPrice } = require('../middleware/settings');

const router = express.Router();

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

router.get('/records', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });
  const { data, error } = await client
    .from('records')
    .select('*')
    .order('date', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.get('/records/:date', requireAuth, async (req, res) => {
  if (!isValidDate(req.params.date)) return res.status(400).json({ error: 'Valid date required' });
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });
  const { data, error } = await client.from('records').select('*').eq('date', req.params.date).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Record not found' });
  res.json(data);
});

router.post('/records', requireAuth, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });
  const { date, produced, sold, issues, notes } = req.body || {};
  if (!date) return res.status(400).json({ error: 'date required' });

  const unitPrice = getUnitPrice();
  const revenue = Number(sold || 0) * unitPrice;

  const { data, error } = await client
    .from('records')
    .upsert({
      date,
      produced,
      sold,
      issues,
      notes: notes ? String(notes).trim() : null,
      revenue,
      recorded_by: req.user.id,
    }, { onConflict: 'date' })
    .select();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, data });
});

router.put('/records/:date', requireAuth, async (req, res) => {
  const date = req.params.date;
  if (!isValidDate(date)) return res.status(400).json({ error: 'Valid date required' });
  const body = req.body || {};
  const fields = ['produced', 'sold', 'issues', 'notes'];
  const provided = fields.filter(field => Object.prototype.hasOwnProperty.call(body, field));
  if (!provided.length) return res.status(400).json({ error: 'At least one record field is required' });

  for (const field of ['produced', 'sold', 'issues']) {
    if (Object.prototype.hasOwnProperty.call(body, field) &&
        (!Number.isFinite(Number(body[field])) || Number(body[field]) < 0)) {
      return res.status(400).json({ error: `${field} must be a non-negative number` });
    }
  }

  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });
  const { data: existing, error: findError } = await client
    .from('records')
    .select('*')
    .eq('date', date)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Record not found' });

  const update = {};
  provided.forEach(field => {
    update[field] = field === 'notes'
      ? (body.notes ? String(body.notes).trim() : null)
      : Number(body[field]);
  });
  if (Object.prototype.hasOwnProperty.call(body, 'sold')) {
    update.revenue = Number(body.sold) * getUnitPrice();
  }
  update.recorded_by = req.user.id;

  const { data, error } = await client
    .from('records')
    .update(update)
    .eq('date', date)
    .select('*');
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, data: data && data[0] });
});

router.delete('/records/:date', requireAuth, requireAdmin, async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });
  const { error } = await client.from('records').delete().eq('date', req.params.date);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

module.exports = router;