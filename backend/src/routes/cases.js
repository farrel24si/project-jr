const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const { VALID_STATUSES, normalizeDateDDMMYYYY } = require('../bot/parser');
const { insertCaseWithRetry } = require('../services/caseCreation');
const { notifyNewAssignment } = require('../services/notificationDelivery');

const OPTIONAL_FIELDS = [
  'nomor_laporan', 'ruangan_rs', 'nik', 'umur', 'jenis_kelamin', 'alamat',
  'telepon_korban', 'tgl_laka', 'tgl_masuk', 'kronologi',
  'jenis_laka', 'status_kondisi',
  'status_keterjaminan', 'no_gl', 'tgl_gl'
];

const VALID_KETERJAMINAN = ['Belum Dikonfirmasi', 'Terjamin JR'];

function normalizeCaseDateInput(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return '';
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
  if (body.umur !== undefined && (!Number.isInteger(body.umur) || body.umur < 0)) return false;
  if (body.nik !== undefined && body.nik !== null && !/^\d{16}$/.test(String(body.nik))) return false;
  if (body.jenis_kelamin !== undefined && body.jenis_kelamin !== null && !['Laki-laki', 'Perempuan'].includes(body.jenis_kelamin)) return false;
  if (body.jenis_laka !== undefined && !['Tunggal', 'Tidak Tunggal', 'Belum Diketahui'].includes(body.jenis_laka)) return false;
  if (body.status_kondisi !== undefined && !VALID_STATUSES.includes(body.status_kondisi)) return false;
  if (body.status_keterjaminan !== undefined && !VALID_KETERJAMINAN.includes(body.status_keterjaminan)) return false;
  if (body.no_gl !== undefined && body.no_gl !== null && String(body.no_gl).length > 50) return false;
  return true;
}

// POST /api/cases — input kasus manual, tanpa notifikasi WhatsApp.
router.post('/', authenticate, authorize('kabag', 'petugas'), async (req, res) => {
  try {
    const body = req.body || {};
    const hospitalId = Number(body.hospital_id);
    if (!Number.isInteger(hospitalId) || hospitalId <= 0 || !String(body.nama_korban || '').trim()) {
      return res.status(400).json({ success: false, message: 'hospital_id dan nama_korban wajib diisi.' });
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

    const result = await insertCaseWithRetry({
      ...OPTIONAL_FIELDS.reduce((values, field) => ({
        ...values,
        [field]: ['tgl_laka', 'tgl_masuk', 'tgl_gl'].includes(field) && body[field] !== undefined && body[field] !== null
          ? normalizeCaseDateInput(body[field])
          : body[field]
      }), {}),
      hospital_id: hospital.id,
      rumah_sakit: hospital.nama_rs,
      nama_korban: String(body.nama_korban).trim(),
      waktu_lapor_wa: new Date()
    }, req.user.role === 'kabag' ? { autoAssign: true } : { assignedOfficer });

    res.status(201).json({
      success: true,
      data: { case: result.case, visit: result.visit, assigned_officer: result.assignedOfficer }
    });
  } catch (err) {
    console.error('[API] POST /cases error:', err);
    res.status(500).json({ success: false, message: 'Gagal membuat kasus.' });
  }
});


// PATCH /api/cases/:caseId/referrals/:referralId/assignee — override petugas rujukan oleh Kabag
router.patch('/:caseId/referrals/:referralId/assignee', authenticate, authorize('kabag'), async (req, res) => {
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
      'SELECT id, nomor_tiket, nama_korban, status_kondisi, hospital_id, assigned_officer_id FROM cases WHERE id = ? FOR UPDATE',
      [caseId]
    );
    if (!caseData) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    const [[referral]] = await conn.execute(
      'SELECT id, case_id, target_hospital_id, previous_officer_id, new_officer_id FROM case_referrals WHERE id = ? AND case_id = ? FOR UPDATE',
      [referralId, caseId]
    );
    if (!referral) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Rujukan tidak ditemukan pada kasus ini.' });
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
      await conn.rollback();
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

    // Kirim notifikasi DM WhatsApp ke petugas baru hasil override Kabag
    if (plot.telepon && pendingVisit) {
      const getSocket = req.app && typeof req.app.get === 'function' ? req.app.get('waSocket') : null;
      const sock = typeof getSocket === 'function' ? getSocket() : null;
      await notifyNewAssignment(sock, {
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
    if (conn) await conn.rollback();
    console.error('[API] PATCH /cases/:caseId/referrals/:referralId/assignee error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui petugas rujukan.' });
  } finally {
    if (conn) conn.release();
  }
});

// PATCH /api/cases/:id/keterjaminan — update status keterjaminan & data GL
router.patch('/:id/keterjaminan', authenticate, authorize('kabag', 'petugas'), async (req, res) => {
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
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Kasus tidak ditemukan.' });
    }

    if (req.user.role === 'petugas') {
      if (!req.user.officerId || String(existingCase.assigned_officer_id) !== String(req.user.officerId)) {
        await conn.rollback();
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
    if (conn) await conn.rollback();
    console.error('[API] PATCH /cases/:id/keterjaminan error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui keterjaminan kasus.' });
  } finally {
    if (conn) conn.release();
  }
});

// GET /api/cases — semua kasus (kabag semua, petugas hanya assigned)
router.get('/', authenticate, async (req, res) => {
  try {
    const isKabag = req.user.role === 'kabag';
    const params = [];

    let whereClause = '';
    if (!isKabag) {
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
        req.user.officerId, req.user.officerId, req.user.officerId, req.user.officerId,
        req.user.officerId, req.user.officerId, req.user.officerId, req.user.officerId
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
router.get('/lookup-nik/:nik', authenticate, authorize('kabag', 'petugas'), async (req, res) => {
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
    const isKabag = req.user.role === 'kabag';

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
    if (!isKabag) {
      const myOffId = String(req.user.officerId || '');
      const isCurrentAssignee = String(caseData.assigned_officer_id || '') === myOffId;
      const hasVisited = visits.some((v) => v.officer_id && String(v.officer_id) === myOffId);
      const hasReferred = referrals.some(
        (r) =>
          (r.previous_officer_id && String(r.previous_officer_id) === myOffId) ||
          (r.referred_by_officer_id && String(r.referred_by_officer_id) === myOffId)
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
          [cleanNik, caseData.id, req.user.officerId, req.user.officerId, req.user.officerId, req.user.officerId]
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

module.exports = router;
