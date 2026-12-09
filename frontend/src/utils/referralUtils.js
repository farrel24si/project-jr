import { storageService, toCanonicalHospitalName } from '../services/storageService.js';

/**
 * Cek apakah dua nama rumah sakit merujuk pada entitas faskes yang sama,
 * toleran terhadap variasi kapitalisasi, spasi, tanda strip, singkatan, dan alias resmi.
 */
export function isSameHospital(hospA, hospB) {
  if (!hospA || !hospB) return false;
  const aRaw = String(hospA).trim();
  const bRaw = String(hospB).trim();
  if (!aRaw || !bRaw) return false;
  if (aRaw.toLowerCase() === bRaw.toLowerCase()) return true;

  const aClean = aRaw.toLowerCase().replace(/[\s\-_.,/()]+/g, '');
  const bClean = bRaw.toLowerCase().replace(/[\s\-_.,/()]+/g, '');
  if (!aClean || !bClean) return false;
  if (aClean === bClean) return true;

  // Bandingkan setelah normalisasi ke canonical list
  const canonA = toCanonicalHospitalName(aRaw).toLowerCase().replace(/[\s\-_.,/()]+/g, '');
  const canonB = toCanonicalHospitalName(bRaw).toLowerCase().replace(/[\s\-_.,/()]+/g, '');
  if (canonA && canonB && canonA === canonB) return true;

  // Kata kunci khas faskes di Riau
  const keywords = [
    'syafira',
    'tabrani',
    'ekahospital',
    'arifinachmad',
    'bhayangkara',
    'prima',
    'aulia',
    'ibnusina',
    'hermina',
    'madani',
    'petalabumi',
    'santamaria',
    'sansani',
    'awalbrospanam',
    'awalbrosdumai',
    'awalbrosahmadyani',
    'awalbroshangtuah',
    'awalbrosbaganbatu',
    'awalbrosujungbatu',
    'awalbrospekanbaru',
    'awalbrossudirman'
  ];

  for (const kw of keywords) {
    if (aClean.includes(kw) && bClean.includes(kw)) {
      return true;
    }
  }

  const MULTI_BRANCH_CHAINS = ['awalbros', 'rsud', 'rsia'];
  const isMultiBranchChain = MULTI_BRANCH_CHAINS.some((chain) => aClean.includes(chain) || bClean.includes(chain));
  if (!isMultiBranchChain && aClean.length >= 6 && (bClean.includes(aClean) || aClean.includes(bClean))) {
    return true;
  }

  return false;
}

/**
 * Menentukan informasi status rujukan pasien berdasarkan sudut pandang rumah sakit yang menangani.
 * 
 * Sesuai Standar:
 * 1. "Dirujuk ke [Nama Rumah Sakit]": Ditampilkan pada rumah sakit asal yang mengirim pasien ke rumah sakit lain.
 * 2. "Rujukan dari [Nama Rumah Sakit]": Ditampilkan pada rumah sakit tujuan yang menerima pasien dari rumah sakit lain.
 *
 * Contoh:
 * - Pada data RS Syafira, tampilkan status "Dirujuk ke RS Tabrani".
 * - Pada data RS Tabrani, tampilkan status "Rujukan dari RS Syafira".
 *
 * @param {Object} victim - Objek korban
 * @param {string|null} viewingHospital - Nama rumah sakit konteks tampilan (misal filter RS aktif)
 * @param {Object|null} currentUser - Pengguna yang sedang login (opsional)
 * @returns {Object}
 */
export function getReferralPerspectiveInfo(victim, viewingHospital = null, currentUser = null) {
  if (!victim) {
    return {
      isReferred: false,
      isOriginView: false,
      isDestinationView: false,
      badgeLabel: null,
      displayHospital: '—',
      rsAsal: null,
      rsTujuan: null,
      badgeColorClass: ''
    };
  }

  const rawAsal = victim.rumahSakitAsal || null;
  const rawTujuan = victim.rumahSakitTujuan || null;
  const currentRs = victim.rumahSakit || rawTujuan || rawAsal || '—';

  let rsAsal = rawAsal;
  let rsTujuan = rawTujuan;

  // Deteksi rujukan dari riwayat rujukan atau status eksplisit
  if (!rsTujuan && typeof victim.kondisiTerakhir === 'string' && victim.kondisiTerakhir.startsWith('Dirujuk ke ')) {
    rsTujuan = victim.kondisiTerakhir.replace(/^Dirujuk ke\s+/i, '').trim();
  }
  if (!rsTujuan && typeof victim.statusPemantauan === 'string' && victim.statusPemantauan.startsWith('Dirujuk ke ')) {
    rsTujuan = victim.statusPemantauan.replace(/^Dirujuk ke\s+/i, '').trim();
  }
  if (!rsAsal && typeof victim.kondisiTerakhir === 'string' && victim.kondisiTerakhir.startsWith('Rujukan dari ')) {
    rsAsal = victim.kondisiTerakhir.replace(/^Rujukan dari\s+/i, '').trim();
  }
  if (!rsAsal && typeof victim.statusPemantauan === 'string' && victim.statusPemantauan.startsWith('Rujukan dari ')) {
    rsAsal = victim.statusPemantauan.replace(/^Rujukan dari\s+/i, '').trim();
  }

  const refList = Array.isArray(victim.riwayatRujukan) && victim.riwayatRujukan.length > 0
    ? victim.riwayatRujukan
    : (Array.isArray(victim.referrals) ? victim.referrals : []);

  const lastRef = refList.length > 0 ? refList[refList.length - 1] : null;
  const lastRefTarget = lastRef ? (lastRef.keRs || lastRef.target_hospital_nama) : null;

  const isExplicitReferralStatus = Boolean(
    victim.isRujukanMasuk ||
    (typeof victim.kondisiTerakhir === 'string' && (victim.kondisiTerakhir.startsWith('Dirujuk') || victim.kondisiTerakhir.startsWith('Rujukan dari'))) ||
    (typeof victim.statusPemantauan === 'string' && (victim.statusPemantauan.startsWith('Dirujuk') || victim.statusPemantauan.startsWith('Rujukan dari')))
  );

  // Jika korban sudah selesai dirawat pada episode sebelumnya (meskipun episode lama pernah dirujuk, misal RS Prima -> RSUD Arifin Achmad)
  // lalu kembali berobat di RS baru (misal RS Syafira) tanpa rujukan, maka episode saat ini BUKAN rujukan.
  const isNonReferralReadmission = Boolean(
    (victim.isRawatLanjutan || victim.rawatLanjutanDariPulang || victim.statusPerawatan === 'Rawat Lanjutan') &&
    !isExplicitReferralStatus &&
    (!lastRefTarget || !isSameHospital(currentRs, lastRefTarget))
  );

  if (!isNonReferralReadmission && lastRef) {
    if (!rsAsal && (lastRef.dariRs || lastRef.source_hospital_nama)) {
      rsAsal = lastRef.dariRs || lastRef.source_hospital_nama;
    }
    if (!rsTujuan && lastRefTarget) {
      rsTujuan = lastRefTarget;
    }
  }

  // Jika ada salah satu tapi belum keduanya (hanya untuk kasus rujukan, bukan rawat ulang mandiri)
  if (!isNonReferralReadmission) {
    if (rsAsal && !rsTujuan && !isSameHospital(currentRs, rsAsal)) {
      rsTujuan = currentRs;
    }
    if (rsTujuan && !rsAsal && !isSameHospital(currentRs, rsTujuan)) {
      rsAsal = currentRs;
    }
  }

  const isReferred = !isNonReferralReadmission && Boolean(
    (rsAsal && rsTujuan && !isSameHospital(rsAsal, rsTujuan)) ||
    (rsAsal && !isSameHospital(rsAsal, currentRs)) ||
    (rsTujuan && !isSameHospital(rsTujuan, currentRs)) ||
    victim.isRujukanMasuk ||
    (typeof victim.statusPemantauan === 'string' && (victim.statusPemantauan.startsWith('Dirujuk ke') || victim.statusPemantauan.startsWith('Rujukan dari'))) ||
    (typeof victim.kondisiTerakhir === 'string' && (victim.kondisiTerakhir.startsWith('Dirujuk ke') || victim.kondisiTerakhir.startsWith('Rujukan dari')))
  );

  if (!isReferred || (!rsAsal && !rsTujuan)) {
    return {
      isReferred: false,
      isOriginView: false,
      isDestinationView: false,
      badgeLabel: null,
      displayHospital: currentRs,
      rsAsal: null,
      rsTujuan: null,
      badgeColorClass: ''
    };
  }

  rsAsal = rsAsal || (rsTujuan && !isSameHospital(currentRs, rsTujuan) ? currentRs : 'RS Asal');
  rsTujuan = rsTujuan || currentRs || 'RS Tujuan';

  // Tentukan Sudut Pandang (Origin vs Destination View)
  let isOriginView = false;
  let isDestinationView = false;

  // 1. Prioritas utama: Parameter viewingHospital spesifik (bukan 'ALL')
  if (viewingHospital && viewingHospital !== 'ALL') {
    if (isSameHospital(viewingHospital, rsAsal)) {
      isOriginView = true;
    } else if (isSameHospital(viewingHospital, rsTujuan)) {
      isDestinationView = true;
    }
  }

  // 2. Jika belum ditentukan, cek penugasan faskes petugas yang sedang login
  const prof = currentUser?.profile || currentUser;
  if (!isOriginView && !isDestinationView && prof) {
    let officerHospitals = [];
    if (Array.isArray(prof.plottingRs) && prof.plottingRs.length > 0) {
      officerHospitals = prof.plottingRs;
    } else if (Array.isArray(prof.hospitals) && prof.hospitals.length > 0) {
      officerHospitals = prof.hospitals.map((h) => h.nama_rs).filter(Boolean);
    } else {
      const offId = prof.id || prof.backendOfficerId || prof.backendId;
      const storedOfficer = offId ? storageService.getOfficerById(offId) : null;
      if (storedOfficer && Array.isArray(storedOfficer.plottingRs)) {
        officerHospitals = storedOfficer.plottingRs;
      }
    }

    const matchesOfficer = (target) => officerHospitals.some((h) => isSameHospital(h, target));
    const handlesAsal = matchesOfficer(rsAsal);
    const handlesTujuan = matchesOfficer(rsTujuan);

    if (handlesAsal && !handlesTujuan) {
      isOriginView = true;
    } else if (handlesTujuan && !handlesAsal) {
      isDestinationView = true;
    }
  }

  // 3. Fallback netral (misal Kabag melihat filter 'ALL'):
  // Jika pasien saat ini tercatat di RS Asal, tampilkan sebagai RS Asal (Dirujuk ke RS Tujuan)
  // Jika pasien saat ini tercatat di RS Tujuan, tampilkan sebagai RS Tujuan (Rujukan dari RS Asal)
  if (!isOriginView && !isDestinationView) {
    if (isSameHospital(currentRs, rsAsal)) {
      isOriginView = true;
    } else {
      isDestinationView = true;
    }
  }

  // Rumusan Teks Label Status Rujukan
  const badgeLabel = isOriginView
    ? `Dirujuk ke ${rsTujuan}`
    : `Rujukan dari ${rsAsal}`;

  // Rumah sakit yang ditampilkan di tabel sesuai sudut pandang faskes
  const displayHospital = isOriginView ? rsAsal : rsTujuan;

  return {
    isReferred: true,
    isOriginView,
    isDestinationView,
    badgeLabel,
    displayHospital,
    rsAsal,
    rsTujuan,
    badgeColorClass: isOriginView
      ? 'text-purple-700 bg-purple-50 border-purple-200'
      : 'text-violet-700 bg-violet-50 border-violet-200'
  };
}

/**
 * Cek apakah korban cocok dengan filter rumah sakit (mendukung penanganan RS Asal maupun RS Tujuan pada rujukan)
 */
export function matchesHospitalFilter(victim, hospitalFilter) {
  if (!hospitalFilter || hospitalFilter === 'ALL') return true;
  if (!victim) return false;

  return (
    isSameHospital(hospitalFilter, victim.rumahSakit) ||
    isSameHospital(hospitalFilter, victim.rumahSakitAsal) ||
    isSameHospital(hospitalFilter, victim.rumahSakitTujuan) ||
    (Array.isArray(victim.riwayatRujukan) && victim.riwayatRujukan.some((r) => isSameHospital(hospitalFilter, r.dariRs) || isSameHospital(hospitalFilter, r.keRs)))
  );
}
