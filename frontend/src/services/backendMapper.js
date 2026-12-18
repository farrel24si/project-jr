/**
 * Mapper antara Tabel Backend MySQL (cases, visits, hospitals)
 * dan Model Data Frontend (victim, activities, visits)
 */

import { getCachedPhoto, cachePhoto } from './photoService.js';
import { MONITORING_STATUS, hasPhysicalVisit } from '../utils/monitoringStatus.js';
import { isSameHospital } from '../utils/referralUtils.js';

const API_BASE = ((typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || '').replace(/\/+$/, '');

/**
 * Membersihkan format nomor telepon agar tidak menampilkan ID internal WhatsApp bot (@lid)
 */
export function cleanPhoneNumber(rawPhone) {
  if (!rawPhone || typeof rawPhone !== 'string') return '—';
  const trimmed = rawPhone.trim();
  if (trimmed.includes('@lid') || trimmed.includes('@s.whatsapp.net') || trimmed.toLowerCase().includes('bot')) {
    return '—';
  }
  let clean = trimmed.replace(/[^0-9+]/g, '');
  if (clean.startsWith('+62')) clean = '0' + clean.slice(3);
  else if (clean.startsWith('62')) clean = '0' + clean.slice(2);
  clean = clean.replace(/[^0-9]/g, '');
  if (clean.length < 8 || clean.length > 15) return '—';
  return clean;
}

/**
 * Membersihkan sumber informasi agar tidak menampilkan teks internal bot WhatsApp
 */
export function cleanSumberInformasi(rawSource) {
  if (!rawSource || typeof rawSource !== 'string') return 'Laporan Masuk Faskes';
  const trimmed = rawSource.trim();
  if (trimmed.toLowerCase().includes('whatsapp') || trimmed.includes('@lid') || trimmed.includes('@s.whatsapp.net')) {
    return 'Laporan Masuk Faskes';
  }
  return trimmed;
}

export const VALID_BACKEND_STATUSES = [
  'Rawat Inap',
  'Luka Ringan',
  'Luka Berat',
  'Meninggal Dunia',
  'Selesai',
  'Masih Dirawat',
  'Sudah Pulang',
  'Belum Dapat Dikonfirmasi',
  'Dirujuk ke RS Lain'
];

/**
 * Parsing robust untuk berbagai format tanggal (ISO, DD/MM/YYYY, YYYY-MM-DD, timestamp)
 * Menjamin tidak menghasilkan NaN saat melakukan komparasi atau pengurutan kronologis.
 */
export function parseDateToTimestamp(dateVal) {
  if (!dateVal) return 0;
  if (typeof dateVal === 'number') return isNaN(dateVal) ? 0 : dateVal;
  if (dateVal instanceof Date) {
    const t = dateVal.getTime();
    return isNaN(t) ? 0 : t;
  }
  const s = String(dateVal).trim();
  if (!s) return 0;

  // Format ISO timestamp (mengandung 'T', mis. 2026-11-28T15:30:00.000Z)
  if (s.includes('T')) {
    const isoTime = new Date(s).getTime();
    if (!isNaN(isoTime)) return isoTime;
  }

  // Format DD/MM/YYYY atau DD-MM-YYYY (standar umum Indonesia dan input WhatsApp Bot)
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    const hour = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
    const minute = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
    const second = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
    return new Date(year, month, day, hour, minute, second).getTime();
  }

  // Format YYYY-MM-DD (standar SQL date / datetime tanpa T)
  const ymdMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10) - 1;
    const day = parseInt(ymdMatch[3], 10);
    const hour = ymdMatch[4] ? parseInt(ymdMatch[4], 10) : 0;
    const minute = ymdMatch[5] ? parseInt(ymdMatch[5], 10) : 0;
    const second = ymdMatch[6] ? parseInt(ymdMatch[6], 10) : 0;
    return new Date(year, month, day, hour, minute, second).getTime();
  }

  const t = new Date(s).getTime();
  return isNaN(t) ? 0 : t;
}

/**
 * Normalisasi status kondisi korban ke ENUM database backend:
 * ENUM('Rawat Inap','Luka Ringan','Luka Berat','Meninggal Dunia','Selesai','Masih Dirawat','Sudah Pulang','Belum Dapat Dikonfirmasi','Dirujuk ke RS Lain')
 */
export function normalizeStatusToBackend(statusRaw) {
  if (!statusRaw) return 'Rawat Inap';
  const s = String(statusRaw).trim();

  if (s === 'MD' || s === 'Meninggal' || s.includes('Meninggal Dunia') || s.includes('MD')) {
    return 'Meninggal Dunia';
  }
  if (s === 'Dirujuk' || s === 'Dirujuk ke RS Lain') {
    return 'Dirujuk ke RS Lain';
  }
  if (s === 'Sudah Pulang' || s === 'Pulang' || s.toLowerCase().includes('tidak bersedia')) {
    return 'Selesai';
  }
  if (s === 'Masih Dirawat') {
    return 'Rawat Inap';
  }
  if (VALID_BACKEND_STATUSES.includes(s)) {
    return s;
  }
  return 'Rawat Inap';
}

/**
 * Konversi base64 DataURL (hasil foto kamera browser) ke object File
 * untuk dikirim via multipart/form-data ke endpoint /api/visits/:visitId/submit
 */
export function dataUrlToFile(dataUrl, filename = 'visit.jpg') {
  if (!dataUrl) return null;
  if (dataUrl instanceof File || (typeof Blob !== 'undefined' && dataUrl instanceof Blob)) {
    return dataUrl;
  }
  try {
    const arr = dataUrl.split(',');
    const mimeMatch = arr[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    const ext = mime === 'image/webp' ? '.webp' : mime === 'image/png' ? '.png' : '.jpg';
    const normalizedFilename = /\.(jpe?g|png|webp)$/i.test(filename)
      ? filename.replace(/\.(jpe?g|png|webp)$/i, ext)
      : `${filename}${ext}`;
    return new File([u8arr], normalizedFilename, { type: mime });
  } catch (err) {
    console.warn('[backendMapper] Gagal konversi dataUrlToFile:', err);
    return null;
  }
}

/**
 * Menghubungkan URL foto bukti dari folder backend /uploads ke URL yang dapat diakses frontend
 */
export function resolvePhotoUrl(fotoUrl) {
  if (!fotoUrl) return null;
  if (typeof fotoUrl === 'string' && (fotoUrl.includes('images.unsplash.com') || fotoUrl.includes('unsplash.com') || fotoUrl.includes('default-visit-photo') || fotoUrl.includes('.svg'))) {
    return null;
  }
  const isUploadPath = typeof fotoUrl === 'string' && (fotoUrl.includes('/uploads/') || fotoUrl.startsWith('uploads/'));
  if (!isUploadPath) {
    const cached = getCachedPhoto(fotoUrl);
    if (cached && typeof cached === 'string' && !cached.includes('/img/visits/')) {
      return cached;
    }
  }
  if (fotoUrl.startsWith('http://') || fotoUrl.startsWith('https://') || fotoUrl.startsWith('data:') || fotoUrl.startsWith('blob:')) {
    return fotoUrl;
  }
  const cleanPath = fotoUrl.startsWith('/') ? fotoUrl : `/${fotoUrl}`;
  return `${API_BASE}${cleanPath}`;
}

/**
 * Memeriksa apakah teks catatan hanya merupakan pengulangan daftar checklist tindakan
 * sehingga tidak tampil ganda di kartu riwayat kunjungan.
 */
export function isNoteDuplicateOfActions(noteText, actionsList) {
  if (!noteText || !Array.isArray(actionsList) || actionsList.length === 0) return false;
  const normNote = String(noteText).toLowerCase().replace(/[.,;\s]+/g, ' ').trim();
  const normActions = actionsList.join(' ').toLowerCase().replace(/[.,;\s]+/g, ' ').trim();
  if (!normNote || normNote === normActions) return true;

  const parts = String(noteText)
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const actionsLower = actionsList.map((a) => String(a || '').trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0 || actionsLower.length === 0) return false;

  return parts.every((p) => actionsLower.some((a) => a === p || a.includes(p) || p.includes(a)));
}

/**
 * Memecah catatan kondisi terstruktur dari backend/kunjungan menjadi komponen ringkas
 * (Mencegah teks panjang berulang dua kali di tampilan riwayat)
 */
export function parseCatatanKondisi(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return {
      kondisi: null,
      metodePemantauan: null,
      isReactivationLog: false,
      rumahSakitAktivasi: null,
      isPenolakanJaminanJR: false,
      tanggalPenolakan: null,
      keteranganPenolakan: null,
      tindakanList: [],
      statusTindakLanjut: null,
      kebutuhanLanjutanList: [],
      catatanTambahan: null,
      namaKeluarga: null,
      hubunganKeluarga: null,
      kontakKeluarga: null,
      perkembanganLuka: null,
      biayaPerawatan: null,
      cleanRingkasan: ''
    };
  }

  const isReactivationLog = /\[AKTIVASI_ULANG\]/i.test(rawText);
  let rumahSakitAktivasi = null;
  if (isReactivationLog) {
    const rsMatch = rawText.match(/RS:\s*([^|.]+)/i);
    if (rsMatch && rsMatch[1]) {
      rumahSakitAktivasi = rsMatch[1].trim();
    }
  }

  let metodePemantauan = null;
  const metodeMatch = rawText.match(/\[Metode:\s*([^\]]+)\]/i);
  if (metodeMatch && metodeMatch[1]) {
    metodePemantauan = /telepon/i.test(metodeMatch[1]) ? 'Konfirmasi Telepon' : 'Kunjungan Langsung';
  }

  let pihakDihubungi = null;
  let namaPihakDihubungi = null;
  let hubunganPihakDihubungi = null;
  const telpMatch = rawText.match(/\[Telepon:\s*([^|\]]+)\|\s*([^|\]]+)\|\s*([^\]]+)\]/i);
  if (telpMatch) {
    pihakDihubungi = telpMatch[1].trim();
    namaPihakDihubungi = telpMatch[2].trim();
    hubunganPihakDihubungi = telpMatch[3].trim();
  }
  const isUnverifiedPhoneMD = /\[INFO_MD_TELEPON_BELUM_VERIFIKASI\]/i.test(rawText);

  let alasanTerlambat = null;
  const terlambatMatch = rawText.match(/\[Alasan Terlambat:\s*([^\]]+)\]/i);
  if (terlambatMatch && terlambatMatch[1]) {
    alasanTerlambat = terlambatMatch[1].trim();
  }

  const s = rawText
    .replace(/\[AKTIVASI_ULANG\]\s*/gi, '')
    .replace(/\[Metode:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[Telepon:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[Alasan Terlambat:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[INFO_MD_TELEPON_BELUM_VERIFIKASI\]\s*/gi, '')
    .trim();
  let kondisi = isReactivationLog ? 'Rawat Inap' : null;
  let tindakanList = [];

  // 0. Ekstrak Penolakan Jaminan Jasa Raharja atau Kondisi Korban
  let isPenolakanJaminanJR = false;
  let tanggalPenolakan = null;
  let keteranganPenolakan = null;

  if (/\[TOLAK_JAMINAN_JR\]/i.test(s) || /tidak bersedia menggunakan jaminan jasa raharja/i.test(s)) {
    isPenolakanJaminanJR = true;
    kondisi = 'Tidak Bersedia Menggunakan Jaminan Jasa Raharja';
    const tMatch = s.match(/Tanggal:\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[^\s|]+)/i);
    const kMatch = s.match(/Keterangan:\s*([^.\n]+(?:\.[^.\n]+)*?)(?=\s*Kondisi:|\s*$)/i);
    if (tMatch && tMatch[1]) tanggalPenolakan = tMatch[1].trim();
    if (kMatch && kMatch[1]) keteranganPenolakan = kMatch[1].trim();
  }

  const kondisiMatch = s.match(/(?:^|\.\s*)Kondisi:\s*([^.]+)/i);
  if (kondisiMatch && kondisiMatch[1] && !isPenolakanJaminanJR) {
    kondisi = kondisiMatch[1].trim();
  }
  let statusTindakLanjut = null;
  let kebutuhanLanjutanList = [];
  let catatanTambahan = null;
  let namaKeluarga = null;
  let hubunganKeluarga = null;
  let kontakKeluarga = null;
  let perkembanganLuka = null;
  let biayaPerawatan = null;

  // 1. Ekstrak Keluarga ditemui: Nama (Hubungan, Telp: xxx)
  const famMatch = s.match(/Keluarga ditemui:\s*([^(]+?)\s*\(([^,)]+)(?:,\s*Telp:\s*([^)]+))?\)/i);
  if (famMatch) {
    namaKeluarga = famMatch[1]?.trim() || null;
    hubunganKeluarga = famMatch[2]?.trim() || null;
    kontakKeluarga = famMatch[3]?.trim() || null;
  }

  // 2. Ekstrak Perkembangan Kondisi / Luka
  const lukaMatch = s.match(/(?:Perkembangan luka|Perkembangan kondisi):\s*([^.]+)/i);
  if (lukaMatch) {
    perkembanganLuka = lukaMatch[1]?.trim() || null;
  }

  // 3. Ekstrak Biaya Perawatan
  const biayaMatch = s.match(/(?:Biaya perawatan|Estimasi biaya):\s*([^.]+)/i);
  if (biayaMatch) {
    biayaPerawatan = biayaMatch[1]?.trim() || null;
  }

  // 4. Ekstrak Tindakan Petugas (izinkan tanda titik di dalam singkatan seperti "dr." / "bag." hingga pemisah bagian berikutnya)
  const tindakanMatch = s.match(
    /Tindakan petugas:\s*(.+?)(?=\.\s*(?:Status tindak lanjut:|Tindak lanjut masih diperlukan:|Catatan:|$)|$)/i
  );
  if (tindakanMatch && tindakanMatch[1]) {
    tindakanList = tindakanMatch[1]
      .replace(/\.+$/, '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }

  // 5. Ekstrak Tindak Lanjut
  if (/Status tindak lanjut:\s*Sudah selesai/i.test(s) || /Tindak lanjut.*selesai/i.test(s)) {
    statusTindakLanjut = 'Sudah Selesai';
  } else if (/Tindak lanjut masih diperlukan:\s*([^.]+)/i.test(s)) {
    statusTindakLanjut = 'Masih Perlu Ditindaklanjuti';
    const matchTl = s.match(/Tindak lanjut masih diperlukan:\s*([^.]+)/i);
    if (matchTl && matchTl[1]) {
      kebutuhanLanjutanList = matchTl[1]
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
    }
  }

  // 6. Ekstrak Catatan Tambahan
  const catatanMatch = s.match(/Catatan:\s*(.+)$/i);
  if (catatanMatch && catatanMatch[1]) {
    catatanTambahan = catatanMatch[1].trim();
  }

  // 7. Ringkasan Singkat (Intinya saja)
  let cleanRingkasan = '';
  if (tindakanList.length > 0) {
    cleanRingkasan = tindakanList.join(', ');
  } else {
    // Bersihkan prefix kondisi jika ada
    cleanRingkasan = s.replace(/^Kondisi:\s*[^.]+\.\s*/i, '').trim() || s;
  }

  return {
    kondisi,
    metodePemantauan,
    pihakDihubungi,
    namaPihakDihubungi,
    hubunganPihakDihubungi,
    isUnverifiedPhoneMD,
    alasanTerlambat,
    isReactivationLog,
    rumahSakitAktivasi,
    isPenolakanJaminanJR,
    tanggalPenolakan,
    keteranganPenolakan,
    tindakanList,
    statusTindakLanjut,
    kebutuhanLanjutanList,
    catatanTambahan,
    namaKeluarga,
    hubunganKeluarga,
    kontakKeluarga,
    perkembanganLuka,
    biayaPerawatan,
    cleanRingkasan
  };
}

/**
 * Pemetaan baris tabel `cases` & `visits` backend ke struktur `victim` frontend
 */
export function mapBackendCaseToVictim(caseData, visitsData = [], registeredOfficers = [], referralsData = []) {
  if (!caseData) return null;

  // Tentukan petugas penanggung jawab berdasarkan backend data atau relasi penugasan rumah sakit
  let rawOfficerId = caseData.assigned_officer_id
    || caseData.assigned_officer?.id
    || caseData.petugas_id
    || null;
  let rawOfficerNama = caseData.assigned_officer_nama
    || caseData.assigned_officer?.nama
    || caseData.nama_petugas
    || null;

  let petugasId = null;
  let namaPetugas = rawOfficerNama;

  // 1. Jika ada ID petugas dari backend, cocokkan ke registeredOfficers (misal ID 1 -> 'PET-01')
  if (rawOfficerId) {
    const rawIdStr = String(rawOfficerId);
    const numRaw = rawIdStr.replace(/\D/g, '');
    const matchedById = Array.isArray(registeredOfficers) && registeredOfficers.find(
      (o) => String(o.id) === rawIdStr ||
        String(o.backendOfficerId) === rawIdStr ||
        String(o.backendId) === rawIdStr ||
        (numRaw && String(o.id).replace(/\D/g, '') === numRaw)
    );
    if (matchedById) {
      petugasId = matchedById.id;
      if (!namaPetugas) namaPetugas = matchedById.nama;
    } else {
      petugasId = Number.isInteger(Number(rawOfficerId))
        ? `PET-${String(rawOfficerId).padStart(2, '0')}`
        : rawIdStr;
    }
  }

  // 2. Gunakan assigned_officer_id dari backend sebagai sumber kebenaran utama.
  // Hanya fallback ke plotting rumah sakit jika data tidak memiliki field assigned_officer_id (misal data lokal).
  const hasExplicitBackendAssignmentField = Object.prototype.hasOwnProperty.call(caseData, 'assigned_officer_id');
  const caseHid = Number(caseData.hospital_id);
  const caseRs = (caseData.rumah_sakit || '').toLowerCase().trim();
  if (!rawOfficerId && !hasExplicitBackendAssignmentField && Array.isArray(registeredOfficers) && registeredOfficers.length > 0) {
    const matchedByHospital = registeredOfficers.find(
      (o) => o.status !== 'Nonaktif' && (
        (caseHid && Array.isArray(o.hospitals) && o.hospitals.some((h) => Number(h.hospital_id || h.id) === caseHid)) ||
        (caseRs && Array.isArray(o.plottingRs) && o.plottingRs.some((rs) => isSameHospital(rs, caseData.rumah_sakit))) ||
        (caseRs && Array.isArray(o.hospitals) && o.hospitals.some((h) => isSameHospital(h.nama_rs, caseData.rumah_sakit)))
      )
    );

    if (matchedByHospital) {
      petugasId = matchedByHospital.id;
      namaPetugas = matchedByHospital.nama;
    } else if (caseHid || caseRs) {
      petugasId = null;
      namaPetugas = 'Belum ada Petugas';
    }
  }

  if (!namaPetugas || namaPetugas === 'Belum Ada Petugas Penanggung Jawab') {
    namaPetugas = 'Belum ada Petugas';
  }

  const rawVisits = Array.isArray(visitsData) ? visitsData : (caseData.visits || []);
  const sortedVisits = [...rawVisits].sort((a, b) => (a.kunjungan_ke || 0) - (b.kunjungan_ke || 0));
  const refsForVisits = (Array.isArray(referralsData) && referralsData.length > 0)
    ? referralsData
    : (Array.isArray(caseData.referrals) ? caseData.referrals : []);
  const refsChronological = [...refsForVisits].sort(
    (a, b) => parseDateToTimestamp(a.created_at || a.tanggal) - parseDateToTimestamp(b.created_at || b.tanggal)
  );

  const findOfficerByHospOrId = (hospName, offId) => {
    if (!Array.isArray(registeredOfficers)) return null;
    if (offId) {
      const byId = registeredOfficers.find(
        (o) => String(o.backendOfficerId) === String(offId) || String(o.backendId) === String(offId) || String(o.id) === String(offId)
      );
      if (byId) return byId;
    }
    if (hospName) {
      return registeredOfficers.find(
        (o) => o.status !== 'Nonaktif' && (
          (Array.isArray(o.plottingRs) && o.plottingRs.some((rs) => isSameHospital(rs, hospName))) ||
          (Array.isArray(o.hospitals) && o.hospitals.some((h) => isSameHospital(h.nama_rs, hospName)))
        )
      ) || null;
    }
    return null;
  };

  // Mapping baris tabel `visits` ke aktivitas riwayat
  const mappedActivities = sortedVisits.map((vis) => {
    const isCompleted = vis.status_kunjungan !== 'Menunggu';
    const visitDate = vis.waktu_aktual_kunjungan || vis.jadwal_kunjungan;
    let fullPhotoUrl = null;
    if (vis.foto_bukti_url) {
      fullPhotoUrl = resolvePhotoUrl(vis.foto_bukti_url);
    } else if (vis.id) {
      const cachedVisitPhoto = getCachedPhoto(`VISIT-${vis.id}`) || getCachedPhoto(`visit_${vis.id}`);
      fullPhotoUrl = cachedVisitPhoto && !String(cachedVisitPhoto).includes('/img/visits/') ? cachedVisitPhoto : null;
    }

    let fullSuratRujukanUrl = null;
    if (vis.foto_surat_rujukan_url) {
      fullSuratRujukanUrl = resolvePhotoUrl(vis.foto_surat_rujukan_url);
    } else if (vis.id) {
      const cachedRefDoc =
        getCachedPhoto(`surat_rujukan_VISIT-${vis.id}`) ||
        getCachedPhoto(`surat_rujukan_case_${vis.case_id}`);
      fullSuratRujukanUrl = cachedRefDoc || null;
    }

    let fullSuratKematianUrl = null;
    if (vis.foto_surat_kematian_url) {
      fullSuratKematianUrl = resolvePhotoUrl(vis.foto_surat_kematian_url);
    } else if (vis.id) {
      const cachedDeathDoc =
        getCachedPhoto(`surat_kematian_VISIT-${vis.id}`) ||
        getCachedPhoto(`surat_kematian_case_${vis.case_id}`);
      fullSuratKematianUrl = cachedDeathDoc || null;
    }

    const parsed = parseCatatanKondisi(vis.catatan_kondisi);
    const hasilTeks = parsed.cleanRingkasan || (isCompleted ? 'Kunjungan selesai dilaksanakan.' : 'Menunggu pelaksanaan kunjungan petugas.');
    const tindakLanjutTeks = parsed.kebutuhanLanjutanList.length > 0
      ? parsed.kebutuhanLanjutanList.join(', ')
      : (parsed.statusTindakLanjut === 'Sudah Selesai' ? 'Tindak lanjut selesai' : (isCompleted ? 'Pemeriksaan kondisi pasien selesai.' : 'Perlu dikunjungi sesuai SLA.'));

    const isLatestVisit = vis.kunjungan_ke === sortedVisits[sortedVisits.length - 1]?.kunjungan_ke;
    let visitKondisi = parsed.kondisi || vis.kondisi_korban;
    if (!visitKondisi) {
      if (isCompleted) {
        const noteWithoutFollowUp = String(vis.catatan_kondisi || '').replace(/Status tindak lanjut:\s*[^.]+/gi, '');
        if (noteWithoutFollowUp && /\bpulang\b|sudah pulang/i.test(noteWithoutFollowUp)) {
          visitKondisi = 'Pulang';
        } else if (noteWithoutFollowUp && /rujuk/i.test(noteWithoutFollowUp)) {
          visitKondisi = 'Dirujuk';
        } else if (isLatestVisit) {
          visitKondisi = caseData.status_kondisi || 'Rawat Inap';
        } else {
          visitKondisi = 'Masih Dirawat';
        }
      } else {
        visitKondisi = 'Menunggu';
      }
    }

    // Tentukan RS & petugas aktual untuk kunjungan ini (mempertahankan data RS asal & petugas asal sebelum rujukan)
    let visitHospital = vis.nama_rs || vis.rumah_sakit || (parsed.isReactivationLog ? parsed.rumahSakitAktivasi : null);
    let visitOfficerName = vis.officer_nama || vis.petugas_nama || null;
    let visitOfficerId = vis.officer_id ? String(vis.officer_id) : null;

    if (!parsed.isReactivationLog && refsChronological.length > 0 && isCompleted) {
      const vTs = parseDateToTimestamp(visitDate || vis.created_at);
      // Cari rujukan paling awal yang terjadi pada/setelah kunjungan ini secara kronologis
      let subsequentRef = refsChronological.find((r) => {
        const refTs = parseDateToTimestamp(r.created_at || r.tanggal);
        if (!refTs || !vTs) return false;
        if (
          vis.officer_id &&
          r.new_officer_id &&
          Number(vis.officer_id) === Number(r.new_officer_id) &&
          Number(vis.officer_id) !== Number(r.previous_officer_id || 0) &&
          vTs > refTs + 2000
        ) {
          return false;
        }
        return vTs <= refTs + 5000;
      });

      const latestRef = refsChronological[refsChronological.length - 1];
      const latestRefTs = latestRef ? parseDateToTimestamp(latestRef.created_at || latestRef.tanggal) : 0;
      const isClearlyPostLatestRefByTargetOfficer = Boolean(
        latestRef &&
        vis.officer_id &&
        latestRef.new_officer_id &&
        Number(vis.officer_id) === Number(latestRef.new_officer_id) &&
        latestRefTs > 0 &&
        vTs > latestRefTs + 5000
      );

      // Fallback berdasarkan petugas asal rujukan apabila timestamp rujukan selisih atau tidak sinkron
      if (!subsequentRef && vis.officer_id && !isClearlyPostLatestRefByTargetOfficer) {
        subsequentRef = refsChronological.find(
          (r) => {
            const prevOffId = r.previous_officer_id || r.referred_by_officer_id;
            return (
              prevOffId &&
              Number(vis.officer_id) === Number(prevOffId) &&
              Number(vis.officer_id) !== Number(r.new_officer_id || 0)
            );
          }
        ) || null;
      }

      // Fallback berdasarkan plotting RS petugas pada kunjungan ini vs RS asal rujukan
      if (!subsequentRef && vis.officer_id && !isClearlyPostLatestRefByTargetOfficer) {
        const visOff = findOfficerByHospOrId(null, vis.officer_id);
        if (visOff) {
          subsequentRef = refsChronological.find((r) => {
            const srcH = r.source_hospital_nama || r.source_hospital?.nama_rs;
            const tgtH = r.target_hospital_nama || r.target_hospital?.nama_rs || caseData.rumah_sakit;
            if (!srcH) return false;
            const handlesSrc =
              (Array.isArray(visOff.plottingRs) && visOff.plottingRs.some((rs) => isSameHospital(rs, srcH))) ||
              (Array.isArray(visOff.hospitals) && visOff.hospitals.some((h) => isSameHospital(h.nama_rs, srcH)));
            const handlesTgt =
              tgtH && (
                (Array.isArray(visOff.plottingRs) && visOff.plottingRs.some((rs) => isSameHospital(rs, tgtH))) ||
                (Array.isArray(visOff.hospitals) && visOff.hospitals.some((h) => isSameHospital(h.nama_rs, tgtH)))
              );
            return handlesSrc && !handlesTgt;
          }) || null;
        }
      }

      if (subsequentRef) {
        const srcHosp = subsequentRef.source_hospital_nama || subsequentRef.source_hospital?.nama_rs || null;
        if (srcHosp) {
          visitHospital = srcHosp;
        }
        const matchedPrevOff = findOfficerByHospOrId(
          visitHospital,
          vis.officer_id ?? subsequentRef.previous_officer_id ?? subsequentRef.prev_officer_id
        );
        visitOfficerName =
          vis.officer_nama ||
          vis.petugas_nama ||
          subsequentRef.previous_officer_nama ||
          subsequentRef.prev_officer_nama ||
          matchedPrevOff?.nama ||
          visitOfficerName;
        if (!visitOfficerId && matchedPrevOff) visitOfficerId = matchedPrevOff.id;
      }
    }

    if (!visitHospital && vis.officer_id && caseData.assigned_officer_id && Number(vis.officer_id) !== Number(caseData.assigned_officer_id)) {
      const originCandidate = caseData.source_hospital_nama || caseData.rumahSakitAsal || null;
      if (originCandidate) {
        visitHospital = originCandidate;
      }
    }

    if (!visitHospital) {
      visitHospital = caseData.rumah_sakit || null;
    }
    if (!visitOfficerName) {
      const matchedVisOff = findOfficerByHospOrId(visitHospital, visitOfficerId);
      visitOfficerName = matchedVisOff?.nama || namaPetugas;
    }

    return {
      id: `VISIT-${vis.id}`,
      visitId: vis.id,
      caseId: vis.case_id,
      kunjunganKe: vis.kunjungan_ke,
      isReactivationLog: Boolean(parsed.isReactivationLog),
      metodePemantauan: parsed.metodePemantauan || 'Kunjungan Langsung',
      pihakDihubungi: parsed.pihakDihubungi || null,
      namaPihakDihubungi: parsed.namaPihakDihubungi || null,
      hubunganPihakDihubungi: parsed.hubunganPihakDihubungi || null,
      isUnverifiedPhoneMD: Boolean(parsed.isUnverifiedPhoneMD),
      alasanTerlambat: parsed.alasanTerlambat || null,
      isNonVisitConfirmation: Boolean(parsed.isReactivationLog || parsed.metodePemantauan === 'Konfirmasi Telepon'),
      jenisAktivitas: parsed.isReactivationLog
        ? 'Aktivasi Pemantauan Kembali (Rawat Lanjutan)'
        : (parsed.metodePemantauan === 'Konfirmasi Telepon'
          ? 'Konfirmasi Melalui Telepon'
          : (vis.kunjungan_ke === 1 ? 'Kunjungan Pertama' : 'Kunjungan Selanjutnya')),
      tanggal: visitDate,
      tanggalKunjungan: visitDate,
      jadwalKunjungan: vis.jadwal_kunjungan,
      waktuAktualKunjungan: vis.waktu_aktual_kunjungan,
      waktuPencatatanSistem: vis.created_at || vis.updated_at || visitDate,
      kondisiKorban: visitKondisi,
      rumahSakit: visitHospital,
      hasilKunjungan: hasilTeks,
      hasilKomunikasi: hasilTeks,
      checklistTindakan: parsed.tindakanList.length > 0 ? parsed.tindakanList : null,
      statusTindakLanjut: parsed.statusTindakLanjut,
      checklistKebutuhanLanjutan: parsed.kebutuhanLanjutanList,
      catatanTambahan: parsed.catatanTambahan,
      namaKeluarga: parsed.namaKeluarga || vis.nama_keluarga || null,
      hubunganKeluarga: parsed.hubunganKeluarga || vis.hubungan_keluarga || null,
      kontakKeluarga: parsed.kontakKeluarga || vis.kontak_keluarga || null,
      perkembanganLuka: parsed.perkembanganLuka || vis.perkembangan_luka || null,
      biayaPerawatan: parsed.biayaPerawatan || vis.biaya_perawatan || null,
      komunikasiKeluarga: vis.cek_komunikasi_keluarga ? 'Ya, komunikasi keluarga terlaksana' : 'Belum terlaksana',
      penyampaianHak: vis.cek_edukasi_santunan ? 'Ya, edukasi santunan disampaikan' : 'Belum disampaikan',
      arahanLp: vis.cek_arahan_lp ? 'Ya, arahan LP diberikan' : 'Belum diberikan',
      cek_komunikasi_keluarga: Boolean(vis.cek_komunikasi_keluarga),
      cek_edukasi_santunan: Boolean(vis.cek_edukasi_santunan),
      cek_arahan_lp: Boolean(vis.cek_arahan_lp),
      catatan_kondisi: vis.catatan_kondisi,
      tindakLanjut: tindakLanjutTeks,
      catatanTindakLanjut: tindakLanjutTeks,
      fotoUrl: fullPhotoUrl,
      foto_bukti_url: vis.foto_bukti_url,
      fotoSuratRujukan: fullSuratRujukanUrl,
      foto_surat_rujukan_url: vis.foto_surat_rujukan_url || null,
      fotoSuratKematian: fullSuratKematianUrl,
      foto_surat_kematian_url: vis.foto_surat_kematian_url || null,
      latitude: vis.lat_petugas !== null && vis.lat_petugas !== undefined ? Number(vis.lat_petugas) : null,
      longitude: vis.lng_petugas !== null && vis.lng_petugas !== undefined ? Number(vis.lng_petugas) : null,
      lat_petugas: vis.lat_petugas !== null && vis.lat_petugas !== undefined ? Number(vis.lat_petugas) : null,
      lng_petugas: vis.lng_petugas !== null && vis.lng_petugas !== undefined ? Number(vis.lng_petugas) : null,
      jarakDariRsMeter: vis.jarak_dari_rs_meter !== null && vis.jarak_dari_rs_meter !== undefined ? Number(vis.jarak_dari_rs_meter) : null,
      jarak_dari_rs_meter: vis.jarak_dari_rs_meter !== null && vis.jarak_dari_rs_meter !== undefined ? Number(vis.jarak_dari_rs_meter) : null,
      akurasiLokasi: vis.akurasi_lokasi_meter !== null && vis.akurasi_lokasi_meter !== undefined ? Number(vis.akurasi_lokasi_meter) : 10,
      akurasi_lokasi_meter: vis.akurasi_lokasi_meter !== null && vis.akurasi_lokasi_meter !== undefined ? Number(vis.akurasi_lokasi_meter) : null,
      statusKunjungan: vis.status_kunjungan,
      status_kunjungan: vis.status_kunjungan,
      status_sla: vis.status_kunjungan,
      is_overdue: Boolean(vis.is_overdue),
      isOverdue: Boolean(vis.is_overdue),
      petugasId: visitOfficerId || petugasId,
      petugasNama: visitOfficerName || namaPetugas
    };
  });

  // Pisahkan kunjungan yang SUDAH SELESAI dilaksanakan dan yang MASIH MENUNGGU
  const completedActivities = mappedActivities.filter((v) => v.statusKunjungan !== 'Menunggu');
  const completedVisits = completedActivities.filter((v) => !v.isReactivationLog);
  const pendingVisits = mappedActivities.filter((v) => v.statusKunjungan === 'Menunggu');

  // Riwayat aktivitas berisi seluruh aktivitas selesai (termasuk log aktivasi ulang sebagai penanda episode)
  const riwayatAktivitas = [...completedActivities].sort(
    (a, b) => parseDateToTimestamp(b.tanggal) - parseDateToTimestamp(a.tanggal)
  );

  // Kunjungan pertama yang telah selesai (tidak termasuk log aktivasi ulang)
  const firstCompleted = completedVisits.find((v) => v.kunjunganKe === 1) || completedVisits[0] || null;
  // Kunjungan yang sedang aktif menunggu untuk dikerjakan
  const activePendingVisit = pendingVisits[0] || null;
  // Kunjungan selesai paling baru berdasarkan tanggal mutakhir (tidak termasuk log aktivasi ulang)
  const latestCompleted = riwayatAktivitas.find((v) => !v.isReactivationLog) || null;

  // Hitung status batas 3 hari untuk kunjungan yang sedang menunggu
  if (activePendingVisit) {
    const latestBoundary = riwayatAktivitas[0] || null;
    const prevTime = parseDateToTimestamp(
      latestBoundary?.tanggalKunjungan || caseData.waktu_lapor_wa || caseData.tgl_masuk
    );
    if (prevTime > 0 && Number.isFinite(prevTime)) {
      const deadlineMs = prevTime + 72 * 60 * 60 * 1000;
      const nowMs = Date.now();
      activePendingVisit.batasTenggatSla = new Date(deadlineMs).toISOString();
      activePendingVisit.isOverdue3Days = nowMs > deadlineMs;
      activePendingVisit.elapsedHours = Math.round((nowMs - prevTime) / (1000 * 60 * 60));
    }
  }

  // Deteksi pencatatan Meninggal Dunia (MD) sebelum kalkulasi status (tanpa kronologi bebas agar tidak false-positive)
  const visitNotes = [
    ...(Array.isArray(sortedVisits) ? sortedVisits.map((v) => v.catatan_kondisi) : []),
    ...(Array.isArray(rawVisits) ? rawVisits.map((v) => v.catatan_kondisi) : []),
    ...(Array.isArray(caseData.visits) ? caseData.visits.map((v) => v.catatan_kondisi) : []),
    latestCompleted?.catatan_kondisi,
    caseData.catatan_kondisi
  ].filter(Boolean);

  const isExplicitMdText = (note) => {
    if (typeof note !== 'string') return false;
    if (/\[INFO_MD_TELEPON_BELUM_VERIFIKASI\]/i.test(note)) return false;
    if (note.includes('[MD]')) return true;
    const lower = note.toLowerCase();
    if (lower.includes('tidak meninggal') || lower.includes('bukan meninggal')) return false;
    return lower.includes('meninggal dunia');
  };

  const visitWithMd = sortedVisits.find((v) => {
    if (v.catatan_kondisi && /\[INFO_MD_TELEPON_BELUM_VERIFIKASI\]/i.test(v.catatan_kondisi)) {
      return false;
    }
    return (
      (v.catatan_kondisi && isExplicitMdText(v.catatan_kondisi)) ||
      v.status_kondisi_terbaru === 'Meninggal Dunia' ||
      v.kondisiKorban === 'Meninggal Dunia'
    );
  });

  const isDeceased = caseData.status_kondisi === 'Meninggal Dunia' ||
    Boolean(visitWithMd) ||
    Boolean(caseData.tanggal_meninggal || caseData.tanggalMeninggal) ||
    visitNotes.some(isExplicitMdText);

  let tanggalMeninggal = caseData.tanggalMeninggal || caseData.tanggal_meninggal || null;
  let jamMeninggal = caseData.jamMeninggal || caseData.jam_meninggal || null;
  let dicatatOleh = caseData.dicatatOleh || caseData.dicatat_oleh || null;
  let waktuPencatatanMD = caseData.waktuPencatatanMD || caseData.waktu_pencatatan_md || null;

  // Cek jika informasi tersimpan dalam format marker [MD] pada catatan_kondisi
  const mdNote = visitNotes.find(isExplicitMdText);
  if (mdNote) {
    const tglMatch = mdNote.match(/Tanggal:\s*([^\s|]+(?:\s+[^\s|]+)*?)(?=\s*\||\s*$)/i) ||
      mdNote.match(/pada tanggal\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})/i);
    const jamMatch = mdNote.match(/Jam:\s*([^\s|]+(?:\s+[^\s|]+)*?)(?=\s*\||\s*$)/i) ||
      mdNote.match(/pukul\s*([0-9]{1,2}[:.][0-9]{2})/i);
    const picMatch = mdNote.match(/Dicatat Oleh:\s*([^.]+)/i) ||
      mdNote.match(/oleh:\s*([^.]+)/i);
    if (tglMatch && !tanggalMeninggal) tanggalMeninggal = tglMatch[1].trim();
    if (jamMatch && !jamMeninggal) jamMeninggal = jamMatch[1].trim().replace(/\s*WIB/i, '');
    if (picMatch && !dicatatOleh) dicatatOleh = picMatch[1].trim();
  }

  if (isDeceased) {
    if (!tanggalMeninggal) {
      tanggalMeninggal = (latestCompleted?.tanggalKunjungan || caseData.waktu_lapor_wa || caseData.tgl_masuk || new Date().toISOString()).split('T')[0];
    }
    if (!jamMeninggal) {
      const timePart = (latestCompleted?.waktuAktualKunjungan || latestCompleted?.tanggal || '').split('T')[1];
      jamMeninggal = timePart ? timePart.slice(0, 5) : '12:00';
    }
    if (!dicatatOleh) {
      dicatatOleh = latestCompleted?.petugasNama || namaPetugas || 'Petugas Jasa Raharja';
    }
    if (!waktuPencatatanMD) {
      waktuPencatatanMD = latestCompleted?.waktuPencatatanSistem || latestCompleted?.tanggalKunjungan || new Date().toISOString();
    }
  }

  const rejectNote = visitNotes.find((n) => typeof n === 'string' && (n.includes('[TOLAK_JAMINAN_JR]') || n.toLowerCase().includes('tidak bersedia menggunakan jaminan jasa raharja')));
  const isPenolakanJaminanJR = Boolean(
    caseData.isPenolakanJaminanJR ||
    rejectNote ||
    sortedVisits.some((v) => v.kondisi_korban === 'Tidak Bersedia Menggunakan Jaminan Jasa Raharja')
  );
  let tanggalPenolakanJaminan = caseData.tanggalPenolakanJaminan || null;
  let keteranganPenolakanJaminan = caseData.keteranganPenolakanJaminan || null;
  if (rejectNote) {
    const parsedRej = parseCatatanKondisi(rejectNote);
    if (!tanggalPenolakanJaminan) tanggalPenolakanJaminan = parsedRej.tanggalPenolakan;
    if (!keteranganPenolakanJaminan) keteranganPenolakanJaminan = parsedRej.keteranganPenolakan;
  }

  const rawReferrals = (Array.isArray(referralsData) && referralsData.length > 0)
    ? referralsData
    : (Array.isArray(caseData.referrals) ? caseData.referrals : []);

  const hasReactivationLog = completedActivities.some((a) => a.isReactivationLog);
  const hasVisitInActiveEpisode = hasPhysicalVisit({
    riwayatAktivitas,
    kunjunganPertama: firstCompleted,
    riwayatKunjungan: completedVisits,
    referrals: rawReferrals,
    rumahSakit: caseData.rumah_sakit
  });

  // 5 Kategori Resmi Status Pemantauan:
  // 1. Belum Dipantau
  // 2. Dalam Pemantauan
  // 3. Selesai Pulang
  // 4. Selesai MD
  // 5. Selesai Tidak Bersedia
  let statusPemantauan = MONITORING_STATUS.BELUM_DIPANTAU;
  const isPulangCase = ['Selesai', 'Sudah Pulang', 'Pulang', 'Selesai Pulang'].includes(caseData.status_kondisi);

  if (isPenolakanJaminanJR) {
    statusPemantauan = MONITORING_STATUS.SELESAI_TIDAK_BERSEDIA;
  } else if (isDeceased || caseData.status_kondisi === 'Meninggal Dunia') {
    statusPemantauan = MONITORING_STATUS.SELESAI_MD;
  } else if (isPulangCase) {
    statusPemantauan = MONITORING_STATUS.SELESAI_PULANG;
  } else if (!hasVisitInActiveEpisode) {
    statusPemantauan = MONITORING_STATUS.BELUM_DIPANTAU;
  } else {
    statusPemantauan = MONITORING_STATUS.DALAM_PEMANTAUAN;
  }

  // Kategori Perawatan (Rawat Pertama, Rawat Lanjutan, Rujukan, Pulang, Monitoring Berjalan)
  let statusPerawatan = 'Rawat Pertama';
  if (caseData.status_kondisi === 'Selesai' || caseData.status_kondisi === 'Sudah Pulang' || caseData.status_kondisi === 'Pulang') {
    statusPerawatan = 'Pulang';
  } else if (isDeceased || caseData.status_kondisi === 'Meninggal Dunia') {
    statusPerawatan = 'Meninggal Dunia';
  } else if (hasReactivationLog) {
    statusPerawatan = 'Rawat Lanjutan';
  } else if (hasVisitInActiveEpisode) {
    statusPerawatan = 'Monitoring Berjalan';
  }

  let sourceHospitalFromReferral = null;
  let targetHospitalFromReferral = null;

  if (rawReferrals.length > 0) {
    const firstRef = rawReferrals[0];
    const lastRef = rawReferrals[rawReferrals.length - 1];
    sourceHospitalFromReferral = firstRef.source_hospital_nama || firstRef.source_hospital?.nama_rs || null;
    targetHospitalFromReferral = lastRef.target_hospital_nama || lastRef.target_hospital?.nama_rs || null;
  }

  // Fallback ke field eksplisit di caseData jika belum terisi
  if (!sourceHospitalFromReferral) {
    sourceHospitalFromReferral = caseData.source_hospital_nama || caseData.rumahSakitAsal || null;
  }
  if (!targetHospitalFromReferral) {
    targetHospitalFromReferral = caseData.target_hospital_nama || caseData.rumahSakitTujuan || null;
  }

  // Jika status_kondisi bertuliskan rujukan tujuan, misal "Dirujuk ke RS Tabrani Rab"
  if (!targetHospitalFromReferral && typeof caseData.status_kondisi === 'string' && caseData.status_kondisi.startsWith('Dirujuk ke ')) {
    const parsedTarget = caseData.status_kondisi.replace(/^Dirujuk ke\s+/i, '').trim();
    if (parsedTarget && parsedTarget !== 'RS Lain') {
      targetHospitalFromReferral = parsedTarget;
      if (!sourceHospitalFromReferral) {
        sourceHospitalFromReferral = caseData.rumah_sakit || null;
      }
    }
  }

  // Jika status_kondisi bertuliskan rujukan asal, misal "Rujukan dari RS Syafira"
  if (!sourceHospitalFromReferral && typeof caseData.status_kondisi === 'string' && caseData.status_kondisi.startsWith('Rujukan dari ')) {
    const parsedSource = caseData.status_kondisi.replace(/^Rujukan dari\s+/i, '').trim();
    if (parsedSource) {
      sourceHospitalFromReferral = parsedSource;
      if (!targetHospitalFromReferral) {
        targetHospitalFromReferral = caseData.rumah_sakit || null;
      }
    }
  }

  // Cek apakah kasus ini benar-benar memiliki bukti rujukan resmi (tanpa menebak dari teks bebas kronologi)
  const hasOfficialReferralContext = Boolean(
    rawReferrals.length > 0 ||
    caseData.source_hospital_nama ||
    caseData.target_hospital_nama ||
    (typeof caseData.status_kondisi === 'string' && (caseData.status_kondisi.startsWith('Dirujuk') || caseData.status_kondisi.startsWith('Rujukan')))
  );

  if (hasOfficialReferralContext && !sourceHospitalFromReferral) {
    const anyDiffVisit = rawVisits.find((v) => (v.nama_rs || v.rumah_sakit) && (v.nama_rs || v.rumah_sakit).toLowerCase().trim() !== (caseData.rumah_sakit || '').toLowerCase().trim());
    if (anyDiffVisit) {
      sourceHospitalFromReferral = anyDiffVisit.nama_rs || anyDiffVisit.rumah_sakit;
    }
  }

  if (hasOfficialReferralContext && sourceHospitalFromReferral && !targetHospitalFromReferral) {
    targetHospitalFromReferral = caseData.rumah_sakit || null;
  }

  // Pastikan source dan target tidak identik
  if (sourceHospitalFromReferral && targetHospitalFromReferral && sourceHospitalFromReferral === targetHospitalFromReferral) {
    if (caseData.rumah_sakit && caseData.rumah_sakit !== targetHospitalFromReferral) {
      sourceHospitalFromReferral = caseData.rumah_sakit;
    } else {
      sourceHospitalFromReferral = null;
    }
  }

  // Tentukan nama RS Asal yang valid
  let originalHospitalName = sourceHospitalFromReferral;
  if (!originalHospitalName) {
    if (hasOfficialReferralContext && targetHospitalFromReferral && caseData.rumah_sakit !== targetHospitalFromReferral) {
      originalHospitalName = caseData.rumah_sakit;
    } else if (hasOfficialReferralContext && caseData.source_hospital_nama && caseData.source_hospital_nama !== targetHospitalFromReferral) {
      originalHospitalName = caseData.source_hospital_nama;
    } else if (hasOfficialReferralContext && caseData.rumahSakitAsal && caseData.rumahSakitAsal !== targetHospitalFromReferral) {
      originalHospitalName = caseData.rumahSakitAsal;
    } else {
      originalHospitalName = caseData.rumah_sakit;
    }
  }

  // Resolusi RS Asal dan RS Tujuan (HANYA jika ada rujukan resmi)
  const resolvedRumahSakitAsal = hasOfficialReferralContext
    ? (sourceHospitalFromReferral || (targetHospitalFromReferral && targetHospitalFromReferral !== originalHospitalName ? originalHospitalName : (caseData.rumahSakitAsal || null)))
    : null;

  const resolvedRumahSakitTujuan = hasOfficialReferralContext
    ? (targetHospitalFromReferral || (resolvedRumahSakitAsal && resolvedRumahSakitAsal !== caseData.rumah_sakit ? caseData.rumah_sakit : (caseData.rumahSakitTujuan || null)))
    : null;

  const referralCareItems = rawReferrals.map((ref) => ({
    id: `CARE-REF-${ref.id}`,
    tanggal: ref.created_at,
    rumahSakit: ref.target_hospital_nama || resolvedRumahSakitTujuan || 'RS Rujukan',
    rumahSakitAsal: ref.source_hospital_nama || resolvedRumahSakitAsal || originalHospitalName,
    jenisPerawatan: 'Rujukan',
    status: 'Dirujuk',
    petugasId: ref.new_officer_id ? String(ref.new_officer_id) : null,
    petugasNama: ref.new_officer_nama || 'Petugas RS Rujukan',
    catatan: (ref.alasan_rujukan || ref.catatan_rujukan || ref.reason)
      ? `Pasien dirujuk: ${ref.alasan_rujukan || ref.catatan_rujukan || ref.reason}`
      : `Pasien dirujuk dari ${ref.source_hospital_nama || resolvedRumahSakitAsal || originalHospitalName} ke ${ref.target_hospital_nama || resolvedRumahSakitTujuan || 'RS Tujuan'}.`,
    referralId: ref.id,
    targetHospitalId: ref.target_hospital_id,
    sourceHospitalId: ref.source_hospital_id
  }));

  const initialCareHistory = [
    {
      id: `CARE-CASE-${caseData.id}-INIT`,
      tanggal: caseData.tgl_masuk || caseData.waktu_lapor_wa,
      rumahSakit: resolvedRumahSakitAsal || originalHospitalName,
      jenisPerawatan: 'Rawat Pertama',
      status: caseData.status_kondisi === 'Selesai' ? 'Pulang' : 'Masih Dirawat',
      petugasId: petugasId,
      petugasNama: namaPetugas,
      catatan: caseData.kronologi ? `Penerimaan pasien: ${caseData.kronologi}` : 'Penerimaan pasien dan rawat pertama di rumah sakit.'
    },
    ...referralCareItems
  ];

  if (caseData.status_kondisi === 'Selesai' && latestCompleted && !isPenolakanJaminanJR) {
    initialCareHistory.push({
      id: `CARE-CASE-${caseData.id}-DISCHARGE`,
      tanggal: latestCompleted.tanggalKunjungan,
      rumahSakit: caseData.rumah_sakit,
      jenisPerawatan: 'Pulang',
      status: 'Pulang',
      petugasId: petugasId,
      petugasNama: namaPetugas,
      catatan: latestCompleted.catatan_kondisi || 'Pasien telah dinyatakan pulang / selesai perawatan.'
    });
  }

  if (isPenolakanJaminanJR) {
    initialCareHistory.push({
      id: `CARE-CASE-${caseData.id}-REJECT-JR`,
      tanggal: tanggalPenolakanJaminan || latestCompleted?.tanggalKunjungan || new Date().toISOString(),
      rumahSakit: caseData.rumah_sakit,
      jenisPerawatan: 'Penolakan Jaminan JR',
      status: 'Tidak Bersedia Jaminan JR',
      petugasId: petugasId,
      petugasNama: namaPetugas,
      catatan: keteranganPenolakanJaminan || 'Korban / keluarga menyatakan tidak bersedia menggunakan jaminan Jasa Raharja.'
    });
  }

  if (isDeceased) {

    initialCareHistory.push({
      id: `CARE-CASE-${caseData.id}-MD`,
      tanggal: (tanggalMeninggal && jamMeninggal) ? `${tanggalMeninggal}T${jamMeninggal}:00` : (latestCompleted?.tanggalKunjungan || new Date().toISOString()),
      rumahSakit: caseData.rumah_sakit,
      jenisPerawatan: 'Meninggal Dunia',
      status: 'Meninggal Dunia',
      tanggalMeninggal,
      jamMeninggal,
      dicatatOleh,
      petugasId,
      petugasNama: dicatatOleh,
      waktuPencatatanMD,
      catatan: `Korban dinyatakan Meninggal Dunia pada tanggal ${tanggalMeninggal} pukul ${jamMeninggal} WIB. Dicatat oleh: ${dicatatOleh}.`
    });
  }

  const findOfficerForHospital = (hospName) => {
    if (!hospName || !Array.isArray(registeredOfficers)) return null;
    return registeredOfficers.find((o) => {
      if (o.status === 'Nonaktif') return false;
      return (
        (Array.isArray(o.plottingRs) && o.plottingRs.some((rs) => isSameHospital(rs, hospName))) ||
        (Array.isArray(o.hospitals) && o.hospitals.some((h) => isSameHospital(h.nama_rs, hospName)))
      );
    });
  };

  const originOfficer = findOfficerForHospital(resolvedRumahSakitAsal);
  const destOfficer = findOfficerForHospital(resolvedRumahSakitTujuan) || findOfficerForHospital(caseData.rumah_sakit) || (petugasId ? { id: petugasId, nama: namaPetugas } : null);

  const riwayatRujukan = rawReferrals.map((ref) => ({
    id: ref.id ? `REF-${ref.id}` : undefined,
    referralId: ref.id || null,
    targetHospitalId: ref.target_hospital_id || null,
    sourceHospitalId: ref.source_hospital_id || null,
    newOfficerId: ref.new_officer_id || null,
    previousOfficerId: ref.previous_officer_id || ref.referred_by_officer_id || null,
    tanggal: ref.created_at,
    dariRs: ref.source_hospital_nama || resolvedRumahSakitAsal || originalHospitalName,
    keRs: ref.target_hospital_nama || resolvedRumahSakitTujuan || 'RS Rujukan',
    alasan: ref.alasan_rujukan || ref.catatan_rujukan || ref.reason || 'Rujukan fasilitas medis lanjutan',
    petugasAsalId: ref.previous_officer_id || ref.referred_by_officer_id || originOfficer?.id || null,
    petugasAsalNama: ref.previous_officer_nama || ref.referred_by_officer_nama || originOfficer?.nama || null,
    petugasTujuanId: ref.new_officer_id || destOfficer?.id || petugasId,
    petugasTujuanNama: ref.new_officer_nama || destOfficer?.nama || namaPetugas,
    status: `Dirujuk ke ${ref.target_hospital_nama || resolvedRumahSakitTujuan || 'RS Rujukan'}`
  }));

  // Jika riwayat rujukan dari backend belum ada namun terdeteksi perpindahan RS (misal: RS Tabrani Rab -> RS Syafira Pekanbaru)
  if (riwayatRujukan.length === 0 && resolvedRumahSakitAsal && resolvedRumahSakitTujuan && resolvedRumahSakitAsal.toLowerCase().trim() !== resolvedRumahSakitTujuan.toLowerCase().trim()) {
    riwayatRujukan.push({
      id: `REF-AUTO-${caseData.id}`,
      tanggal: caseData.tgl_masuk || caseData.waktu_lapor_wa || new Date().toISOString(),
      dariRs: resolvedRumahSakitAsal,
      keRs: resolvedRumahSakitTujuan,
      alasan: 'Rujukan fasilitas medis lanjutan antar-faskes',
      petugasAsalId: originOfficer?.id || null,
      petugasAsalNama: originOfficer?.nama || null,
      petugasTujuanId: destOfficer?.id || petugasId,
      petugasTujuanNama: destOfficer?.nama || namaPetugas,
      status: `Dirujuk ke ${resolvedRumahSakitTujuan}`
    });
  }

  const hospitalId = caseData.hospital_id || caseData.hospital?.id || null;
  const hospitalLat = caseData.hospital_lat !== undefined && caseData.hospital_lat !== null
    ? Number(caseData.hospital_lat)
    : (caseData.hospital?.latitude !== undefined && caseData.hospital?.latitude !== null ? Number(caseData.hospital.latitude) : null);
  const hospitalLng = caseData.hospital_lng !== undefined && caseData.hospital_lng !== null
    ? Number(caseData.hospital_lng)
    : (caseData.hospital?.longitude !== undefined && caseData.hospital?.longitude !== null ? Number(caseData.hospital.longitude) : null);
  const hospitalRadius = caseData.hospital_radius !== undefined && caseData.hospital_radius !== null
    ? Number(caseData.hospital_radius)
    : (caseData.hospital?.radius_meter !== undefined && caseData.hospital?.radius_meter !== null ? Number(caseData.hospital.radius_meter) : 200);

  return {
    id: String(caseData.id),
    caseId: caseData.id,
    case_id: caseData.id,
    nomorTiket: caseData.nomor_tiket,
    nomor_tiket: caseData.nomor_tiket,
    nomorLaporan: caseData.nomor_laporan || caseData.nomor_tiket,
    nomor_laporan: caseData.nomor_laporan || caseData.nomor_tiket,
    nama: caseData.nama_korban,
    nama_korban: caseData.nama_korban,
    nik: caseData.nik,
    usia: caseData.umur !== null && caseData.umur !== undefined ? caseData.umur : '—',
    umur: caseData.umur,
    jenisKelamin: caseData.jenis_kelamin || '—',
    jenis_kelamin: caseData.jenis_kelamin || '—',
    alamat: caseData.alamat || '—',
    telepon: [caseData.telepon_korban, caseData.telepon, caseData.no_pelapor_wa].map(cleanPhoneNumber).find((p) => p !== '—') || '—',
    telepon_korban: caseData.telepon_korban || null,
    no_pelapor_wa: caseData.no_pelapor_wa,
    rumahSakit: caseData.rumah_sakit,
    rumah_sakit: caseData.rumah_sakit,
    rumahSakitAsal: resolvedRumahSakitAsal,
    rumahSakitTujuan: resolvedRumahSakitTujuan,
    riwayatRujukan: riwayatRujukan.length > 0 ? riwayatRujukan : (caseData.riwayatRujukan || []),
    hospital_id: hospitalId,
    hospitalId: hospitalId,
    hospital_lat: hospitalLat,
    hospitalLat: hospitalLat,
    hospital_lng: hospitalLng,
    hospitalLng: hospitalLng,
    hospital_radius: hospitalRadius,
    hospitalRadius: hospitalRadius,
    hospital_radius_meter: hospitalRadius,
    assigned_officer_id: caseData.assigned_officer_id || null,
    assignedOfficerId: caseData.assigned_officer_id || null,
    assigned_officer_nama: caseData.assigned_officer_nama || null,
    assignedOfficerNama: caseData.assigned_officer_nama || null,
    ruangan: caseData.ruangan_rs || 'Rawat Inap',
    ruangan_rs: caseData.ruangan_rs || 'Rawat Inap',
    jenisLaka: caseData.jenis_laka || 'Belum Diketahui',
    jenis_laka: caseData.jenis_laka || 'Belum Diketahui',
    statusKeterjaminan: caseData.status_keterjaminan || 'Belum Dikonfirmasi',
    status_keterjaminan: caseData.status_keterjaminan || 'Belum Dikonfirmasi',
    noGl: caseData.no_gl || null,
    no_gl: caseData.no_gl || null,
    tglGl: caseData.tgl_gl || null,
    tgl_gl: caseData.tgl_gl || null,
    isOverdue: Boolean(caseData.is_overdue),
    is_overdue: Boolean(caseData.is_overdue),
    referrals: rawReferrals,
    lokasiKejadian: caseData.kronologi || '—',
    kronologi: caseData.kronologi || '—',
    keteranganTambahan: caseData.keterangan_tambahan || caseData.kronologi || '',
    keterangan_tambahan: caseData.keterangan_tambahan || null,
    tanggalKecelakaan: caseData.tgl_laka || caseData.waktu_lapor_wa,
    tgl_laka: caseData.tgl_laka || null,
    tanggalMasukRs: caseData.tgl_masuk || caseData.waktu_lapor_wa,
    tgl_masuk: caseData.tgl_masuk || null,
    tanggalInformasiDiterima: caseData.waktu_lapor_wa,
    waktu_lapor_wa: caseData.waktu_lapor_wa,
    sumberInformasi: cleanSumberInformasi(caseData.sumber_informasi || caseData.sumberInformasi || 'Laporan Masuk Faskes'),
    sumber_informasi: caseData.sumber_informasi || null,
    petugasId: petugasId,
    namaPetugas: namaPetugas,
    petugasAsalId: riwayatRujukan[0]?.petugasAsalId || caseData.petugasAsalId || originOfficer?.id || null,
    petugasAsalNama: riwayatRujukan[0]?.petugasAsalNama || caseData.petugasAsalNama || originOfficer?.nama || null,
    petugasTujuanId: riwayatRujukan[0]?.petugasTujuanId || caseData.petugasTujuanId || destOfficer?.id || null,
    petugasTujuanNama: riwayatRujukan[0]?.petugasTujuanNama || caseData.petugasTujuanNama || destOfficer?.nama || null,
    kondisiTerakhir: isPenolakanJaminanJR
      ? 'Tidak Bersedia Menggunakan Jaminan Jasa Raharja'
      : (isDeceased ? 'Meninggal Dunia' : (isPulangCase ? (caseData.status_kondisi === 'Selesai' ? 'Pulang' : caseData.status_kondisi) : (caseData.status_kondisi || 'Rawat Inap'))),
    status_kondisi: isPenolakanJaminanJR
      ? 'Tidak Bersedia Menggunakan Jaminan Jasa Raharja'
      : (isDeceased ? 'Meninggal Dunia' : (caseData.status_kondisi || 'Rawat Inap')),
    statusKonfirmasiKondisi: 'Terkonfirmasi',
    statusPemantauan: caseData.status_pemantauan === 'Diarsipkan'
      ? 'Diarsipkan'
      : (isPenolakanJaminanJR
        ? MONITORING_STATUS.SELESAI_TIDAK_BERSEDIA
        : (isDeceased
          ? MONITORING_STATUS.SELESAI_MD
          : (isPulangCase ? MONITORING_STATUS.SELESAI_PULANG : statusPemantauan))),
    status_pemantauan: isPenolakanJaminanJR ? 'Tidak Bersedia Jaminan JR' : (caseData.status_pemantauan || ((isDeceased || isPulangCase) ? 'Selesai Dipantau' : 'Pemantauan Aktif')),
    statusPerawatan: isPenolakanJaminanJR ? 'Tidak Bersedia Jaminan JR' : (isDeceased ? 'Meninggal Dunia' : statusPerawatan),
    isReactivated: Boolean(hasReactivationLog && !isDeceased && !isPulangCase && !isPenolakanJaminanJR),
    isPenolakanJaminanJR,
    tanggalPenolakanJaminan,
    keteranganPenolakanJaminan,
    jadwalPemantauanBerikutnya: (isDeceased || isPulangCase || isPenolakanJaminanJR || caseData.status_pemantauan === 'Diarsipkan') ? null : (caseData.jadwal_berikutnya || (activePendingVisit ? activePendingVisit.jadwalKunjungan : null)),
    jadwal_berikutnya: caseData.jadwal_berikutnya || null,
    tanggalMeninggal,
    jamMeninggal,
    waktuMeninggal: (tanggalMeninggal && jamMeninggal) ? `${tanggalMeninggal}T${jamMeninggal}:00` : null,
    dicatatOleh,
    waktuPencatatanMD,
    tugasMenunggu: (isDeceased || isPulangCase || isPenolakanJaminanJR) ? 0 : (caseData.tugas_menunggu !== undefined ? Number(caseData.tugas_menunggu) : pendingVisits.length),
    activePendingVisit: (isDeceased || isPulangCase || isPenolakanJaminanJR) ? null : activePendingVisit,
    activeVisitId: (isDeceased || isPulangCase || isPenolakanJaminanJR) ? null : (activePendingVisit ? activePendingVisit.visitId : null),
    kunjunganPertama: firstCompleted,
    tanggalKunjunganTerakhir: latestCompleted ? latestCompleted.tanggalKunjungan : null,
    waktuPemantauanTerakhir: latestCompleted ? latestCompleted.tanggalKunjungan : null,
    tanggalPemantauanTerakhir: latestCompleted ? latestCompleted.tanggalKunjungan : null,
    namaKeluarga: latestCompleted?.namaKeluarga || firstCompleted?.namaKeluarga || caseData.nama_keluarga || null,
    hubunganKeluarga: latestCompleted?.hubunganKeluarga || firstCompleted?.hubunganKeluarga || caseData.hubungan_keluarga || null,
    kontakKeluarga: latestCompleted?.kontakKeluarga || firstCompleted?.kontakKeluarga || caseData.kontak_keluarga || null,
    perkembanganLuka: latestCompleted?.perkembanganLuka || firstCompleted?.perkembanganLuka || caseData.perkembangan_luka || null,
    biayaPerawatan: latestCompleted?.biayaPerawatan || firstCompleted?.biayaPerawatan || caseData.biaya_perawatan || null,
    riwayatKunjungan: completedVisits,
    riwayatPemantauan: completedVisits.filter((v) => v.kunjunganKe > 1),
    riwayatAktivitas,
    riwayatPerawatan: initialCareHistory,
    statusTindakLanjut: (isDeceased || isPulangCase || isPenolakanJaminanJR)
      ? 'Sudah Selesai'
      : ((caseData.tugas_menunggu > 0 || pendingVisits.length > 0) ? 'Masih Perlu Ditindaklanjuti' : 'Sudah Selesai'),
    tindakLanjut: (isDeceased || isPulangCase || isPenolakanJaminanJR)
      ? 'Seluruh pemantauan korban telah selesai'
      : ((caseData.tugas_menunggu > 0 || pendingVisits.length > 0) ? 'Kunjungan verifikasi menunggu pelaksanaan' : 'Seluruh kunjungan pemantauan selesai'),
    santunanSelesai: ['Selesai', 'Meninggal Dunia'].includes(caseData.status_kondisi),
    isFromBackend: true,
    rawCase: caseData,
    rawVisits: sortedVisits
  };
}

