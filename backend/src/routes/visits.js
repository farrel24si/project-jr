const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../config/db');
const { haversine } = require('../utils/geo');
const { VALID_STATUSES } = require('../bot/parser');
const { authenticate } = require('../middleware/auth');
const { TERMINAL_STATUSES, findOfficerForHospital } = require('../services/caseCreation');
const { notifyNewAssignment } = require('../services/notificationDelivery');

const router = express.Router();
const uploadDir = path.resolve(__dirname, '..', '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_IMAGE_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const FIELD_FILE_PREFIX = {
  foto_bukti: 'VISIT',
  foto_surat_rujukan: 'SURAT_RUJUKAN',
  foto_surat_kematian: 'SURAT_KEMATIAN'
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    // Ekstensi diturunkan dari MIME yang sudah lolos whitelist, bukan dari nama file klien.
    const ext = ALLOWED_IMAGE_TYPES[file.mimetype] || '.bin';
    const randDigits = String(crypto.randomInt(1000, 10000));
    const prefix = FIELD_FILE_PREFIX[file.fieldname] || 'VISIT';
    cb(null, `${prefix}_${Date.now()}${randDigits}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES[file.mimetype]) return cb(null, true);
    cb(new Error(`File ${file.fieldname || 'foto'} harus berupa JPG, PNG, atau WebP.`));
  }
});

const visitUploadFields = upload.fields([
  { name: 'foto_bukti', maxCount: 1 },
  { name: 'foto_surat_rujukan', maxCount: 1 },
  { name: 'foto_surat_kematian', maxCount: 1 }
]);

function parseBoolean(value) {
  return String(value).toLowerCase() === 'true';
}

function isPhoneConfirmationMethod(metode) {
  return typeof metode === 'string' && /telepon/i.test(metode.trim());
}

function sanitizeBracketTagValue(value, maxLen = 500) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function getUploadedFiles(req) {
  const result = {
    fotoBukti: req.file || null,
    fotoSuratRujukan: null,
    fotoSuratKematian: null,
    all: []
  };
  if (req.file) {
    result.all.push(req.file);
  }
  if (req.files && typeof req.files === 'object') {
    if (Array.isArray(req.files.foto_bukti) && req.files.foto_bukti[0]) {
      result.fotoBukti = req.files.foto_bukti[0];
    }
    if (Array.isArray(req.files.foto_surat_rujukan) && req.files.foto_surat_rujukan[0]) {
      result.fotoSuratRujukan = req.files.foto_surat_rujukan[0];
    }
    if (Array.isArray(req.files.foto_surat_kematian) && req.files.foto_surat_kematian[0]) {
      result.fotoSuratKematian = req.files.foto_surat_kematian[0];
    }
    for (const key of Object.keys(req.files)) {
      if (Array.isArray(req.files[key])) {
        result.all.push(...req.files[key]);
      }
    }
  }
  return result;
}

function deleteUploadedFile(file) {
  if (file?.path) {
    fs.unlink(file.path, () => {});
  }
}

function deleteUploadedFiles(req) {
  const files = getUploadedFiles(req);
  for (const f of files.all) {
    deleteUploadedFile(f);
  }
}

function hasValidImageMagicBytes(buf, mimetype) {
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

function verifyUploadedImageFile(file) {
  if (!file || !file.path) return true;
  let fd;
  try {
    fd = fs.openSync(file.path, 'r');
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    return hasValidImageMagicBytes(header.subarray(0, bytesRead), file.mimetype);
  } catch (_) {
    return false;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }
}

function requirePetugasWithOfficer(req, res, next) {
  if (!req.user || req.user.role !== 'petugas' || !req.user.officerId) {
    return res.status(403).json({
      success: false,
      message: 'Hanya akun petugas yang terhubung ke data petugas dapat submit kunjungan.'
    });
  }
  next();
}

router.post('/:visitId/submit', authenticate, requirePetugasWithOfficer, visitUploadFields, async (req, res) => {
  const { visitId } = req.params;
  const body = req.body || {};
  const uploadedFiles = getUploadedFiles(req);
  let conn;

  try {
    for (const fileItem of uploadedFiles.all) {
      if (!verifyUploadedImageFile(fileItem)) {
        deleteUploadedFiles(req);
        return res.status(400).json({
          success: false,
          message: `Isi file ${fileItem.fieldname || 'foto'} tidak sesuai format JPG, PNG, atau WebP.`
        });
      }
    }

    const isPhoneMethod = isPhoneConfirmationMethod(body.metode_pemantauan);
    const isCoordPresent = (v) =>
      v !== undefined && v !== null && String(v).trim() !== '' && typeof v !== 'boolean' && !Array.isArray(v);
    const hasLatInput = isCoordPresent(body.lat_petugas);
    const hasLngInput = isCoordPresent(body.lng_petugas);
    const lat = hasLatInput ? Number(body.lat_petugas) : null;
    const lng = hasLngInput ? Number(body.lng_petugas) : null;
    const hasBothCoords = hasLatInput && hasLngInput;

    if (!isPhoneMethod) {
      if (
        !body.case_id ||
        !hasBothCoords ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        deleteUploadedFiles(req);
        return res.status(400).json({
          success: false,
          message: 'case_id, lat_petugas, dan lng_petugas wajib diisi dengan nilai valid.'
        });
      }
    } else {
      if (!body.case_id) {
        deleteUploadedFiles(req);
        return res.status(400).json({
          success: false,
          message: 'case_id wajib diisi.'
        });
      }
      if (
        hasLatInput !== hasLngInput ||
        (hasBothCoords && (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180))
      ) {
        deleteUploadedFiles(req);
        return res.status(400).json({
          success: false,
          message: 'Koordinat lat_petugas dan lng_petugas harus diisi lengkap dan valid.'
        });
      }
    }

    if (
      body.status_kondisi_terbaru &&
      !VALID_STATUSES.includes(body.status_kondisi_terbaru)
    ) {
      deleteUploadedFiles(req);
      return res.status(422).json({
        success: false,
        message: 'status_kondisi_terbaru tidak valid.'
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[visit]] = await conn.execute(
      'SELECT * FROM visits WHERE id = ? FOR UPDATE',
      [visitId]
    );

    if (!visit) {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(404).json({ success: false, message: 'Kunjungan tidak ditemukan.' });
    }

    if (String(visit.case_id) !== String(body.case_id)) {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(400).json({ success: false, message: 'case_id tidak cocok dengan kunjungan.' });
    }

    if (visit.status_kunjungan !== 'Menunggu') {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(409).json({ success: false, message: 'Kunjungan ini sudah selesai.' });
    }

    const [[caseData]] = await conn.execute(
      'SELECT * FROM cases WHERE id = ? FOR UPDATE',
      [visit.case_id]
    );

    if (!caseData) {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    if (String(caseData.assigned_officer_id) !== String(req.user.officerId)) {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(403).json({ success: false, message: 'Kasus ini tidak ditugaskan kepada Anda.' });
    }

    const [[hospital]] = caseData.hospital_id
      ? await conn.execute('SELECT * FROM hospitals WHERE id = ? AND is_active = 1 LIMIT 1', [caseData.hospital_id])
      : [[null]];

    if (!hospital || hospital.latitude === null || hospital.longitude === null) {
      await conn.rollback();
      deleteUploadedFiles(req);
      return res.status(422).json({ success: false, message: 'Master rumah sakit kasus belum valid/aktif; kunjungan tidak dapat disubmit.' });
    }

    // Untuk Konfirmasi Telepon tanpa koordinat, lewati perhitungan jarak RS.
    const jarakDariRs = hasBothCoords
      ? Math.round(haversine(lat, lng, Number(hospital.latitude), Number(hospital.longitude)))
      : null;

    const isOutsideHospitalRadius = hasBothCoords && jarakDariRs !== null
      ? jarakDariRs > hospital.radius_meter
      : false;

    // GPS dapat meleset di dalam gedung; catat penyimpangan sebagai alert, bukan blokir submit.
    const verificationAlert = isOutsideHospitalRadius
      ? `Lokasi GPS berada di luar radius RS (jarak ${jarakDariRs} meter, batas ${hospital.radius_meter} meter). Perlu verifikasi manual.`
      : null;

    const isReferral = body.status_kondisi_terbaru === 'Dirujuk ke RS Lain';
    let targetHospital = null;
    let targetOfficer = null;
    const rawTargetHospitalId = body.rujukan_hospital_id;
    const targetHospitalId =
      rawTargetHospitalId !== '' && rawTargetHospitalId !== null && typeof rawTargetHospitalId !== 'boolean'
        ? Number(rawTargetHospitalId)
        : NaN;
    if (isReferral) {
      if (!Number.isInteger(targetHospitalId) || targetHospitalId <= 0) {
        await conn.rollback();
        deleteUploadedFiles(req);
        return res.status(422).json({ success: false, message: 'rujukan_hospital_id wajib untuk rujukan.' });
      }
      if (targetHospitalId === Number(caseData.hospital_id)) {
        await conn.rollback();
        deleteUploadedFiles(req);
        return res.status(422).json({ success: false, message: 'Rumah sakit rujukan harus berbeda.' });
      }
      [[targetHospital]] = await conn.execute(
        'SELECT id, nama_rs FROM hospitals WHERE id = ? AND is_active = 1 FOR UPDATE', [targetHospitalId]
      );
      if (!targetHospital) {
        await conn.rollback();
        deleteUploadedFiles(req);
        return res.status(422).json({ success: false, message: 'Rumah sakit rujukan tidak ditemukan atau tidak aktif.' });
      }
      targetOfficer = await findOfficerForHospital(conn, targetHospitalId);
    }

    const now = new Date();
    const statusSla = now <= new Date(visit.jadwal_kunjungan)
      ? 'Selesai Tepat Waktu'
      : 'Selesai Terlambat';
    const fotoUrl = uploadedFiles.fotoBukti ? `/uploads/${uploadedFiles.fotoBukti.filename}` : null;
    const fotoSuratRujukanUrl = uploadedFiles.fotoSuratRujukan ? `/uploads/${uploadedFiles.fotoSuratRujukan.filename}` : null;
    const fotoSuratKematianUrl = uploadedFiles.fotoSuratKematian ? `/uploads/${uploadedFiles.fotoSuratKematian.filename}` : null;
    const statusTerbaru = body.status_kondisi_terbaru || caseData.status_kondisi;

    const alasanTerlambat = sanitizeBracketTagValue(body.alasan_terlambat, 500);
    let catatanKondisi = typeof body.catatan_kondisi === 'string' && body.catatan_kondisi.trim()
      ? body.catatan_kondisi.trim()
      : null;
    if (alasanTerlambat && (!catatanKondisi || !/\[Alasan Terlambat:/i.test(catatanKondisi))) {
      catatanKondisi = catatanKondisi
        ? `[Alasan Terlambat: ${alasanTerlambat}] ${catatanKondisi}`
        : `[Alasan Terlambat: ${alasanTerlambat}]`;
    }
    if (typeof body.metode_pemantauan === 'string' && body.metode_pemantauan.trim()) {
      const metodeClean = body.metode_pemantauan.trim();
      if (!catatanKondisi) {
        catatanKondisi = `[Metode: ${metodeClean}]`;
      } else if (!catatanKondisi.includes('[Metode:')) {
        catatanKondisi = `[Metode: ${metodeClean}] ${catatanKondisi}`;
      }
    }

    await conn.execute(
      `UPDATE visits SET
        officer_id = ?,
        waktu_aktual_kunjungan = ?,
        kondisi_korban = ?,
        cek_komunikasi_keluarga = ?,
        cek_edukasi_santunan = ?,
        cek_arahan_lp = ?,
        catatan_kondisi = ?,
        foto_bukti_url = ?,
        foto_surat_rujukan_url = ?,
        foto_surat_kematian_url = ?,
        lat_petugas = ?,
        lng_petugas = ?,
        jarak_dari_rs_meter = ?,
        status_kunjungan = ?
      WHERE id = ?`,
      [
        req.user.officerId,
        now,
        statusTerbaru,
        parseBoolean(body.cek_komunikasi_keluarga),
        parseBoolean(body.cek_edukasi_santunan),
        parseBoolean(body.cek_arahan_lp),
        catatanKondisi,
        fotoUrl,
        fotoSuratRujukanUrl,
        fotoSuratKematianUrl,
        lat,
        lng,
        jarakDariRs,
        statusSla,
        visitId
      ]
    );

    let targetVisitId = null;
    const nextScheduleAt = new Date(now.getTime() + 72 * 3600 * 1000);

    if (isReferral) {
      await conn.execute(
        `UPDATE cases SET
           hospital_id = ?,
           rumah_sakit = ?,
           status_kondisi = ?,
           status_pemantauan = 'Pemantauan Aktif',
           assigned_officer_id = ?
         WHERE id = ?`,
        [targetHospital.id, targetHospital.nama_rs, statusTerbaru, targetOfficer?.id || null, caseData.id]
      );
      await conn.execute(
        "UPDATE case_referrals SET status_rujukan = 'Selesai' WHERE case_id = ? AND status_rujukan = 'Aktif'",
        [caseData.id]
      );
      const [history] = await conn.execute(
        `INSERT INTO case_referrals
         (case_id, source_hospital_id, target_hospital_id, previous_officer_id, new_officer_id,
          referred_by_officer_id, alasan_rujukan, catatan_rujukan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [caseData.id, caseData.hospital_id, targetHospital.id, caseData.assigned_officer_id,
          targetOfficer?.id || null, req.user.officerId, body.alasan_rujukan || null, body.catatan_rujukan || null, now]
      );
      if (!TERMINAL_STATUSES.includes(statusTerbaru)) {
        const [nextVisitRes] = await conn.execute(
          `INSERT INTO visits (case_id, kunjungan_ke, jadwal_kunjungan, status_kunjungan)
           VALUES (?, ?, DATE_ADD(?, INTERVAL 72 HOUR), 'Menunggu')`,
          [caseData.id, visit.kunjungan_ke + 1, now]
        );
        targetVisitId = nextVisitRes.insertId;
      }
      caseData.referralId = history.insertId;
    } else {
      const isTerminal = TERMINAL_STATUSES.includes(statusTerbaru);
      const nextStatusPemantauan = isTerminal ? 'Selesai Dipantau' : 'Pemantauan Aktif';

      await conn.execute(
        `UPDATE cases SET
           status_kondisi = ?,
           status_pemantauan = ?
         WHERE id = ?`,
        [statusTerbaru, nextStatusPemantauan, caseData.id]
      );

      if (!isTerminal) {
        await conn.execute(
          `INSERT INTO visits (case_id, kunjungan_ke, jadwal_kunjungan, status_kunjungan)
           VALUES (?, ?, DATE_ADD(?, INTERVAL 72 HOUR), 'Menunggu')`,
          [caseData.id, visit.kunjungan_ke + 1, now]
        );
      }
    }

    await conn.commit();

    // Kirim notifikasi DM WhatsApp ke petugas tujuan rujukan secara non-blocking setelah commit
    if (isReferral && targetOfficer && targetOfficer.telepon && targetVisitId) {
      const getSocket = req.app && typeof req.app.get === 'function' ? req.app.get('waSocket') : null;
      const sock = typeof getSocket === 'function' ? getSocket() : null;
      notifyNewAssignment(sock, {
        caseId: caseData.id,
        visitId: targetVisitId,
        officerId: targetOfficer.id,
        officerName: targetOfficer.nama,
        officerPhone: targetOfficer.telepon,
        ticket: caseData.nomor_tiket,
        victimName: caseData.nama_korban,
        hospitalName: targetHospital.nama_rs,
        condition: statusTerbaru,
        scheduledAt: nextScheduleAt
      }).catch((notifyErr) => {
        console.error('[API] Gagal kirim notifikasi WA rujukan ke petugas tujuan:', notifyErr.message);
      });
    }

    res.json({
      success: true,
      message: isOutsideHospitalRadius
        ? 'Kunjungan berhasil disubmit dengan catatan lokasi di luar radius RS.'
        : 'Kunjungan berhasil disubmit.',
      status_sla: statusSla,
      jarak_dari_rs_meter: jarakDariRs,
      hospital_radius_meter: hospital.radius_meter,
      is_outside_hospital_radius: isOutsideHospitalRadius,
      verification_alert: verificationAlert,
      alasan_terlambat: alasanTerlambat || null,
      foto_bukti_url: fotoUrl,
      foto_surat_rujukan_url: fotoSuratRujukanUrl,
      foto_surat_kematian_url: fotoSuratKematianUrl,
      ...(isReferral ? { referral: {
        id: caseData.referralId,
        target_hospital_id: targetHospital.id,
        assigned_officer: targetOfficer ? { id: targetOfficer.id, nama: targetOfficer.nama } : null,
        unassigned: !targetOfficer
      } } : {})
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    deleteUploadedFiles(req);
    console.error('[API] POST /visits/:visitId/submit error:', err);
    res.status(500).json({ success: false, message: 'Gagal menyimpan kunjungan.' });
  } finally {
    if (conn) conn.release();
  }
});

router.use((err, req, res, next) => {
  deleteUploadedFiles(req);
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, message: 'Ukuran foto maksimal 5 MB.' });
  }
  if (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
  next();
});

router._helpers = { hasValidImageMagicBytes, isPhoneConfirmationMethod, sanitizeBracketTagValue };

module.exports = router;
