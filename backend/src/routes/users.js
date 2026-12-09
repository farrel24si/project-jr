const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();
const VALID_ROLES = ['kabag', 'admin_pelayanan', 'petugas'];

router.use(authenticate);

router.get('/', authorize('kabag', 'admin_pelayanan'), async (req, res) => {
  try {
    const [users] = await pool.execute(`
      SELECT
        u.id, u.username, u.role, u.is_active, u.last_login_at, u.created_at,
        u.officer_id, o.nama AS nama_petugas, o.nip, o.jabatan
      FROM users u
      LEFT JOIN officers o ON o.id = u.officer_id
      ORDER BY u.created_at DESC
    `);
    res.json({ success: true, data: users });
  } catch (err) {
    console.error('[API] GET /users error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil data user.' });
  }
});

function normalizeOfficerId(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '' || raw === 0 || raw === '0') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : NaN;
}

router.post('/', authorize('admin_pelayanan'), async (req, res) => {
  try {
    const { username, password, role = 'petugas', officer_id = null } = req.body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ success: false, message: 'username dan password wajib diisi.' });
    }
    const cleanUsername = username.trim();
    if (cleanUsername.length > 64) {
      return res.status(400).json({ success: false, message: 'username maksimal 64 karakter.' });
    }

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: 'role harus kabag, admin_pelayanan, atau petugas.' });
    }

    const parsedOfficerId = normalizeOfficerId(officer_id);
    if (Number.isNaN(parsedOfficerId)) {
      return res.status(400).json({ success: false, message: 'officer_id tidak valid.' });
    }

    if (role === 'petugas' && !parsedOfficerId) {
      return res.status(400).json({ success: false, message: 'Akun petugas wajib dihubungkan ke officer_id.' });
    }

    if (parsedOfficerId) {
      const [[officer]] = await pool.execute('SELECT id, is_active FROM officers WHERE id = ?', [parsedOfficerId]);
      if (!officer || !officer.is_active) {
        return res.status(400).json({ success: false, message: 'Petugas tidak ditemukan atau nonaktif.' });
      }
      const [[existingActiveLink]] = await pool.execute(
        'SELECT id FROM users WHERE officer_id = ? AND is_active = 1 LIMIT 1',
        [parsedOfficerId]
      );
      if (existingActiveLink) {
        return res.status(409).json({ success: false, message: 'Petugas tersebut sudah memiliki akun user aktif.' });
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      'INSERT INTO users (username, password_hash, role, officer_id) VALUES (?, ?, ?, ?)',
      [cleanUsername, passwordHash, role, parsedOfficerId]
    );

    res.status(201).json({
      success: true,
      data: { id: result.insertId, username: cleanUsername, role, officer_id: parsedOfficerId }
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Username sudah digunakan.' });
    }
    console.error('[API] POST /users error:', err);
    res.status(500).json({ success: false, message: 'Gagal membuat user.' });
  }
});

router.put('/:id', authorize('kabag', 'admin_pelayanan', 'petugas'), async (req, res) => {
  try {
    const { password, role, officer_id, is_active } = req.body || {};
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ success: false, message: 'ID user tidak valid.' });
    }
    const isAdminPelayanan = req.user.role === 'admin_pelayanan';
    const isSelf = Number(req.user.userId) === targetUserId;

    // Petugas & Kabag hanya boleh mengubah kata sandi akun miliknya sendiri
    if (!isAdminPelayanan) {
      if (!isSelf) {
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
      if (role !== undefined || officer_id !== undefined || is_active !== undefined) {
        return res.status(403).json({ success: false, message: 'Hanya diizinkan mengubah kata sandi akun sendiri.' });
      }
    }

    const [[existing]] = await pool.execute('SELECT * FROM users WHERE id = ?', [targetUserId]);
    if (!existing) return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });

    // Jangan izinkan menonaktifkan akun sendiri
    if (isSelf && is_active === false) {
      return res.status(400).json({ success: false, message: 'Tidak dapat menonaktifkan akun sendiri.' });
    }

    if (role !== undefined && !VALID_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: 'role harus kabag, admin_pelayanan, atau petugas.' });
    }

    if (password !== undefined && (typeof password !== 'string' || !password)) {
      return res.status(400).json({ success: false, message: 'password tidak valid.' });
    }

    const parsedOfficerId = normalizeOfficerId(officer_id);
    if (officer_id !== undefined && Number.isNaN(parsedOfficerId)) {
      return res.status(400).json({ success: false, message: 'officer_id tidak valid.' });
    }

    const effectiveRole = role !== undefined ? role : existing.role;
    const effectiveOfficerId = officer_id !== undefined ? parsedOfficerId : existing.officer_id;
    const effectiveActive = typeof is_active === 'boolean' ? (is_active ? 1 : 0) : existing.is_active;

    if (effectiveRole === 'petugas' && !effectiveOfficerId) {
      return res.status(400).json({ success: false, message: 'Akun petugas wajib dihubungkan ke officer_id.' });
    }

    if (effectiveOfficerId && (officer_id !== undefined || (is_active === true && !existing.is_active))) {
      const [[officer]] = await pool.execute('SELECT id, is_active FROM officers WHERE id = ?', [effectiveOfficerId]);
      if (!officer || !officer.is_active) {
        return res.status(400).json({ success: false, message: 'Petugas tidak ditemukan atau nonaktif.' });
      }
    }

    if (effectiveOfficerId && effectiveActive === 1) {
      const [[existingActiveLink]] = await pool.execute(
        'SELECT id FROM users WHERE officer_id = ? AND is_active = 1 AND id <> ? LIMIT 1',
        [effectiveOfficerId, targetUserId]
      );
      if (existingActiveLink) {
        return res.status(409).json({ success: false, message: 'Petugas tersebut sudah memiliki akun user aktif.' });
      }
    }

    const sets = [];
    const values = [];

    if (password) {
      const hash = await bcrypt.hash(password, 10);
      sets.push('password_hash = ?');
      values.push(hash);
    }
    if (role && VALID_ROLES.includes(role)) {
      sets.push('role = ?');
      values.push(role);
    }
    if (officer_id !== undefined) {
      sets.push('officer_id = ?');
      values.push(parsedOfficerId);
    }
    if (typeof is_active === 'boolean') {
      sets.push('is_active = ?');
      values.push(is_active ? 1 : 0);
    }

    if (sets.length === 0) {
      return res.status(400).json({ success: false, message: 'Tidak ada data yang diubah.' });
    }

    values.push(targetUserId);
    await pool.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, values);

    const [[updated]] = await pool.execute(
      `SELECT u.id, u.username, u.role, u.is_active, u.officer_id, o.nama AS nama_petugas
       FROM users u
       LEFT JOIN officers o ON o.id = u.officer_id
       WHERE u.id = ?`,
      [targetUserId]
    );

    res.json({ success: true, data: updated });
  } catch (err) {
    console.error('[API] PUT /users/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengubah user.' });
  }
});

// Soft delete
router.delete('/:id', authorize('admin_pelayanan'), async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ success: false, message: 'ID user tidak valid.' });
  }
  if (Number(req.user.userId) === targetUserId) {
    return res.status(400).json({ success: false, message: 'Tidak dapat menonaktifkan akun sendiri.' });
  }
  try {
    const [result] = await pool.execute('UPDATE users SET is_active = 0 WHERE id = ?', [targetUserId]);
    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
    res.json({ success: true, message: 'User dinonaktifkan.' });
  } catch (err) {
    console.error('[API] DELETE /users/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal menonaktifkan user.' });
  }
});

module.exports = router;
