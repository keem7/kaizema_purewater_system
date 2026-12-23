const express = require('express');
const multer = require('multer');
const XLSX = require('@e965/xlsx');
const { requireAuth, requireAdmin } = require('../api/middleware/auth');
const { getServiceClient } = require('../api/middleware/serviceClient');
const { getUnitPrice } = require('../api/middleware/settings');

const router = express.Router();
const MAX_FILE_SIZE = 4 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;
const MAX_SHEET_COLUMNS = 100;
const MAX_WORKSHEETS = 20;
const PREVIEW_PAGE_SIZE = 200;
const INSERT_BATCH_SIZE = 100;
const MAX_WORKBOOK_JSON_SIZE = 3 * 1024 * 1024;
const IMPORT_FIELDS = ['date', 'produced', 'sold', 'issues', 'notes'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter(req, file, callback) {
    if (!/\.(xlsx|xls)$/i.test(file.originalname || '')) {
      return callback(new Error('Choose an .xlsx or .xls workbook'));
    }
    callback(null, true);
  },
});

function receiveWorkbook(req, res, next) {
  upload.single('workbook')(req, res, error => {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: error.message });
    }
    if (error) return res.status(400).json({ error: error.message || 'Could not receive workbook' });
    if (!req.file) return res.status(400).json({ error: 'Select an Excel workbook to upload' });
    next();
  });
}

function getClient(res) {
  const client = getServiceClient();
  if (!client) res.status(500).json({ error: 'Database credentials not configured' });
  return client;
}

function resolveImportUser(req, res, next) {
  const client = getClient(res);
  if (!client) return;
  client.from('users')
    .select('id, role, can_import_historical')
    .eq('id', req.user.id)
    .maybeSingle()
    .then(({ data, error }) => {
      if (error) return res.status(500).json({ error: error.message });
      if (!data) return res.status(403).json({ error: 'Import permission is not available for this account' });
      req.importUser = data;
      next();
    })
    .catch(error => {
      console.error('[imports] permission check failed:', error.message);
      res.status(500).json({ error: 'Could not verify historical import permission' });
    });
}

function requireImportAccess(req, res, next) {
  resolveImportUser(req, res, () => {
    const user = req.importUser;
    if (user.role !== 'admin' && !(user.role === 'employee' && user.can_import_historical)) {
      return res.status(403).json({ error: 'Historical import access has not been granted by an admin' });
    }
    next();
  });
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseCount(value) {
  if (value == null || String(value).trim() === '') return null;
  const normalized = typeof value === 'string' ? value.trim().replace(/,/g, '') : value;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeRows(input, notesMapped) {
  if (!Array.isArray(input) || input.length > MAX_IMPORT_ROWS) return null;
  return input.map((row, index) => {
    const issues = [];
    const source = row && typeof row === 'object' ? row : {};
    const date = typeof source.date === 'string' ? source.date.trim() : '';
    const produced = parseCount(source.produced);
    const sold = parseCount(source.sold);
    const damaged = parseCount(source.issues);
    if (!isValidDate(date)) issues.push('Missing or invalid manufacturing date');
    if (produced == null) issues.push('Missing or invalid produced quantity');
    if (sold == null) issues.push('Missing or invalid sold quantity');
    if (damaged == null) issues.push('Missing or invalid issues quantity');
    const notes = notesMapped && source.notes != null && String(source.notes).trim()
      ? String(source.notes).trim()
      : null;
    if (notes && notes.length > 10000) issues.push('Notes exceed the 10000-character limit');
    const rowNumber = Number.isSafeInteger(Number(source.row_number)) && Number(source.row_number) > 0
      ? Number(source.row_number)
      : index + 1;
    return {
      row_number: rowNumber,
      date,
      produced,
      sold,
      issues: damaged,
      notes,
      validation_issues: issues,
      status: issues.length ? 'needs_attention' : 'ready',
    };
  });
}

async function classifyRows(client, rows, notesMapped) {
  const normalized = normalizeRows(rows, notesMapped);
  if (!normalized) return { error: 'Provide between 1 and 2000 spreadsheet rows' };

  const dates = new Map();
  normalized.forEach(row => {
    if (isValidDate(row.date)) dates.set(row.date, (dates.get(row.date) || 0) + 1);
  });
  normalized.forEach(row => {
    if (isValidDate(row.date) && dates.get(row.date) > 1) {
      row.status = 'needs_attention';
      if (!row.validation_issues.includes('Date appears more than once in this workbook')) {
        row.validation_issues.push('Date appears more than once in this workbook');
      }
    }
  });

  const validRows = normalized.filter(row => row.status === 'ready');
  const existing = new Map();
  const datesToCheck = [...new Set(validRows.map(row => row.date))];
  for (let offset = 0; offset < datesToCheck.length; offset += PREVIEW_PAGE_SIZE) {
    const page = datesToCheck.slice(offset, offset + PREVIEW_PAGE_SIZE);
    const { data, error } = await client.from('records')
      .select('date, produced, sold, issues, notes, revenue')
      .in('date', page);
    if (error) return { error: error.message };
    (data || []).forEach(record => existing.set(record.date, record));
  }
  normalized.forEach(row => {
    if (row.status === 'ready' && existing.has(row.date)) {
      row.status = 'duplicate_existing';
      row.existing_record = existing.get(row.date);
    }
  });
  return { rows: normalized };
}

router.get('/imports/access', requireAuth, resolveImportUser, (req, res) => {
  const user = req.importUser;
  res.json({
    allowed: user.role === 'admin' || (user.role === 'employee' && user.can_import_historical === true),
    is_admin: user.role === 'admin',
  });
});

router.post('/imports/inspect', requireAuth, requireImportAccess, receiveWorkbook, (req, res) => {
  const extension = req.file.originalname.toLowerCase().split('.').pop();
  if (!['xls', 'xlsx'].includes(extension)) return res.status(400).json({ error: 'Choose an .xlsx or .xls workbook' });
  try {
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true, dense: true });
    if (!workbook.SheetNames.length || workbook.SheetNames.length > MAX_WORKSHEETS) {
      return res.status(400).json({ error: `Workbook must contain between 1 and ${MAX_WORKSHEETS} worksheets` });
    }
    const sheets = workbook.SheetNames.map(name => {
      const worksheet = workbook.Sheets[name];
      const range = worksheet['!ref'] ? XLSX.utils.decode_range(worksheet['!ref']) : null;
      if (range && (range.e.r + 1 > MAX_IMPORT_ROWS + 1 || range.e.c + 1 > MAX_SHEET_COLUMNS)) {
        throw new Error(`Worksheet "${name}" exceeds the row or column limit`);
      }
      const rows = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: true,
        defval: null,
        blankrows: true,
      });
      return { name, rows };
    });
    if (Buffer.byteLength(JSON.stringify(sheets), 'utf8') > MAX_WORKBOOK_JSON_SIZE) {
      return res.status(413).json({ error: 'Workbook contents are too large to preview safely (maximum 3 MB of parsed data)' });
    }
    res.json({
      filename: req.file.originalname.slice(0, 255),
      sheets,
      maximum_rows: MAX_IMPORT_ROWS,
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'The workbook could not be read' });
  }
});

router.post('/imports/preview', requireAuth, requireImportAccess, async (req, res) => {
  const body = req.body || {};
  const client = getClient(res);
  if (!client) return;
  const result = await classifyRows(client, body.rows, body.notes_mapped === true);
  if (result.error) {
    const status = result.error === 'Provide between 1 and 2000 spreadsheet rows' ? 400 : 500;
    return res.status(status).json({ error: result.error });
  }
  res.json({ rows: result.rows });
});

router.post('/imports/execute', requireAuth, requireImportAccess, async (req, res) => {
  const body = req.body || {};
  const filename = String(body.filename || '').trim().slice(0, 255);
  if (!filename || !/\.(xlsx|xls)$/i.test(filename)) {
    return res.status(400).json({ error: 'A valid .xlsx or .xls filename is required' });
  }
  const duplicateAction = body.duplicate_action || 'skip';
  if (!['skip', 'replace'].includes(duplicateAction)) {
    return res.status(400).json({ error: 'Choose whether existing records should be skipped or replaced' });
  }
  if (duplicateAction === 'replace' && req.importUser.role !== 'admin') {
    return res.status(403).json({ error: 'Only an admin can replace existing daily records' });
  }

  const client = getClient(res);
  if (!client) return;
  const result = await classifyRows(client, body.rows, body.notes_mapped === true);
  if (result.error) {
    const status = result.error === 'Provide between 1 and 2000 spreadsheet rows' ? 400 : 500;
    return res.status(status).json({ error: result.error });
  }

  const attentionRows = result.rows.filter(row => row.status === 'needs_attention');
  const conflicts = result.rows.filter(row => row.status === 'duplicate_existing');
  const newRows = result.rows.filter(row => row.status === 'ready');
  const skippedRows = duplicateAction === 'skip' ? conflicts : [];
  const replacedRows = duplicateAction === 'replace' ? conflicts : [];
  const historyInsert = await client.from('record_imports').insert([{
    original_filename: filename,
    imported_by: req.user.id,
    status: 'processing',
    details: [],
  }]).select('id').single();
  if (historyInsert.error) return res.status(500).json({ error: historyInsert.error.message });

  const historyId = historyInsert.data.id;
  let imported = 0;
  let skipped = skippedRows.length;
  let replaced = 0;
  const details = [];
  attentionRows.forEach(row => details.push({
    row_number: row.row_number,
    result: 'needs_attention',
    reasons: row.validation_issues,
  }));
  skippedRows.forEach(row => details.push({
    row_number: row.row_number,
    date: row.date,
    result: 'skipped_duplicate',
  }));

  const unitPrice = getUnitPrice();
  const makeRecord = row => ({
    date: row.date,
    produced: row.produced,
    sold: row.sold,
    issues: String(row.issues),
    revenue: row.sold * unitPrice,
    recorded_by: req.user.id,
    ...(body.notes_mapped === true ? { notes: row.notes } : {}),
  });

  for (let offset = 0; offset < newRows.length; offset += INSERT_BATCH_SIZE) {
    const batch = newRows.slice(offset, offset + INSERT_BATCH_SIZE);
    const { error } = await client.from('records').insert(batch.map(makeRecord));
    if (!error) {
      imported += batch.length;
      continue;
    }
    if (error.code === '23505') {
      for (const row of batch) {
        const { error: rowError } = await client.from('records').insert([makeRecord(row)]);
        if (!rowError) {
          imported++;
        } else if (rowError.code === '23505') {
          skipped++;
          details.push({ row_number: row.row_number, date: row.date, result: 'skipped_duplicate' });
        } else {
          attentionRows.push(row);
          details.push({ row_number: row.row_number, date: row.date, result: 'write_failed', reason: rowError.message });
        }
      }
      continue;
    }
    batch.forEach(row => details.push({
      row_number: row.row_number,
      date: row.date,
      result: 'write_failed',
      reason: error.message,
    }));
    attentionRows.push(...batch);
  }

  for (const row of replacedRows) {
    const update = makeRecord(row);
    if (body.notes_mapped !== true) delete update.notes;
    const { data, error } = await client.from('records').update(update).eq('date', row.date).select('date');
    if (error) {
      attentionRows.push(row);
      details.push({ row_number: row.row_number, date: row.date, result: 'replace_failed', reason: error.message });
    } else if (!data || data.length === 0) {
      attentionRows.push(row);
      details.push({ row_number: row.row_number, date: row.date, result: 'replace_missing' });
    } else {
      imported++;
      replaced++;
    }
  }

  const summary = {
    records_imported: imported,
    records_skipped: skipped,
    records_attention: attentionRows.length,
    records_replaced: replaced,
  };
  const status = summary.records_attention || summary.records_skipped ? 'partial' : 'complete';
  const { error: historyError } = await client.from('record_imports')
    .update({ ...summary, status, details: details.slice(0, 500) })
    .eq('id', historyId);
  if (historyError) {
    return res.status(500).json({
      error: `Records were processed, but import history could not be updated: ${historyError.message}`,
      import_id: historyId,
      ...summary,
    });
  }
  res.json({ ok: true, import_id: historyId, status, ...summary, details: details.slice(0, 500) });
});

router.get('/imports/history', requireAuth, requireAdmin, async (req, res) => {
  const client = getClient(res);
  if (!client) return;
  const { data, error } = await client.from('record_imports')
    .select('id, original_filename, imported_at, imported_by, records_imported, records_skipped, records_attention, records_replaced, status, details')
    .order('imported_at', { ascending: false })
    .limit(100);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

module.exports = router;
