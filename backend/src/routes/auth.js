const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { authenticate, JWT_SECRET, JWT_EXPIRES_IN } = require('../middleware/auth');

const router = express.Router();
const avatarsDir = path.resolve(__dirname, '..', '..', 'uploads', 'avatars');
fs.mkdirSync(avatarsDir, { recursive: true });

const ALLOWED_AVATAR_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, avatarsDir),
  filename: (req, file, cb) => {
    const ext = ALLOWED_AVATAR_TYPES[file.mimetype] || '.bin';
    const randDigits = String(crypto.randomInt(1000, 10000));
    const userIdPart = req.user?.userId || '0';
    cb(null, `AVATAR_U${userIdPart}_${Date.now()}${randDigits}${ext}`);
  }
});

const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_AVATAR_TYPES[file.mimetype]) return cb(null, true);
    cb(new Error('Foto profil harus berupa JPG, PNG, atau WebP.'));
  }
});

function hasValidAvatarMagicBytes(buf, mimetype) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mimetype === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimetype === 'image/png') {
    return (
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    );
  }
  if (mimetype === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function deleteAvatarFile(filePath) {
  if (filePath) {
    fs.unlink(filePath, () => {});
  }
}

function validateProfileUpdate(role, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errorStatus: 400, errorMessage: 'Body request tidak valid.' };
  }

  const isManagement = ['kabag', 'admin_pelayanan'].includes(role);
  const restrictedForPetugas = ['nama', 'jabatan', 'cabang', 'wilayah', 'email'];
  if (!isManagement && restrictedForPetugas.some((k) => body[k] !== undefined)) {
    return {
      errorStatus: 403,
      errorMessage: 'Petugas hanya dapat mengubah nomor telepon profilnya sendiri.'
    };
  }

  const userUpdates = {};
  const officerUpdates = {};

  if (body.nama !== undefined) {
    const cleanNama = String(body.nama ?? '').trim();
    if (!cleanNama || cleanNama.length > 150) {
      return { errorStatus: 400, errorMessage: 'Nama harus diisi (maksimal 150 karakter).' };
    }
    userUpdates.nama_lengkap = cleanNama;
    officerUpdates.nama = cleanNama;
  }

  if (body.jabatan !== undefined) {
    const cleanJabatan = String(body.jabatan ?? '').trim();
    if (!cleanJabatan || cleanJabatan.length > 100) {
      return { errorStatus: 400, errorMessage: 'Jabatan harus diisi (maksimal 100 karakter).' };
    }
    userUpdates.jabatan = cleanJabatan;
    officerUpdates.jabatan = cleanJabatan;
  }

  if (body.cabang !== undefined) {
    const cleanCabang = String(body.cabang ?? '').trim();
    if (!cleanCabang || cleanCabang.length > 100) {
      return { errorStatus: 400, errorMessage: 'Unit kerja cabang harus diisi (maksimal 100 karakter).' };
    }
    userUpdates.cabang = cleanCabang;
  }

  if (body.wilayah !== undefined) {
    const cleanWilayah = String(body.wilayah ?? '').trim();
    if (!cleanWilayah || cleanWilayah.length > 100) {
      return { errorStatus: 400, errorMessage: 'Wilayah kerja harus diisi (maksimal 100 karakter).' };
    }
    userUpdates.wilayah = cleanWilayah;
    officerUpdates.wilayah = cleanWilayah;
  }

  if (body.email !== undefined) {
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { errorStatus: 400, errorMessage: 'Format email tidak valid.' };
    }
    userUpdates.email = cleanEmail;
    officerUpdates.email = cleanEmail;
  }

  if (body.telepon !== undefined) {
    const cleanPhone = String(body.telepon ?? '').trim();
    const digits = cleanPhone.replace(/\D/g, '');
    if (
      !cleanPhone ||
      cleanPhone.length > 30 ||
      digits.length < 10 ||
      digits.length > 15 ||
      (!cleanPhone.startsWith('08') && !cleanPhone.startsWith('628') && !cleanPhone.startsWith('+628'))
    ) {
      return {
        errorStatus: 400,
        errorMessage: 'Nomor HP harus diawali 08 atau 628 dan terdiri dari 10-15 digit.'
      };
    }
    userUpdates.telepon = cleanPhone;
    officerUpdates.telepon = cleanPhone;
  }

  if (Object.keys(userUpdates).length === 0) {
    return { errorStatus: 400, errorMessage: 'Tidak ada field profil yang diubah.' };
  }

  return { userUpdates, officerUpdates };
}

async function fetchUserProfileById(connOrPool, userId) {
  const [[user]] = await connOrPool.execute(
    `SELECT u.id, u.username, u.role, u.last_login_at, u.officer_id,
            COALESCE(u.nama_lengkap, o.nama) AS nama,
            o.nip,
            COALESCE(u.jabatan, o.jabatan) AS jabatan,
            u.cabang,
            COALESCE(u.wilayah, o.wilayah) AS wilayah,
            COALESCE(u.telepon, o.telepon) AS telepon,
            COALESCE(u.email, o.email) AS email,
            COALESCE(u.avatar_url, o.avatar_url) AS avatar_url
     FROM users u
     LEFT JOIN officers o ON o.id = u.officer_id
     WHERE u.id = ? AND u.is_active = 1`,
    [userId]
  );
  return user || null;
}

// Rate limiter sederhana per IP untuk mencegah brute-force login (maks 15 gagal / 15 menit)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 15;
const failedLoginMap = new Map();

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkLoginRateLimit(ip, now = Date.now()) {
  const entry = failedLoginMap.get(ip);
  if (!entry) return { blocked: false };
  if (now - entry.firstAttemptAt > LOGIN_WINDOW_MS) {
    failedLoginMap.delete(ip);
    return { blocked: false };
  }
  return { blocked: entry.count >= MAX_FAILED_ATTEMPTS };
}

function recordFailedLogin(ip, now = Date.now()) {
  if (failedLoginMap.size > 5000) {
    for (const [k, v] of failedLoginMap.entries()) {
      if (now - v.firstAttemptAt > LOGIN_WINDOW_MS) failedLoginMap.delete(k);
    }
  }
  const entry = failedLoginMap.get(ip);
  if (!entry || now - entry.firstAttemptAt > LOGIN_WINDOW_MS) {
    failedLoginMap.set(ip, { count: 1, firstAttemptAt: now });
  } else {
    entry.count += 1;
  }
}

/**
 * POST /api/auth/login
 * Body: { username, password }
 */
router.post('/login', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const rateStatus = checkLoginRateLimit(ip);
    if (rateStatus.blocked) {
      return res.status(429).json({
        success: false,
        message: 'Terlalu banyak percobaan login gagal. Silakan coba lagi beberapa saat.'
      });
    }

    const { username, password } = req.body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ success: false, message: 'username dan password wajib diisi.' });
    }

    const cleanInput = username.trim();
    const emailPrefix = cleanInput.toLowerCase().endsWith('@jasaraharja.co.id')
      ? cleanInput.split('@')[0]
      : cleanInput;

    const [[user]] = await pool.execute(
      `SELECT u.*,
              o.nama AS nama_petugas, o.email AS officer_email, o.telepon AS officer_telepon,
              o.nip AS officer_nip, o.jabatan AS officer_jabatan, o.wilayah AS officer_wilayah,
              o.avatar_url AS officer_avatar_url
       FROM users u
       LEFT JOIN officers o ON o.id = u.officer_id
       WHERE (u.username = ? OR u.username = ? OR LOWER(o.email) = LOWER(?) OR LOWER(u.email) = LOWER(?))
         AND u.is_active = 1
       ORDER BY
         (u.username = ?) DESC,
         (LOWER(COALESCE(u.email, '')) = LOWER(?) OR LOWER(COALESCE(o.email, '')) = LOWER(?)) DESC,
         u.id ASC
       LIMIT 1`,
      [cleanInput, emailPrefix, cleanInput, cleanInput, cleanInput, cleanInput, cleanInput]
    );

    if (!user) {
      recordFailedLogin(ip);
      return res.status(401).json({ success: false, message: 'Username atau password salah.' });
    }

    const passwordValid = await bcrypt.compare(password, user.password_hash);
    if (!passwordValid) {
      recordFailedLogin(ip);
      return res.status(401).json({ success: false, message: 'Username atau password salah.' });
    }

    failedLoginMap.delete(ip);

    // Catat waktu login terakhir (non-blocking)
    pool.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]).catch(() => {});

    const jwtPayload = {
      userId: user.id,
      officerId: user.officer_id || null,
      username: user.username,
      role: user.role,
      nama: user.nama_lengkap || user.nama_petugas || user.username,
      email: user.email || user.officer_email || null,
      telepon: user.telepon || user.officer_telepon || null,
      nip: user.officer_nip || null
    };

    const token = jwt.sign(jwtPayload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

    res.json({
      success: true,
      token,
      user: {
        ...jwtPayload,
        jabatan: user.jabatan || user.officer_jabatan || null,
        cabang: user.cabang || null,
        wilayah: user.wilayah || user.officer_wilayah || null,
        avatar_url: user.avatar_url || user.officer_avatar_url || null
      }
    });
  } catch (err) {
    console.error('[AUTH] POST /login error:', err);
    res.status(500).json({ success: false, message: 'Gagal memproses login.' });
  }
});

/**
 * POST /api/auth/logout
 * Endpoint logout untuk kompatibilitas frontend (stateless JWT)
 */
router.post('/logout', (req, res) => {
  res.json({ success: true, message: 'Logout berhasil.' });
});

/**
 * GET /api/auth/me
 * Header: Authorization: Bearer <token>
 */
router.get('/me', authenticate, async (req, res) => {
  try {
    const user = await fetchUserProfileById(pool, req.user.userId);

    if (!user) {
      return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
    }

    res.json({ success: true, data: user });
  } catch (err) {
    console.error('[AUTH] GET /me error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil data user.' });
  }
});

/**
 * PATCH /api/auth/profile
 * Menyimpan perubahan profil akun aktif ke MySQL agar sinkron lintas perangkat.
 */
router.patch('/profile', authenticate, async (req, res) => {
  const { errorStatus, errorMessage, userUpdates, officerUpdates } = validateProfileUpdate(req.user.role, req.body);
  if (errorStatus) {
    return res.status(errorStatus).json({ success: false, message: errorMessage });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[existingUser]] = await conn.execute(
      'SELECT id, officer_id FROM users WHERE id = ? AND is_active = 1 FOR UPDATE',
      [req.user.userId]
    );
    if (!existingUser) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
    }

    if (userUpdates.email) {
      const [[dupUser]] = await conn.execute(
        'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id <> ? LIMIT 1',
        [userUpdates.email, existingUser.id]
      );
      const [[dupOfficer]] = await conn.execute(
        'SELECT id FROM officers WHERE LOWER(email) = LOWER(?) AND (? IS NULL OR id <> ?) LIMIT 1',
        [userUpdates.email, existingUser.officer_id, existingUser.officer_id]
      );
      if (dupUser || dupOfficer) {
        await conn.rollback().catch(() => {});
        return res.status(409).json({ success: false, message: 'Email sudah digunakan oleh akun lain.' });
      }
    }

    const userClauses = [];
    const userValues = [];
    for (const [col, val] of Object.entries(userUpdates)) {
      userClauses.push(`${col} = ?`);
      userValues.push(val);
    }
    userValues.push(existingUser.id);
    await conn.execute(`UPDATE users SET ${userClauses.join(', ')} WHERE id = ?`, userValues);

    if (existingUser.officer_id && Object.keys(officerUpdates).length > 0) {
      const offClauses = [];
      const offValues = [];
      for (const [col, val] of Object.entries(officerUpdates)) {
        offClauses.push(`${col} = ?`);
        offValues.push(val);
      }
      offValues.push(existingUser.officer_id);
      await conn.execute(`UPDATE officers SET ${offClauses.join(', ')} WHERE id = ?`, offValues);
    }

    const updatedProfile = await fetchUserProfileById(conn, existingUser.id);
    await conn.commit();

    res.json({
      success: true,
      message: 'Profil berhasil diperbarui.',
      data: updatedProfile
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Email sudah digunakan oleh akun lain.' });
    }
    console.error('[AUTH] PATCH /profile error:', err);
    res.status(500).json({ success: false, message: 'Gagal memperbarui profil.' });
  } finally {
    if (conn) conn.release();
  }
});

/**
 * POST /api/auth/avatar
 * Unggah foto profil user aktif ke uploads/avatars/ & simpan path ke MySQL.
 */
router.post(
  '/avatar',
  authenticate,
  (req, res, next) => {
    avatarUpload.single('avatar')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ success: false, message: 'Ukuran foto profil maksimal 2 MB.' });
      }
      return res.status(400).json({ success: false, message: err.message || 'Gagal mengunggah foto profil.' });
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'File foto profil (avatar) wajib diunggah.' });
    }

    let conn;
    try {
      const headerBuf = fs.readFileSync(req.file.path).subarray(0, 12);
      if (!hasValidAvatarMagicBytes(headerBuf, req.file.mimetype)) {
        deleteAvatarFile(req.file.path);
        return res.status(400).json({ success: false, message: 'Isi file bukan gambar JPG, PNG, atau WebP yang valid.' });
      }

      const newAvatarUrl = `/uploads/avatars/${req.file.filename}`;
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [[existingUser]] = await conn.execute(
        'SELECT id, officer_id, avatar_url FROM users WHERE id = ? AND is_active = 1 FOR UPDATE',
        [req.user.userId]
      );
      if (!existingUser) {
        await conn.rollback().catch(() => {});
        deleteAvatarFile(req.file.path);
        return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
      }

      let oldAvatarUrl = existingUser.avatar_url || null;
      if (!oldAvatarUrl && existingUser.officer_id) {
        const [[offRow]] = await conn.execute('SELECT avatar_url FROM officers WHERE id = ?', [existingUser.officer_id]);
        oldAvatarUrl = offRow?.avatar_url || null;
      }

      await conn.execute('UPDATE users SET avatar_url = ? WHERE id = ?', [newAvatarUrl, existingUser.id]);
      if (existingUser.officer_id) {
        await conn.execute('UPDATE officers SET avatar_url = ? WHERE id = ?', [newAvatarUrl, existingUser.officer_id]);
      }

      await conn.commit();

      if (oldAvatarUrl && oldAvatarUrl.startsWith('/uploads/avatars/') && oldAvatarUrl !== newAvatarUrl) {
        const oldBasename = path.basename(oldAvatarUrl);
        deleteAvatarFile(path.join(avatarsDir, oldBasename));
      }

      res.json({
        success: true,
        message: 'Foto profil berhasil diperbarui.',
        data: { avatar_url: newAvatarUrl }
      });
    } catch (err) {
      if (conn) await conn.rollback().catch(() => {});
      deleteAvatarFile(req.file?.path);
      console.error('[AUTH] POST /avatar error:', err);
      res.status(500).json({ success: false, message: 'Gagal menyimpan foto profil.' });
    } finally {
      if (conn) conn.release();
    }
  }
);

router._helpers = { validateProfileUpdate, hasValidAvatarMagicBytes };

module.exports = router;
