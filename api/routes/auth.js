// api/routes/auth.js
// Authentication: login (POST /api/auth) and current user (GET /api/auth/me).
// Login credentials are accepted in the JSON body only — never in the query string.

const express = require('express');
const bcrypt = require('bcryptjs');
const { signToken, requireAuth } = require('../middleware/auth');
const { getServiceClient } = require('../middleware/serviceClient');

const router = express.Router();

// --- POST /api/auth (login) ---
router.post('/auth', async (req, res) => {
  const client = getServiceClient();
  if (!client) return res.status(500).json({ error: 'Supabase credentials not configured' });

  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  try {
    const { data: user, error } = await client
      .from('users')
      .select('id, username, role, password_hash, password_algo, password')
      .ilike('username', String(username).trim())
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    let ok = false;
    if (user.password_algo === 'bcrypt' && user.password_hash) {
      ok = await bcrypt.compare(String(password), user.password_hash);
    }
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const token = await signToken({ id: user.id, username: user.username, role: user.role });
    res.json({
      token,
      user: { id: user.id, username: user.username, role: user.role },
    });
  } catch (err) {
    res.status(500).json({ error: 'Auth failed' });
  }
});

// Public self-registration is disabled; admins create accounts through /api/users.
router.post('/auth/register', (req, res) => {
  res.status(403).json({ error: 'Self-registration is disabled. Contact an administrator to request an account.' });
});

// --- GET /api/auth/me ---
router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;