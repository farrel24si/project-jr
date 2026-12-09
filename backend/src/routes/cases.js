const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const { VALID_STATUSES, normalizeDateDDMMYYYY } = require('../bot/parser');
const { insertCaseWithRetry, findOfficerForHospital } = require('../services/caseCreation');
const { notifyNewAssignment } = require('../services/notificationDelivery');

const OPTIONAL_FIELDS = [
  'nomor_laporan', 'ruangan_rs', 'nik', 'umur', 'jenis_kelamin', 'alamat',
  'telepon_korban', 'tgl_laka', 'tgl_masuk', 'kronologi',
  'jenis_laka', 'status_kondisi',
  'status_keterjaminan', 'no_gl', 'tgl_gl'
];

const VALID_KETERJAMINAN = ['Belum Dikonfirmasi', 'Terjamin JR'];
const EDITABLE_CASE_FIELDS = [
  'nama_korban', 'nik', 'umur', 'jenis_kelamin', 'alamat', 'telepon_korban',
  'tgl_laka', 'tgl_masuk', 'kronologi', 'jenis_laka', 'ruangan_rs', 'nomor_laporan'
];

// Rate limiter sederhana untuk lookup NIK (maks 60 req / 10 menit per user/IP)
const LOOKUP_WINDOW_MS = 10 * 60 * 1000;
const LOOKUP_MAX_REQUESTS = 60;
const lookupRateMap = new Map();

function checkLookupNikRateLimit(req, now = Date.now()) {
  if (lookupRateMap.size > 5000) {
    for (const [k, v] of lookupRateMap.entries()) {
      if (now - v.windowStart > LOOKUP_WINDOW_MS) lookupRateMap.delete(k);
    }
  }
  const key = String(req.user?.userId || req.ip || 'anon');
  const entry = lookupRateMap.get(key);
  if (!entry || now - entry.windowStart > LOOKUP_WINDOW_MS) {
    lookupRateMap.set(key, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= LOOKUP_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function normalizeCaseDateInput(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  // Dukungan input YYYY-MM-DD (mis. <input type="date">)
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    return normalizeDateDDMMYYYY(`${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]}`);
  }
  // Dukungan format datetime-local / ISO 8601 dari form UI frontend (misal 2026-11-16T05:30:00.000Z)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      return normalizeDateDDMMYYYY(`${dd}/${mm}/${yyyy}`);
    }
  }
  return normalizeDateDDMMYYYY(trimmed);
}

function validOptionalFields(body) {
  for (const field of ['tgl_laka', 'tgl_masuk', 'tgl_gl']) {
    if (body[field] !== undefined && body[field] !== null && normalizeCaseDateInput(body[field]) === null) return false;
  }
  if (body.umur !== undefined && body.umur !== null && (!Number.isInteger(body.umur) || body.umur < 0 || body.umur > 150)) return false;
  if (body.nik !== undefined && body.nik !== null && String(body.nik).trim() !== '' && !/^\d{16}$/.test(String(body.nik).trim())) return false;
  if (body.jenis_kelamin !== undefined && body.jenis_kelamin !== null && body.jenis_kelamin !== '' && !['Laki-laki', 'Perempuan'].includes(body.jenis_kelamin)) return false;
  if (body.jenis_laka !== undefined && body.jenis_laka !== null && (typeof body.jenis_laka !== 'string' || body.jenis_laka.trim().length > 150)) return false;
  if (body.status_kondisi !== undefined && !VALID_STATUSES.includes(body.status_kondisi)) return false;
  if (body.status_keterjaminan !== undefined && !VALID_KETERJAMINAN.includes(body.status_keterjaminan)) return false;
  if (body.no_gl !== undefined && body.no_gl !== null && String(body.no_gl).length > 50) return false;
  if (body.ruangan_rs !== undefined && body.ruangan_rs !== null && String(body.ruangan_rs).trim().length > 150) return false;
  if (body.nomor_laporan !== undefined && body.nomor_laporan !== null && String(body.nomor_laporan).trim().length > 100) return false;
  if (body.telepon_korban !== undefined && body.telepon_korban !== null && String(body.telepon_korban).trim().length > 30) return false;
  return true;
}

function validatePatchCasePayload(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'Payload tidak valid.' };
  }
  const src = { ...body };
  if (src.lokasi_kejadian !== undefined && src.kronologi === undefined) {
    src.kronologi = src.lokasi_kejadian;
  }
  if (src.usia !== undefined && src.umur === undefined) {
    src.umur = src.usia;
  }

  const updates = {};
  for (const field of EDITABLE_CASE_FIELDS) {
    if (src[field] === undefined) continue;

    if (field === 'nama_korban') {
      const val = typeof src.nama_korban === 'string' ? src.nama_korban.trim() : '';
      if (!val || val.length > 150) {
        return { error: 'nama_korban wajib berupa teks non-kosong maksimal 150 karakter.' };
      }
      updates.nama_korban = val;
    } else if (field === 'nik') {
      if (src.nik === null || String(src.nik).trim() === '') {
        updates.nik = null;
      } else {
        const cleanNik = String(src.nik).trim();
        if (!/^\d{16}$/.test(cleanNik)) {
          return { error: 'NIK harus terdiri dari 16 digit angka.' };
        }
        updates.nik = cleanNik;
      }
    } else if (field === 'umur') {
      if (src.umur === null || src.umur === '') {
        updates.umur = null;
      } else {
        const n = typeof src.umur === 'number' ? src.umur : Number(String(src.umur).trim());
        if (!Number.isInteger(n) || n < 0 || n > 150) {
          return { error: 'umur harus berupa bilangan bulat antara 0 sampai 150.' };
        }
        updates.umur = n;
      }
    } else if (field === 'jenis_kelamin') {
      if (src.jenis_kelamin === null || src.jenis_kelamin === '') {
        updates.jenis_kelamin = null;
      } else if (!['Laki-laki', 'Perempuan'].includes(src.jenis_kelamin)) {
        return { error: 'jenis_kelamin harus Laki-laki atau Perempuan.' };
      } else {
        updates.jenis_kelamin = src.jenis_kelamin;
      }
    } else if (field === 'tgl_laka' || field === 'tgl_masuk') {
      const normalized = normalizeCaseDateInput(src[field]);
      if (src[field] !== null && normalized === null) {
        return { error: `Format ${field} tidak valid. Gunakan DD/MM/YYYY atau YYYY-MM-DD.` };
      }
      updates[field] = normalized === '' || normalized === null ? null : normalized;
    } else if (field === 'jenis_laka') {
      if (src.jenis_laka === null) {
        updates.jenis_laka = 'Belum Diketahui';
      } else if (typeof src.jenis_laka !== 'string' || src.jenis_laka.trim().length > 150) {
        return { error: 'jenis_laka maksimal 150 karakter.' };
      } else {
        updates.jenis_laka = src.jenis_laka.trim() || 'Belum Diketahui';
      }
    } else if (field === 'telepon_korban') {
      const cleanTel = src.telepon_korban === null ? '' : String(src.telepon_korban).trim();
      if (cleanTel.length > 30) {
        return { error: 'telepon_korban maksimal 30 karakter.' };
      }
      updates.telepon_korban = cleanTel || null;
    } else {
      const textVal = src[field] === null ? '' : String(src[field]).trim();
      if ((field === 'ruangan_rs' && textVal.length > 150) || (field === 'nomor_laporan' && textVal.length > 100)) {
        return { error: `${field} terlalu panjang.` };
      }
      updates[field] = textVal || null;
    }
  }

  return { updates };
}

// POST /api/cases — input kasus manual, tanpa notifikasi WhatsApp.
router.post('/', authenticate, authorize('kabag', 'admin_pelayanan', 'petugas'), async (req, res) => {
  try {
    const body = req.body || {};
    const hospitalId = Number(body.hospital_id);
    const cleanNamaKorban = String(body.nama_korban || '').trim();
    if (!Number.isInteger(hospitalId) || hospitalId <= 0 || !cleanNamaKorban) {
      return res.status(400).json({ success: false, message: 'hospital_id dan nama_korban wajib diisi.' });
    }
    if (cleanNamaKorban.length > 150) {
      return res.status(422).json({ success: false, message: 'nama_korban maksimal 150 karakter.' });
    }
    if (!validOptionalFields(body)) {
      const badDateField = ['tgl_laka', 'tgl_masuk', 'tgl_gl'].find(
        (f) => body[f] !== undefined && body[f] !== null && normalizeCaseDateInput(body[f]) === null
      );
      const message = badDateField
        ? `Tanggal ${badDateField} tidak valid. Gunakan format DD/MM/YYYY.`
        : 'Data kasus tidak sesuai schema.';
      return res.status(422).json({ success: false, message });
    }

    const [[hospital]] = await pool.execute(
      'SELECT id, nama_rs FROM hospitals WHERE id = ? AND is_active = 1', [hospitalId]
    );
    if (!hospital) {
      return res.status(404).json({ success: false, message: 'Rumah sakit tidak ditemukan atau tidak aktif.' });
    }

    let assignedOfficer = null;
    if (req.user.role === 'petugas') {
      if (!req.user.officerId) {
        return res.status(403).json({ success: false, message: 'Akun petugas tidak terhubung ke data petugas.' });
      }
      const [[plot]] = await pool.execute(
        `SELECT o.id, o.nama, o.telepon
         FROM officer_hospitals oh JOIN officers o ON o.id = oh.officer_id
         WHERE oh.hospital_id = ? AND oh.officer_id = ? AND oh.is_active = 1 AND o.is_active = 1`,
        [hospitalId, req.user.officerId]
      );
      if (!plot) return res.status(403).json({ success: false, message: 'Rumah sakit tidak diplot ke petugas ini.' });
      assignedOfficer = plot;
    }

    const optionalValues = OPTIONAL_FIELDS.reduce((values, field) => {
      if (['tgl_laka', 'tgl_masuk', 'tgl_gl'].includes(field) && body[field] !== undefined && body[field] !== null) {
        return { ...values, [field]: normalizeCaseDateInput(body[field]) };
      }
      if (field === 'nik') {
        const cleanNik = body.nik !== undefined && body.nik !== null ? String(body.nik).trim() : null;
        return { ...values, nik: cleanNik || null };
      }
      return { ...values, [field]: body[field] };
    }, {});

    const result = await insertCaseWithRetry({
      ...optionalValues,
      hospital_id: hospital.id,
      rumah_sakit: hospital.nama_rs,
      nama_korban: String(body.nama_korban).trim(),
      waktu_lapor_wa: new Date()
    }, ['kabag', 'admin_pelayanan'].includes(req.user.role) ? { autoAssign: true } : { assignedOfficer });

    res.status(201).json({
      success: true,
      data: { case: result.case, visit: result.visit, assigned_officer: result.assignedOfficer }
    });
  } catch (err) {
    console.error('[API] POST /cases error:', err);
    res.status(500).json({ success: false, message: 'Gagal membuat kasus.' });
  }
});


// PATCH /api/cases/:caseId/referrals/:referralId/assignee — override petugas rujukan oleh Kabag / Admin Pelayanan
router.patch('/:caseId/referrals/:referralId/assignee', authenticate, authorize('kabag', 'admin_pelayanan'), async (req, res) => {
  const caseId = Number(req.params.caseId);
  const referralId = Number(req.params.referralId);
  const officerId = Number(req.body?.officer_id);

  if (!Number.isInteger(caseId) || caseId <= 0 || !Number.isInteger(referralId) || referralId <= 0) {
    return res.status(404).json({ success: false, message: 'Kasus atau rujukan tidak valid.' });
  }

  if (!Number.isInteger(officerId) || officerId <= 0) {
    return res.status(422).json({ success: false, message: 'officer_id wajib dan harus berupa ID valid.' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[caseData]] = await conn.execute(
      'SELECT id, nomor_tiket, nama_korban, status_kondisi, status_pemantauan, hospital_id, assigned_officer_id FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );
    if (!caseData) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }
    if (
      caseData.status_pemantauan === 'Selesai Dipantau' ||
      ['Selesai', 'Sudah Pulang', 'Meninggal Dunia'].includes(caseData.status_kondisi)
    ) {
      await conn.rollback().catch(() => {});
      return res.status(422).json({ success: false, message: 'Tidak dapat mengubah petugas rujukan pada kasus yang sudah selesai.' });
    }

    const [[referral]] = await conn.execute(
      'SELECT id, case_id, target_hospital_id, previous_officer_id, new_officer_id, status_rujukan FROM case_referrals WHERE id = ? AND case_id = ? FOR UPDATE',
      [referralId, caseId]
    );
    if (!referral) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Rujukan tidak ditemukan pada kasus ini.' });
    }
    if (
      referral.status_rujukan !== 'Aktif' ||
      Number(referral.target_hospital_id) !== Number(caseData.hospital_id)
    ) {
      await conn.rollback().catch(() => {});
      return res.status(422).json({
        success: false,
        message: 'Hanya rujukan aktif terkini yang dapat di-override petugasnya.'
      });
    }

    const [[plot]] = await conn.execute(
      `SELECT o.id, o.nama, o.telepon, h.nama_rs AS target_hospital_nama
       FROM officer_hospitals oh
       JOIN officers o ON o.id = oh.officer_id
       JOIN hospitals h ON h.id = oh.hospital_id
       WHERE oh.hospital_id = ? AND oh.officer_id = ? AND oh.is_active = 1 AND o.is_active = 1`,
      [referral.target_hospital_id, officerId]
    );
    if (!plot) {
      await conn.rollback().catch(() => {});
      return res.status(422).json({
        success: false,
        message: 'Petugas tidak memiliki plotting aktif di rumah sakit tujuan rujukan.'
      });
    }

    const [[pendingVisit]] = await conn.execute(
      `SELECT id, jadwal_kunjungan FROM visits
       WHERE case_id = ? AND status_kunjungan = 'Menunggu'
       ORDER BY kunjungan_ke DESC LIMIT 1`,
      [caseId]
    );

    await conn.execute(
      'UPDATE cases SET assigned_officer_id = ? WHERE id = ?',
      [officerId, caseId]
    );

    await conn.execute(
      'UPDATE case_referrals SET new_officer_id = ? WHERE id = ?',
      [officerId, referralId]
    );

    await conn.commit();

    // Kirim notifikasi DM WhatsApp ke petugas baru secara non-blocking setelah commit
    if (plot.telepon && pendingVisit) {
      const getSocket = req.app && typeof req.app.get === 'function' ? req.app.get('waSocket') : null;
      const sock = typeof getSocket === 'function' ? getSocket() : null;
      notifyNewAssignment(sock, {
        caseId,
        visitId: pendingVisit.id,
        officerId: plot.id,
        officerName: plot.nama,
        officerPhone: plot.telepon,
        ticket: caseData.nomor_tiket,
        victimName: caseData.nama_korban,
        hospitalName: plot.target_hospital_nama,
        condition: caseData.status_kondisi,
        scheduledAt: pendingVisit.jadwal_kunjungan
      }).catch((notifyErr) => {
        console.error('[API] Gagal kirim notifikasi WA override rujukan:', notifyErr.message);
      });
    }

    return res.json({
      success: true,
      message: 'Petugas rujukan berhasil diperbarui.',
      data: {
        case_id: caseId,
        referral_id: referralId,
        assigned_officer: {
          id: plot.id,
          nama: plot.nama
        }
      }
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] PATCH /cases/:caseId/referrals/:referralId/assignee error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui petugas rujukan.' });
  } finally {
    if (conn) conn.release();
  }
});

// PATCH /api/cases/:id/keterjaminan — update status keterjaminan & data GL
router.patch('/:id/keterjaminan', authenticate, authorize('kabag', 'admin_pelayanan', 'petugas'), async (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return res.status(400).json({ success: false, message: 'ID kasus tidak valid.' });
  }

  const { status_keterjaminan, no_gl, tgl_gl } = req.body || {};

  if (!status_keterjaminan || !VALID_KETERJAMINAN.includes(status_keterjaminan)) {
    return res.status(422).json({
      success: false,
      message: `status_keterjaminan harus salah satu dari: ${VALID_KETERJAMINAN.join(', ')}`
    });
  }

  if (no_gl !== undefined && no_gl !== null && String(no_gl).length > 50) {
    return res.status(422).json({
      success: false,
      message: 'no_gl maksimal 50 karakter.'
    });
  }

  let normalizedTglGl = undefined;
  if (tgl_gl !== undefined) {
    if (tgl_gl === null || String(tgl_gl).trim() === '') {
      normalizedTglGl = null;
    } else {
      normalizedTglGl = normalizeDateDDMMYYYY(tgl_gl);
      if (normalizedTglGl === null) {
        return res.status(422).json({
          success: false,
          message: 'Format tgl_gl tidak valid. Gunakan format DD/MM/YYYY.'
        });
      }
    }
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[existingCase]] = await conn.execute(
      'SELECT id, assigned_officer_id, status_keterjaminan, no_gl, tgl_gl FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );

    if (!existingCase) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    if (req.user.role === 'petugas') {
      const officerIdNum = Number(req.user.officerId);
      if (!Number.isInteger(officerIdNum) || officerIdNum <= 0 || existingCase.assigned_officer_id == null || Number(existingCase.assigned_officer_id) !== officerIdNum) {
        await conn.rollback().catch(() => {});
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
    }

    const nextStatus = status_keterjaminan;
    const nextNoGl = no_gl !== undefined ? (no_gl ? String(no_gl).trim() : null) : existingCase.no_gl;
    const nextTglGl = normalizedTglGl !== undefined ? normalizedTglGl : existingCase.tgl_gl;

    await conn.execute(
      'UPDATE cases SET status_keterjaminan = ?, no_gl = ?, tgl_gl = ? WHERE id = ?',
      [nextStatus, nextNoGl, nextTglGl, caseId]
    );

    await conn.commit();

    return res.json({
      success: true,
      data: {
        id: caseId,
        status_keterjaminan: nextStatus,
        no_gl: nextNoGl,
        tgl_gl: nextTglGl
      }
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] PATCH /cases/:id/keterjaminan error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui keterjaminan kasus.' });
  } finally {
    if (conn) conn.release();
  }
});

function validateMdTimePayload(body, nowMs = Date.now()) {
  const tgl = typeof body?.tanggal_meninggal === 'string' ? body.tanggal_meninggal.trim() : '';
  const jam = typeof body?.jam_meninggal === 'string' ? body.jam_meninggal.trim().replace(/\s*WIB/i, '') : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
    return { error: 'tanggal_meninggal wajib berformat YYYY-MM-DD.' };
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(jam)) {
    return { error: 'jam_meninggal wajib berformat HH:mm (24 jam).' };
  }
  const dt = new Date(`${tgl}T${jam}:00+07:00`);
  if (Number.isNaN(dt.getTime())) {
    return { error: 'Waktu meninggal dunia tidak valid.' };
  }
  if (dt.getTime() > nowMs + 60000) {
    return { error: 'Tanggal dan jam meninggal dunia tidak boleh berada di masa depan.' };
  }
  const dicatatOleh = typeof body?.dicatat_oleh === 'string' && body.dicatat_oleh.trim()
    ? body.dicatat_oleh.trim().slice(0, 150)
    : 'Petugas Jasa Raharja';
  return { tanggal_meninggal: tgl, jam_meninggal: jam, dicatat_oleh: dicatatOleh };
}

// POST /api/cases/:id/reactivate — Aktivasi pemantauan kembali untuk rawat lanjutan (Episode baru)
router.post('/:id/reactivate', authenticate, authorize('petugas', 'admin_pelayanan'), async (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return res.status(400).json({ success: false, message: 'ID kasus tidak valid.' });
  }

  const body = req.body || {};
  let normalizedTglMasuk = null;
  if (body.tanggal_masuk !== undefined && body.tanggal_masuk !== null && String(body.tanggal_masuk).trim() !== '') {
    normalizedTglMasuk = normalizeCaseDateInput(body.tanggal_masuk);
    if (normalizedTglMasuk === null) {
      return res.status(422).json({ success: false, message: 'Format tanggal_masuk tidak valid.' });
    }
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[caseData]] = await conn.execute(
      'SELECT id, nomor_tiket, nama_korban, status_kondisi, hospital_id, rumah_sakit, assigned_officer_id FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );
    if (!caseData) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }
    if (caseData.status_kondisi === 'Meninggal Dunia') {
      await conn.rollback().catch(() => {});
      return res.status(422).json({ success: false, message: 'Kasus Meninggal Dunia tidak dapat diaktifkan kembali.' });
    }

    let targetHospital = null;
    if (body.hospital_id) {
      const hId = Number(body.hospital_id);
      if (Number.isInteger(hId) && hId > 0) {
        [[targetHospital]] = await conn.execute(
          'SELECT id, nama_rs FROM hospitals WHERE id = ? AND is_active = 1',
          [hId]
        );
      }
    } else if (typeof body.rumah_sakit === 'string' && body.rumah_sakit.trim()) {
      [[targetHospital]] = await conn.execute(
        'SELECT id, nama_rs FROM hospitals WHERE LOWER(TRIM(nama_rs)) = LOWER(TRIM(?)) AND is_active = 1 LIMIT 1',
        [body.rumah_sakit]
      );
    } else if (caseData.hospital_id) {
      [[targetHospital]] = await conn.execute(
        'SELECT id, nama_rs FROM hospitals WHERE id = ? AND is_active = 1',
        [caseData.hospital_id]
      );
    }

    if (!targetHospital) {
      await conn.rollback().catch(() => {});
      return res.status(422).json({ success: false, message: 'Rumah sakit rawat lanjutan tidak ditemukan atau tidak aktif.' });
    }

    let targetOfficer = null;
    if (req.user.role === 'petugas' && req.user.officerId) {
      const [[selfPlot]] = await conn.execute(
        `SELECT o.id, o.nama, o.telepon
         FROM officer_hospitals oh
         JOIN officers o ON o.id = oh.officer_id
         WHERE oh.hospital_id = ? AND oh.officer_id = ? AND oh.is_active = 1 AND o.is_active = 1`,
        [targetHospital.id, req.user.officerId]
      );
      if (selfPlot) {
        targetOfficer = selfPlot;
      }
    }
    if (!targetOfficer) {
      targetOfficer = await findOfficerForHospital(conn, targetHospital.id);
    }
    const targetOfficerId = targetOfficer ? (targetOfficer.officer_id || targetOfficer.id) : null;

    await conn.execute(
      `UPDATE cases SET
         hospital_id = ?,
         rumah_sakit = ?,
         assigned_officer_id = ?,
         status_kondisi = 'Rawat Inap',
         status_pemantauan = 'Belum Dikunjungi',
         tgl_masuk = COALESCE(?, tgl_masuk)
       WHERE id = ?`,
      [targetHospital.id, targetHospital.nama_rs, targetOfficerId, normalizedTglMasuk || null, caseId]
    );

    await conn.execute("DELETE FROM visits WHERE case_id = ? AND status_kunjungan = 'Menunggu'", [caseId]);
    const [[maxRow]] = await conn.execute(
      'SELECT COALESCE(MAX(kunjungan_ke), 0) AS max_ke FROM visits WHERE case_id = ?',
      [caseId]
    );
    const maxKe = Number(maxRow?.max_ke || 0);
    const cleanCatatan = typeof body.catatan === 'string' && body.catatan.trim()
      ? body.catatan.trim().slice(0, 1000)
      : `Pasien kembali menjalani rawat lanjutan di ${targetHospital.nama_rs}.`;

    await conn.execute(
      `INSERT INTO visits
         (case_id, officer_id, kunjungan_ke, jadwal_kunjungan, waktu_aktual_kunjungan, status_kunjungan, catatan_kondisi)
       VALUES (?, ?, ?, NOW(), NOW(), 'Selesai Tepat Waktu', ?)`,
      [caseId, req.user.officerId || targetOfficerId || null, maxKe + 1, `[AKTIVASI_ULANG] ${cleanCatatan}`]
    );

    const [nextVisitRes] = await conn.execute(
      `INSERT INTO visits (case_id, kunjungan_ke, jadwal_kunjungan, status_kunjungan)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 72 HOUR), 'Menunggu')`,
      [caseId, maxKe + 2]
    );

    await conn.commit();

    if (targetOfficer && targetOfficer.telepon && nextVisitRes.insertId) {
      const getSocket = req.app && typeof req.app.get === 'function' ? req.app.get('waSocket') : null;
      const sock = typeof getSocket === 'function' ? getSocket() : null;
      notifyNewAssignment(sock, {
        caseId,
        visitId: nextVisitRes.insertId,
        officerId: targetOfficerId,
        officerName: targetOfficer.nama,
        officerPhone: targetOfficer.telepon,
        ticket: caseData.nomor_tiket,
        victimName: caseData.nama_korban,
        hospitalName: targetHospital.nama_rs,
        condition: 'Rawat Inap',
        scheduledAt: new Date(Date.now() + 72 * 60 * 60 * 1000)
      }).catch((notifyErr) => {
        console.error('[API] Gagal kirim notifikasi WA aktivasi ulang:', notifyErr.message);
      });
    }

    return res.json({
      success: true,
      message: 'Pemantauan kasus berhasil diaktifkan kembali.',
      data: {
        case_id: caseId,
        hospital_id: targetHospital.id,
        rumah_sakit: targetHospital.nama_rs,
        assigned_officer_id: targetOfficerId,
        visit_id: nextVisitRes.insertId
      }
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] POST /cases/:id/reactivate error:', err);
    return res.status(500).json({ success: false, message: 'Gagal mengaktifkan pemantauan kembali.' });
  } finally {
    if (conn) conn.release();
  }
});

// PATCH /api/cases/:id/md-time — Perbarui tanggal & jam meninggal dunia di MySQL
router.patch('/:id/md-time', authenticate, authorize('petugas', 'admin_pelayanan'), async (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return res.status(400).json({ success: false, message: 'ID kasus tidak valid.' });
  }

  const parsedMd = validateMdTimePayload(req.body);
  if (parsedMd.error) {
    return res.status(422).json({ success: false, message: parsedMd.error });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[existingCase]] = await conn.execute(
      'SELECT id, assigned_officer_id FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );
    if (!existingCase) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    if (req.user.role === 'petugas') {
      const officerIdNum = Number(req.user.officerId);
      if (
        !Number.isInteger(officerIdNum) ||
        officerIdNum <= 0 ||
        existingCase.assigned_officer_id == null ||
        Number(existingCase.assigned_officer_id) !== officerIdNum
      ) {
        await conn.rollback().catch(() => {});
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
    }

    const mdTag = `[MD] Tanggal: ${parsedMd.tanggal_meninggal} | Jam: ${parsedMd.jam_meninggal} | Dicatat Oleh: ${parsedMd.dicatat_oleh}.`;
    const [[latestVisit]] = await conn.execute(
      `SELECT id, catatan_kondisi
       FROM visits
       WHERE case_id = ? AND status_kunjungan <> 'Menunggu'
       ORDER BY kunjungan_ke DESC, id DESC
       LIMIT 1
       FOR UPDATE`,
      [caseId]
    );

    if (latestVisit) {
      const prevNote = String(latestVisit.catatan_kondisi || '');
      const updatedNote = /\[MD\][^\n]*/i.test(prevNote)
        ? prevNote.replace(/\[MD\][^\n]*/i, mdTag)
        : (prevNote ? `${mdTag}\n${prevNote}` : mdTag);
      await conn.execute('UPDATE visits SET catatan_kondisi = ? WHERE id = ?', [updatedNote, latestVisit.id]);
    } else {
      const [[maxRow]] = await conn.execute(
        'SELECT COALESCE(MAX(kunjungan_ke), 0) AS max_ke FROM visits WHERE case_id = ?',
        [caseId]
      );
      const maxKe = Number(maxRow?.max_ke || 0);
      await conn.execute(
        `INSERT INTO visits
           (case_id, officer_id, kunjungan_ke, jadwal_kunjungan, waktu_aktual_kunjungan, status_kunjungan, catatan_kondisi)
         VALUES (?, ?, ?, NOW(), NOW(), 'Selesai Tepat Waktu', ?)`,
        [caseId, req.user.officerId || null, maxKe + 1, mdTag]
      );
    }

    await conn.execute(
      "UPDATE cases SET status_kondisi = 'Meninggal Dunia', status_pemantauan = 'Selesai Dipantau' WHERE id = ?",
      [caseId]
    );
    await conn.execute("DELETE FROM visits WHERE case_id = ? AND status_kunjungan = 'Menunggu'", [caseId]);

    await conn.commit();

    return res.json({
      success: true,
      message: 'Waktu meninggal dunia berhasil diperbarui.',
      data: {
        case_id: caseId,
        tanggal_meninggal: parsedMd.tanggal_meninggal,
        jam_meninggal: parsedMd.jam_meninggal,
        dicatat_oleh: parsedMd.dicatat_oleh
      }
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] PATCH /cases/:id/md-time error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui waktu meninggal dunia.' });
  } finally {
    if (conn) conn.release();
  }
});

// PATCH /api/cases/:id — Edit biodata korban (petugas assigned / admin_pelayanan; kabag read-only)
router.patch('/:id', authenticate, authorize('admin_pelayanan', 'petugas'), async (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return res.status(400).json({ success: false, message: 'ID kasus tidak valid.' });
  }

  const { error, updates } = validatePatchCasePayload(req.body);
  if (error) {
    return res.status(422).json({ success: false, message: error });
  }
  const updateEntries = Object.entries(updates);
  if (updateEntries.length === 0) {
    return res.status(400).json({ success: false, message: 'Tidak ada field biodata yang diubah.' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[existingCase]] = await conn.execute(
      'SELECT id, assigned_officer_id FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );
    if (!existingCase) {
      await conn.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    if (req.user.role === 'petugas') {
      const officerIdNum = Number(req.user.officerId);
      if (!Number.isInteger(officerIdNum) || officerIdNum <= 0 || existingCase.assigned_officer_id == null || Number(existingCase.assigned_officer_id) !== officerIdNum) {
        await conn.rollback().catch(() => {});
        return res.status(403).json({ success: false, message: 'Akses ditolak. Hanya petugas penanggung jawab yang dapat mengedit data korban.' });
      }
    }

    const setClauses = updateEntries.map(([field]) => `${field} = ?`);
    const values = updateEntries.map(([, val]) => val);
    values.push(caseId);

    await conn.execute(`UPDATE cases SET ${setClauses.join(', ')} WHERE id = ?`, values);
    const [[updatedCase]] = await conn.execute('SELECT * FROM cases WHERE id = ?', [caseId]);
    await conn.commit();

    return res.json({ success: true, data: updatedCase });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[API] PATCH /cases/:id error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui data korban.' });
  } finally {
    if (conn) conn.release();
  }
});

// GET /api/cases — semua kasus (kabag & admin_pelayanan semua, petugas hanya assigned)
router.get('/', authenticate, async (req, res) => {
  try {
    const isGlobalReader = ['kabag', 'admin_pelayanan'].includes(req.user.role);
    const params = [];

    let whereClause = '';
    if (!isGlobalReader) {
      const officerIdNum = Number(req.user.officerId);
      if (!Number.isInteger(officerIdNum) || officerIdNum <= 0) {
        return res.json({ success: true, data: [] });
      }
      whereClause = `WHERE (
        c.assigned_officer_id = ?
        OR EXISTS (SELECT 1 FROM visits v_own WHERE v_own.case_id = c.id AND v_own.officer_id = ?)
        OR EXISTS (SELECT 1 FROM case_referrals r_own WHERE r_own.case_id = c.id AND (r_own.previous_officer_id = ? OR r_own.referred_by_officer_id = ?))
        OR (
          c.nik IS NOT NULL AND CHAR_LENGTH(TRIM(c.nik)) = 16 AND c.nik REGEXP '^[0-9]{16}$'
          AND EXISTS (
            SELECT 1 FROM cases c_same
            WHERE c_same.nik = c.nik
              AND (
                c_same.assigned_officer_id = ?
                OR EXISTS (SELECT 1 FROM visits v_same WHERE v_same.case_id = c_same.id AND v_same.officer_id = ?)
                OR EXISTS (SELECT 1 FROM case_referrals r_same WHERE r_same.case_id = c_same.id AND (r_same.previous_officer_id = ? OR r_same.referred_by_officer_id = ?))
              )
          )
        )
      )`;
      params.push(
        officerIdNum, officerIdNum, officerIdNum, officerIdNum,
        officerIdNum, officerIdNum, officerIdNum, officerIdNum
      );
    }

    const [cases] = await pool.execute(`
      SELECT
        c.id, c.nomor_tiket, c.nomor_laporan, c.rumah_sakit, c.hospital_id, c.ruangan_rs,
        c.assigned_officer_id, ao.nama AS assigned_officer_nama,
        c.nama_korban, c.nik, c.umur, c.jenis_kelamin, c.alamat, c.telepon_korban,
        c.tgl_laka, c.tgl_masuk, c.kronologi, c.jenis_laka,
        c.status_kondisi, c.status_pemantauan, c.status_keterjaminan, c.no_gl, c.tgl_gl,
        c.no_pelapor_wa, c.sumber_informasi, c.waktu_lapor_wa, c.created_at,
        h.nama_rs AS hospital_nama, h.latitude AS hospital_lat, h.longitude AS hospital_lng,
        h.radius_meter AS hospital_radius,
        COUNT(CASE WHEN v.status_kunjungan = 'Menunggu' THEN v.id END) AS tugas_menunggu,
        MIN(CASE WHEN v.status_kunjungan = 'Menunggu' THEN v.jadwal_kunjungan END) AS jadwal_berikutnya,
        CASE
          WHEN MIN(CASE WHEN v.status_kunjungan = 'Menunggu' THEN v.jadwal_kunjungan END) < NOW()
          THEN 1 ELSE 0
        END AS is_overdue
      FROM cases c
      LEFT JOIN hospitals h ON h.id = c.hospital_id
      LEFT JOIN officers ao ON ao.id = c.assigned_officer_id
      LEFT JOIN visits v ON v.case_id = c.id
      ${whereClause}
      GROUP BY c.id, h.id, ao.id
      ORDER BY c.waktu_lapor_wa DESC
    `, params);

    res.json({ success: true, data: cases });
  } catch (err) {
    console.error('[API] GET /cases error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil data kasus.' });
  }
});

// GET /api/cases/lookup-nik/:nik — lookup read-only data korban terbaru berdasarkan NIK 16 digit
// Diletakkan di atas GET /:id agar tidak tertangkap sebagai parameter :id.
router.get('/lookup-nik/:nik', authenticate, authorize('kabag', 'admin_pelayanan', 'petugas'), async (req, res) => {
  if (!checkLookupNikRateLimit(req)) {
    return res.status(429).json({
      success: false,
      message: 'Terlalu banyak permintaan pencarian NIK. Silakan coba lagi beberapa saat.'
    });
  }
  const nik = String(req.params.nik || '').trim();
  if (!/^\d{16}$/.test(nik)) {
    return res.status(400).json({
      success: false,
      message: 'NIK harus terdiri dari tepat 16 digit angka.'
    });
  }

  try {
    const [[row]] = await pool.execute(
      `SELECT c.id, c.nomor_tiket, c.nik, c.nama_korban, c.umur, c.jenis_kelamin,
              c.telepon_korban, c.alamat, c.tgl_laka, c.tgl_masuk, c.kronologi,
              c.rumah_sakit, c.hospital_id, c.status_kondisi, c.status_pemantauan,
              c.waktu_lapor_wa, c.created_at
       FROM cases c
       WHERE c.nik = ?
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT 1`,
      [nik]
    );

    if (!row) {
      return res.json({ success: true, found: false, data: null });
    }

    return res.json({ success: true, found: true, data: row });
  } catch (err) {
    console.error('[API] GET /cases/lookup-nik/:nik error:', err);
    return res.status(500).json({ success: false, message: 'Gagal mencari data korban berdasarkan NIK.' });
  }
});

// GET /api/cases/:id — detail satu kasus + visits + hospital + is_overdue
router.get('/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const isGlobalReader = ['kabag', 'admin_pelayanan'].includes(req.user.role);

    const [[caseData]] = await pool.execute(`
      SELECT c.*,
        h.id AS hospital_db_id, h.nama_rs AS hospital_nama,
        h.alamat AS hospital_alamat,
        h.latitude AS hospital_lat, h.longitude AS hospital_lng,
        h.radius_meter AS hospital_radius,
        ao.nama AS assigned_officer_nama
      FROM cases c
      LEFT JOIN hospitals h ON h.id = c.hospital_id
      LEFT JOIN officers ao ON ao.id = c.assigned_officer_id
      WHERE c.id = ?
    `, [id]);

    if (!caseData) {
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    const [referrals] = await pool.execute(`
      SELECT r.*,
        sh.nama_rs AS source_hospital_nama,
        th.nama_rs AS target_hospital_nama,
        po.nama AS previous_officer_nama,
        no.nama AS new_officer_nama,
        ro.nama AS referred_by_officer_nama
      FROM case_referrals r
      LEFT JOIN hospitals sh ON sh.id = r.source_hospital_id
      LEFT JOIN hospitals th ON th.id = r.target_hospital_id
      LEFT JOIN officers po ON po.id = r.previous_officer_id
      LEFT JOIN officers no ON no.id = r.new_officer_id
      LEFT JOIN officers ro ON ro.id = r.referred_by_officer_id
      WHERE r.case_id = ?
      ORDER BY r.created_at ASC, r.id ASC
    `, [id]);

    const [visits] = await pool.execute(`
      SELECT v.*,
        o.nama AS officer_nama,
        CASE
          WHEN v.status_kunjungan = 'Menunggu' AND v.jadwal_kunjungan < NOW()
          THEN 1 ELSE 0
        END AS is_overdue
      FROM visits v
      LEFT JOIN officers o ON o.id = v.officer_id
      WHERE v.case_id = ?
      ORDER BY v.kunjungan_ke ASC
    `, [id]);

    // Petugas boleh melihat kasus yang di-assign kepadanya, kasus yang pernah ia kunjungi/rujuk,
    // ATAU kasus episode lain dengan NIK 16 digit yang sama (read-only history lintas RS)
    if (!isGlobalReader) {
      const officerIdNum = Number(req.user.officerId);
      if (!Number.isInteger(officerIdNum) || officerIdNum <= 0) {
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
      const isCurrentAssignee = caseData.assigned_officer_id != null && Number(caseData.assigned_officer_id) === officerIdNum;
      const hasVisited = visits.some((v) => v.officer_id != null && Number(v.officer_id) === officerIdNum);
      const hasReferred = referrals.some(
        (r) =>
          (r.previous_officer_id != null && Number(r.previous_officer_id) === officerIdNum) ||
          (r.referred_by_officer_id != null && Number(r.referred_by_officer_id) === officerIdNum)
      );
      let hasSameNikAccess = false;
      const cleanNik = caseData.nik ? String(caseData.nik).trim() : '';
      if (!isCurrentAssignee && !hasVisited && !hasReferred && /^\d{16}$/.test(cleanNik)) {
        const [[sameNikRow]] = await pool.execute(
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
          [cleanNik, caseData.id, officerIdNum, officerIdNum, officerIdNum, officerIdNum]
        );
        hasSameNikAccess = Boolean(sameNikRow);
      }
      if (!isCurrentAssignee && !hasVisited && !hasReferred && !hasSameNikAccess) {
        return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      }
    }

    // Bentuk kontrak hospital sebagai objek terpisah
    const hospital = caseData.hospital_db_id
      ? {
          id: caseData.hospital_db_id,
          nama_rs: caseData.hospital_nama,
          alamat: caseData.hospital_alamat,
          latitude: caseData.hospital_lat,
          longitude: caseData.hospital_lng,
          radius_meter: caseData.hospital_radius
        }
      : null;

    const assignedOfficer = caseData.assigned_officer_id
      ? { id: caseData.assigned_officer_id, nama: caseData.assigned_officer_nama }
      : null;

    // Hapus field join internal, namun pertahankan hospital_lat/lng/radius & assigned_officer_nama
    // agar selaras dengan GET /api/cases saat dipetakan oleh frontend.
    delete caseData.hospital_db_id;
    delete caseData.hospital_nama;
    delete caseData.hospital_alamat;

    res.json({
      success: true,
      data: { case: caseData, hospital, assigned_officer: assignedOfficer, visits, referrals }
    });
  } catch (err) {
    console.error('[API] GET /cases/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengambil detail kasus.' });
  }
});

router._helpers = {
  validOptionalFields,
  normalizeCaseDateInput,
  validatePatchCasePayload,
  validateMdTimePayload,
  checkLookupNikRateLimit
};

module.exports = router;
