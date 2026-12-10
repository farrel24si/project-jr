const express = require('express');
const path = require('path');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
const uploadsDir = path.resolve(__dirname, '..', '..', 'uploads');
const avatarsDir = path.resolve(uploadsDir, 'avatars');

router.get('/avatars/:filename', authenticate, (req, res) => {
  const filename = path.basename(req.params.filename);
  if (filename !== req.params.filename || !/^AVATAR_U\d+_\d+\.(jpg|jpeg|png|webp)$/i.test(filename)) {
    return res.status(400).json({ success: false, message: 'Nama file foto profil tidak valid.' });
  }
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'private, max-age=3600');
  return res.sendFile(filename, { root: avatarsDir }, (err) => {
    if (err && !res.headersSent) {
      if (err.code === 'ENOENT') {
        return res.status(404).json({ success: false, message: 'Foto profil tidak ditemukan.' });
      }
      console.error('[API] GET /uploads/avatars/:filename error:', err);
      return res.status(500).json({ success: false, message: 'Gagal membuka foto profil.' });
    }
  });
});

router.get('/:filename', authenticate, async (req, res) => {
  const filename = path.basename(req.params.filename);
  if (filename !== req.params.filename) {
    return res.status(400).json({ success: false, message: 'Nama file tidak valid.' });
  }

  try {
    const fileUrlPath = `/uploads/${filename}`;
    const [[visit]] = await pool.execute(
      `SELECT v.foto_bukti_url, v.foto_surat_rujukan_url, v.foto_surat_kematian_url,
              v.officer_id AS visit_officer_id, c.id AS case_id, c.assigned_officer_id, c.nik AS case_nik
       FROM visits v
       JOIN cases c ON c.id = v.case_id
       WHERE v.foto_bukti_url = ?
          OR v.foto_surat_rujukan_url = ?
          OR v.foto_surat_kematian_url = ?
       LIMIT 1`,
      [fileUrlPath, fileUrlPath, fileUrlPath]
    );

    if (!visit) {
      return res.status(404).json({ success: false, message: 'Bukti foto tidak ditemukan.' });
    }
    if (!['kabag', 'admin_pelayanan'].includes(req.user.role)) {
      const officerIdNum = Number(req.user.officerId);
      if (!Number.isInteger(officerIdNum) || officerIdNum <= 0) {
        return res.status(403).json({ success: false, message: 'Akses bukti foto ditolak.' });
      }
      const isAllowedDirect =
        (visit.assigned_officer_id != null && Number(visit.assigned_officer_id) === officerIdNum) ||
        (visit.visit_officer_id != null && Number(visit.visit_officer_id) === officerIdNum);
      if (!isAllowedDirect) {
        const [[refMatch]] = await pool.execute(
          `SELECT id FROM case_referrals
           WHERE case_id = ? AND (previous_officer_id = ? OR referred_by_officer_id = ?)
           LIMIT 1`,
          [visit.case_id, officerIdNum, officerIdNum]
        );
        let hasSameNikAccess = false;
        const cleanNik = visit.case_nik ? String(visit.case_nik).trim() : '';
        if (!refMatch && /^\d{16}$/.test(cleanNik)) {
          const [[sameNikMatch]] = await pool.execute(
            `SELECT c_same.id
             FROM cases c_same
             WHERE c_same.nik = ?
               AND c_same.id <> ?
               AND (
                 c_same.assigned_officer_id = ?
                 OR EXISTS (SELECT 1 FROM visits v_same WHERE v_same.case_id = c_same.id AND v_same.officer_id = ?)
                 OR EXISTS (SELECT 1 FROM case_referrals r_same WHERE r_same.case_id = c_same.id AND (r_same.previous_officer_id = ? OR r_same.referred_by_officer_id = ?))
               )
             LIMIT 1`,
            [cleanNik, visit.case_id, officerIdNum, officerIdNum, officerIdNum, officerIdNum]
          );
          hasSameNikAccess = Boolean(sameNikMatch);
        }
        if (!refMatch && !hasSameNikAccess) {
          return res.status(403).json({ success: false, message: 'Akses bukti foto ditolak.' });
        }
      }
    }

    res.set('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filename, { root: uploadsDir }, (err) => {
      if (err && !res.headersSent) {
        if (err.code === 'ENOENT') return res.status(404).json({ success: false, message: 'Bukti foto tidak ditemukan.' });
        console.error('[API] GET /uploads/:filename error:', err);
        return res.status(500).json({ success: false, message: 'Gagal membuka bukti foto.' });
      }
    });
  } catch (err) {
    console.error('[API] GET /uploads/:filename error:', err);
    return res.status(500).json({ success: false, message: 'Gagal membuka bukti foto.' });
  }
});

module.exports = router;
