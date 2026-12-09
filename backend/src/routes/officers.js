const express = require('express');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

const OFFICER_FIELDS = ['nama', 'nip', 'jabatan', 'wilayah', 'telepon', 'email'];

function pickOfficerPayload(body) {
  const payload = {};
  if (!body || typeof body !== 'object') return payload;
  for (const field of OFFICER_FIELDS) {
    if (body[field] !== undefined) {
      if (body[field] !== null && typeof body[field] !== 'string') {
        payload[field] = String(body[field]).trim();
      } else {
        const value = typeof body[field] === 'string' ? body[field].trim() : body[field];
        payload[field] = value === '' ? null : value;
      }
    }
  }
  return payload;
}

function isValidOfficerPhone(phone) {
  if (typeof phone !== 'string') return false;
  const clean = phone.trim();
  const digits = clean.replace(/\D/g, '');
  return (
    clean.length > 0 &&
    clean.length <= 30 &&
    digits.length >= 10 &&
    digits.length <= 15 &&
    (clean.startsWith('08') || clean.startsWith('628') || clean.startsWith('+628'))
  );
}

// Semua role boleh melihat daftar petugas aktif (dibutuhkan untuk assignment).
// Kabag dan admin_pelayanan boleh melihat yang nonaktif.
router.get('/', authenticate, async (req, res) => {
  try {
    const includeInactive = ['kabag', 'admin_pelayanan'].includes(req.user.role) && req.query.include_inactive === 'true';
    const [officers] = await pool.execute(
      `SELECT o.*, COALESCE(o.avatar_url, u.avatar_url) AS avatar_url, u.username, u.role, u.is_active AS akun_aktif
       FROM officers o
       LEFT JOIN users u ON u.id = (
         SELECT u2.id FROM users u2
         WHERE u2.officer_id = o.id
         ORDER BY u2.is_active DESC, u2.id DESC
         LIMIT 1
       )
       ${includeInactive ? '' : 'WHERE o.is_active = 1'}
       ORDER BY o.nama ASC`
    );
    res.json({ success: true, data: officers });
  } catch (err) {
    console.error('[API] GET /officers error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil data petugas.' });
  }
});

router.get('/:id', authenticate, async (req, res) => {
  try {
    const [[officer]] = await pool.execute(
      `SELECT o.*, COALESCE(o.avatar_url, u.avatar_url) AS avatar_url, u.username, u.role, u.is_active AS akun_aktif
       FROM officers o
       LEFT JOIN users u ON u.id = (
         SELECT u2.id FROM users u2
         WHERE u2.officer_id = o.id
         ORDER BY u2.is_active DESC, u2.id DESC
         LIMIT 1
       )
       WHERE o.id = ?`,
      [req.params.id]
    );
    if (!officer) return res.status(404).json({ success: false, message: 'Petugas tidak ditemukan.' });
    res.json({ success: true, data: officer });
  } catch (err) {
    console.error('[API] GET /officers/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil data petugas.' });
  }
});

router.post('/', authenticate, authorize('admin_pelayanan'), async (req, res) => {
  try {
    const payload = pickOfficerPayload(req.body);
    if (!payload.nama) {
      return res.status(400).json({ success: false, message: 'nama petugas wajib diisi.' });
    }
    const [result] = await pool.execute(
      'INSERT INTO officers (nama, nip, jabatan, wilayah, telepon, email) VALUES (?, ?, ?, ?, ?, ?)',
      [payload.nama, payload.nip || null, payload.jabatan || null, payload.wilayah || null,
        payload.telepon || null, payload.email || null]
    );
    const [[officer]] = await pool.execute('SELECT * FROM officers WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, data: officer });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'NIP atau email petugas sudah terdaftar.' });
    }
    console.error('[API] POST /officers error:', err);
    res.status(500).json({ success: false, message: 'Gagal menambah petugas.' });
  }
});

router.put('/:id', authenticate, authorize('admin_pelayanan', 'petugas'), async (req, res) => {
  let conn;
  try {
    const body = req.body || {};
    const isAdminPelayanan = req.user.role === 'admin_pelayanan';

    // Petugas hanya boleh memperbarui nomor telepon dirinya sendiri, tidak boleh mengubah field master atau status aktif
    if (!isAdminPelayanan) {
      if (!req.user.officerId || String(req.user.officerId) !== String(req.params.id) || body.is_active !== undefined) {
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
      const nonPhoneFieldSent = Object.keys(body).some((k) => k !== 'telepon' && body[k] !== undefined);
      if (nonPhoneFieldSent) {
        return res.status(403).json({
          success: false,
          message: 'Petugas hanya dapat mengubah nomor telepon profilnya sendiri.'
        });
      }
      if (!isValidOfficerPhone(String(body.telepon ?? ''))) {
        return res.status(400).json({
          success: false,
          message: 'Nomor HP harus diawali 08 atau 628 dan terdiri dari 10-15 digit.'
        });
      }
    }

    const payload = pickOfficerPayload(body);
    if (Object.keys(payload).length === 0 && typeof body.is_active !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Tidak ada field yang diubah.' });
    }
    if (payload.nama !== undefined && !payload.nama) {
      return res.status(400).json({ success: false, message: 'nama petugas tidak boleh kosong.' });
    }
    if (payload.telepon !== undefined && payload.telepon !== null && !isValidOfficerPhone(payload.telepon)) {
      return res.status(400).json({
        success: false,
        message: 'Nomor HP harus diawali 08 atau 628 dan terdiri dari 10-15 digit.'
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[existing]] = await conn.execute('SELECT id FROM officers WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!existing) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Petugas tidak ditemukan.' });
    }

    const setClauses = [];
    const values = [];
    for (const [field, value] of Object.entries(payload)) {
      setClauses.push(`${field} = ?`);
      values.push(value);
    }
    if (typeof body.is_active === 'boolean') {
      setClauses.push('is_active = ?');
      values.push(body.is_active ? 1 : 0);
    }
    values.push(req.params.id);

    await conn.execute(`UPDATE officers SET ${setClauses.join(', ')} WHERE id = ?`, values);

    // Sinkronkan field profil pada tabel users tertaut agar /api/auth/me dan /api/auth/login tidak menampilkan data lama
    const userSyncMap = {
      nama: 'nama_lengkap',
      jabatan: 'jabatan',
      wilayah: 'wilayah',
      telepon: 'telepon',
      email: 'email'
    };
    const userSyncClauses = [];
    const userSyncValues = [];
    for (const [offField, usrCol] of Object.entries(userSyncMap)) {
      if (payload[offField] !== undefined) {
        userSyncClauses.push(`${usrCol} = ?`);
        userSyncValues.push(payload[offField]);
      }
    }
    if (userSyncClauses.length > 0) {
      userSyncValues.push(req.params.id);
      await conn.execute(`UPDATE users SET ${userSyncClauses.join(', ')} WHERE officer_id = ?`, userSyncValues);
    }

    // Sinkronkan status aktif akun login saat petugas dinonaktifkan/diaktifkan kembali secara atomik.
    if (body.is_active === false) {
      await conn.execute('UPDATE users SET is_active = 0 WHERE officer_id = ?', [req.params.id]);
    } else if (body.is_active === true) {
      await conn.execute(
        'UPDATE users SET is_active = 1 WHERE officer_id = ? ORDER BY id DESC LIMIT 1',
        [req.params.id]
      );
    }

    const [[officer]] = await conn.execute('SELECT * FROM officers WHERE id = ?', [req.params.id]);
    await conn.commit();
    res.json({ success: true, data: officer });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'NIP atau email petugas sudah terdaftar.' });
    }
    console.error('[API] PUT /officers error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengubah data petugas.' });
  } finally {
    if (conn) conn.release();
  }
});

// Soft delete: riwayat kunjungan tetap valid.
router.delete('/:id', authenticate, authorize('admin_pelayanan'), async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.execute('UPDATE officers SET is_active = 0 WHERE id = ?', [req.params.id]);
    if (!result.affectedRows) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Petugas tidak ditemukan.' });
    }
    await conn.execute('UPDATE users SET is_active = 0 WHERE officer_id = ?', [req.params.id]);
    await conn.commit();
    res.json({ success: true, message: 'Petugas dinonaktifkan.' });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] DELETE /officers error:', err);
    res.status(500).json({ success: false, message: 'Gagal menonaktifkan petugas.' });
  } finally {
    if (conn) conn.release();
  }
});

// ---------------------------------------------------------------------------
// Plotting petugas ke rumah sakit (MVP)
// ---------------------------------------------------------------------------

// GET /api/officers/:id/hospitals — daftar RS tanggung jawab petugas
router.get('/:id/hospitals', authenticate, async (req, res) => {
  try {
    const [[officer]] = await pool.execute(
      'SELECT id, is_active FROM officers WHERE id = ?',
      [req.params.id]
    );
    if (!officer) {
      return res.status(404).json({ success: false, message: 'Petugas tidak ditemukan.' });
    }

    const [rows] = await pool.execute(
      `SELECT oh.hospital_id, oh.is_primary, oh.assigned_at, oh.is_active,
              h.nama_rs, h.alamat
       FROM officer_hospitals oh
       JOIN hospitals h ON h.id = oh.hospital_id
       WHERE oh.officer_id = ? AND oh.is_active = 1 AND h.is_active = 1
       ORDER BY oh.is_primary DESC, h.nama_rs ASC`,
      [req.params.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[API] GET /officers/:id/hospitals error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil daftar rumah sakit petugas.' });
  }
});

// POST /api/officers/:officerId/hospitals — hubungkan petugas ke RS
router.post('/:officerId/hospitals', authenticate, authorize('admin_pelayanan'), async (req, res) => {
  try {
    const { hospital_id, is_primary = false } = req.body || {};
    const officerId = req.params.officerId;
    const parsedHospitalId =
      hospital_id !== '' && hospital_id !== null && typeof hospital_id !== 'boolean' && !Array.isArray(hospital_id)
        ? Number(hospital_id)
        : NaN;

    if (!Number.isInteger(parsedHospitalId) || parsedHospitalId <= 0) {
      return res.status(400).json({ success: false, message: 'hospital_id wajib diisi dengan angka.' });
    }

    const [[officer]] = await pool.execute(
      'SELECT id, is_active FROM officers WHERE id = ?',
      [officerId]
    );
    if (!officer || !officer.is_active) {
      return res.status(404).json({ success: false, message: 'Petugas tidak ditemukan atau nonaktif.' });
    }

    const [[hospital]] = await pool.execute(
      'SELECT id, is_active FROM hospitals WHERE id = ?',
      [parsedHospitalId]
    );
    if (!hospital || !hospital.is_active) {
      return res.status(404).json({ success: false, message: 'Rumah sakit tidak ditemukan atau nonaktif.' });
    }

    // Re-aktifkan relasi lama bila pernah ada, selain itu buat baru.
    const [result] = await pool.execute(
      `INSERT INTO officer_hospitals (officer_id, hospital_id, is_primary, is_active)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         is_primary = VALUES(is_primary),
         is_active = 1,
         ended_at = NULL,
         assigned_at = NOW()`,
      [officerId, parsedHospitalId, is_primary ? 1 : 0]
    );

    const [[row]] = await pool.execute(
      `SELECT oh.*, h.nama_rs
       FROM officer_hospitals oh
       JOIN hospitals h ON h.id = oh.hospital_id
       WHERE oh.officer_id = ? AND oh.hospital_id = ?`,
      [officerId, parsedHospitalId]
    );
    res.status(result.affectedRows === 1 ? 201 : 200).json({ success: true, data: row });
  } catch (err) {
    console.error('[API] POST /officers/:officerId/hospitals error:', err);
    res.status(500).json({ success: false, message: 'Gagal menghubungkan petugas ke rumah sakit.' });
  }
});

// DELETE /api/officers/:officerId/hospitals/:hospitalId — nonaktifkan relasi
router.delete('/:officerId/hospitals/:hospitalId', authenticate, authorize('admin_pelayanan'), async (req, res) => {
  try {
    const [result] = await pool.execute(
      `UPDATE officer_hospitals
       SET is_active = 0, ended_at = NOW()
       WHERE officer_id = ? AND hospital_id = ? AND is_active = 1`,
      [req.params.officerId, req.params.hospitalId]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Relasi petugas-rumah sakit tidak ditemukan.' });
    }
    res.json({ success: true, message: 'Petugas dilepas dari rumah sakit.' });
  } catch (err) {
    console.error('[API] DELETE /officers/:officerId/hospitals error:', err);
    res.status(500).json({ success: false, message: 'Gagal melepas petugas dari rumah sakit.' });
  }
});

router._helpers = { isValidOfficerPhone, pickOfficerPayload };

module.exports = router;
