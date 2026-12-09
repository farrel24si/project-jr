/*
 * Import daftar rumah sakit Riau yang sudah direview.
 * Run: node scripts/import-hospitals-riau.js --dry-run
 * Run: node scripts/import-hospitals-riau.js
 *
 * Tidak membuat officers. Plotting hanya diproses bila nama officer target sudah ada.
 */
const pool = require('../src/config/db');

const RADIUS_METER = 200;
const dryRun = process.argv.includes('--dry-run');

function normalizeNamaRs(value) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

const activeHospitals = [
  ['RS AWAL BROS - PEKANBARU', 'Jl. Jend. Sudirman No.117, Tengkerang Sel., Bukit Raya, Kota Pekanbaru, Riau 28128', 0.4950, 101.4552],
  ['RS SYAFIRA - PEKANBARU', 'Jl. Jend. Sudirman No.134, Tangkerang Tengah, Marpoyan Damai, Kota Pekanbaru, Riau 28282', 0.49830000, 101.45480000],
  ['RS EKA HOSPITAL - PEKANBARU', 'Jl. Soekarno - Hatta No.6, Tengkerang Bar., Marpoyan Damai, Kota Pekanbaru, Riau 28292', 0.4828, 101.4206],
  ['RS AWAL BROS HANGTUAH', 'Jl. Hangtuah No.121, Kelurahan Sialang Sakti, Tenayan Raya, Kota Pekanbaru, Riau 28285', 0.5097, 101.4886],
  ['RS BHAYANGKARA POLDA - RIAU', 'Jalan RA Kartini No.14, Simpang Empat, Pekanbaru Kota, Kota Pekanbaru, Riau 28156', 0.5187, 101.4497],
  ['RS PEKANBARU MEDICAL CENTRE', 'Jl. Lembaga Permasyarakatan No.25, Suka Maju, Sail, Kota Pekanbaru, Riau 28126', 0.5113, 101.4619],
  ['RS AWAL BROS AHMAD YANI PEKANBARU', 'Jl. Jend. Ahmad Yani No.73, Tanah Datar, Pekanbaru Kota, Kota Pekanbaru, Riau 28156', 0.5255, 101.4419],
  ['RSUD ARIFIN ACHMAD - PEKANBARU', 'Jl. Diponegoro No.2, Sumahilang, Pekanbaru Kota, Kota Pekanbaru, Riau 28156', 0.5218, 101.4502],
  ['RS PROF. Dr. TABRANI - PEKANBARU', 'Jl. Jend. Sudirman No.410, Wonorejo, Marpoyan Damai, Kota Pekanbaru, Riau 27511', 0.5042, 101.4491],
  ['RS UMUM HERMINA PEKANBARU', 'Jl. Tuanku Tambusai, Delima, Binawidya, Kota Pekanbaru, Riau 28292', 0.4851, 101.4034],
  ['RS AWAL BROS PANAM - PEKANBARU', 'Jl. HR. Soebrantas No.88, Sialang Munggu, Tuah Madani, Kota Pekanbaru, Riau 28293', 0.4635, 101.3769],
  ['RS AULIA HOSPITAL - PEKANBARU', 'Jl. HR. Soebrantas No.63, Tuah Karya, Tuah Madani, Kota Pekanbaru, Riau 28291', 0.4674, 101.3853],
  ['RS MURNI TEGUH ERIA', 'Jl. KH. Ahmad Dahlan No.163, Kp. Tengah, Sukajadi, Kota Pekanbaru, Riau 28122', 0.5181, 101.4375],
  // Reaktivasi RS Prima Pekanbaru dengan data lama yang dikonfirmasi user.
  // Nama kanonis existing dipertahankan (importer update berdasarkan nama ter-normalisasi).
  ['RS Prima Pekanbaru', 'Jl. Bima No.1, Delima, Kec. Binawidya, Kota Pekanbaru, Riau 28292', 0.49070000, 101.39950000],

  // ── 13 RS Tambahan Kota Pekanbaru ──
  ['RS BINA KASIH PEKANBARU', 'Jl. KH. Samanhudi No. 3–5, Kel. Sago, Kec. Senapelan, Kota Pekanbaru, Riau 28155', 0.531556, 101.438412],
  ['RS IBNU SINA PEKANBARU', 'Jl. Melati No. 60, Kel. Harjosari, Kec. Sukajadi, Kota Pekanbaru, Riau 28122', 0.525637, 101.436673],
  ['RS IBU DAN ANAK ZAINAB - PEKANBARU', 'Jl. Ronggo Warsito No. 1, Kel. Suka Maju, Kec. Sail, Kota Pekanbaru, Riau 28127', 0.514652, 101.460198],
  ['RS Mata Pekanbaru Eye Center (PBEC)', 'Jl. Soekarno-Hatta No. 236, Kel. Sidomulyo Timur, Kec. Marpoyan Damai, Kota Pekanbaru, Riau 28282', 0.485284, 101.419361],
  ['RS MATA SMEC', 'Jl. Arifin Ahmad No. 92, Kel. Tangkerang Tengah, Kec. Marpoyan Damai, Kota Pekanbaru, Riau 28125', 0.481124, 101.438845],
  ['RS SANSANI - PEKANBARU', 'Jl. Soekarno-Hatta No. 501, Kel. Air Hitam, Kec. Payung Sekaki, Kota Pekanbaru, Riau 28291', 0.506118, 101.419082],
  ['RS SANTA MARIA - PEKANBARU', 'Jl. Jend. Ahmad Yani No. 68, Kel. Pulau Karam, Kec. Sukajadi, Kota Pekanbaru, Riau 28127', 0.525091, 101.442615],
  ['RS TK IV 01.07.04 PEKANBARU', 'Jl. Kesehatan No. 2, Kel. Kampung Bandar, Kec. Senapelan, Kota Pekanbaru, Riau 28153', 0.534820, 101.437510],
  ['RS UNIV RIAU (UNRI)', 'Kampus Bina Widya, Jl. HR. Soebrantas KM 12,5, Kel. Simpang Baru, Kec. Binawidya, Kota Pekanbaru, Riau 28293', 0.478915, 101.380240],
  ['RSAU dr. Sukirman Lanud Roesmin Nurjadin', 'Jl. Adisucipto, Kel. Sidomulyo Timur, Kec. Marpoyan Damai, Kota Pekanbaru, Riau 28289', 0.463110, 101.430180],
  ['RSD MADANI KOTA PEKANBARU', 'Jl. Garuda Sakti KM 2, Kel. Simpang Baru, Kec. Binawidya, Kota Pekanbaru, Riau 28292', 0.478245, 101.378910],
  ['RSIA ANDINI PEKANBARU', 'Jl. Tuanku Tambusai No. 55, Kel. Tangkerang Barat, Kec. Marpoyan Damai, Kota Pekanbaru, Riau 28124', 0.500890, 101.431650],
  ['RSUD PETALA BUMI', 'Jl. Dr. Soetomo No. 65, Kel. Sekip, Kec. Lima Puluh, Kota Pekanbaru, Riau 28155', 0.527340, 101.458120],
  ['KLINIK UTAMA NUSALIMA PEKANBARU', 'Jl. Ronggowarsito No. 40, Kel. Suka Maju / Cinta Raja, Kec. Sail, Kota Pekanbaru, Riau 28127', 0.512802, 101.461111],

  // ── Kota Dumai (5) ──
  ['RS AWAL BROS DUMAI', 'Jl. Jend. Sudirman No. 88, Kel. Bintan, Kec. Dumai Kota, Kota Dumai, Riau 28812', 1.674920, 101.448530],
  ['RS GRAHA YASMINE', 'Jl. Marlan Jaya, Kel. Bukit Datuk, Kec. Dumai Selatan, Kota Dumai, Riau 28826', 1.658410, 101.444920],
  ['RS NARAY HOSPITAL', 'Jl. Dr. Wahidin No. 98–99, Kel. Purnama, Kec. Dumai Barat, Kota Dumai, Riau 28823', 1.685210, 101.414320],
  ['RS PERTAMINA DUMAI', 'Jl. Raya Bukit Datuk, Kel. Bukit Datuk, Kec. Dumai Selatan, Kota Dumai, Riau 28826', 1.662150, 101.443180],
  ['RSUD KOTA DUMAI', 'Jl. Tanjung Jati No. 4, Kel. Buluh Kasap, Kec. Dumai Timur, Kota Dumai, Riau 28812', 1.678910, 101.455620],

  // ── Kabupaten Bengkalis (5) ──
  ['RS PERMATA HATI DURI', 'Jl. Jend. Sudirman No. 37, Kel. Gajah Sakti, Kec. Mandau (Duri), Kab. Bengkalis, Riau 28784', 1.270812, 101.201688],
  ['RSU MUTIA SARI DURI', 'Jl. Bathin Betuah No. 1A / Jl. Kebun Karet No. 5, Kel. Air Jamban, Kec. Mandau (Duri), Kab. Bengkalis, Riau 28784', 1.281450, 101.208920],
  ['RSU THURSINA DURI', 'Jl. Hang Tuah No. 93, Kel. Balik Alam, Kec. Mandau (Duri), Kab. Bengkalis, Riau 28784', 1.264320, 101.213450],
  ['RSUD BENGKALIS', 'Jl. Kelapapati Tengah No. 90, Kel. Kelapapati, Kec. Bengkalis, Kab. Bengkalis, Riau 28711', 1.472810, 102.126450],
  ['UPT BK RSUD KEC. MANDAU DURI', 'Jl. Stadion No. 10, Kel. Air Jamban, Kec. Mandau (Duri), Kab. Bengkalis, Riau 28784', 1.289120, 101.215340],

  // ── Kabupaten Rokan Hilir (6) ──
  ['RS AWAL BROS BAGAN BATU', 'Jl. Lintas Riau – Sumatera Utara No. 88 KM 1, Kepenghuluan Bagan Batu, Kec. Bagan Sinembah, Kab. Rokan Hilir, Riau 28992', 1.703120, 100.408910],
  ['RS CAHAYA UJUNG TANJUNG', 'Jl. Lintas Riau – Medan RT 024/RW 009, Kepenghuluan Ujung Tanjung, Kec. Tanah Putih, Kab. Rokan Hilir, Riau 28983', 1.625140, 101.007820],
  ['RS IA ATHAYA MEDIKA', 'Jl. Lintas Riau – Medan RT 021/RW 008, Kepenghuluan Ujung Tanjung, Kec. Tanah Putih, Kab. Rokan Hilir, Riau 28953', 1.627607, 101.009838],
  ['RS IBUNDA - BAGAN BATU', 'Jl. Lintas Riau KM 4, Kel. Bahtera Makmur Kota, Kec. Bagan Sinembah, Kab. Rokan Hilir, Riau 28992', 1.688450, 100.432110],
  ['RSU INDAH BAGAN BATU', 'Jl. Jend. Sudirman KM 02, Kel. Bahtera Makmur Kota, Kec. Bagan Sinembah, Kab. Rokan Hilir, Riau 28992', 1.696120, 100.418540],
  ['RSUD DR. RM PRATOMO BAGAN SIAPI API', 'Jl. Pahlawan No. 13, Kel. Bagan Timur, Kec. Bangko, Kab. Rokan Hilir, Riau 28912', 2.155840, 100.812450],

  // ── Kabupaten Rokan Hulu (4) ──
  ['RS AWAL BROS UJUNG BATU - KAB. ROHUL', 'Jl. Jend. Sudirman No. 314, Desa Ngaso, Kec. Ujung Batu, Kab. Rokan Hulu, Riau 28554', 0.718450, 100.539120],
  ['RS AZ-ZAHRA', 'Jl. Rambutan No. 3, RK Harapan, Kel. Ujung Batu, Kec. Ujung Batu, Kab. Rokan Hulu, Riau 28554', 0.721340, 100.536890],
  ['RS SURYA INSANI - PASIR PANGARAIAN', 'Jl. Diponegoro KM 4, Kel. Pasir Pengaraian, Kec. Rambah, Kab. Rokan Hulu, Riau 28557', 0.865410, 100.312890],
  ['RSUD ROKAN HULU', 'Jl. Syekh Ismail, Desa Pematang Berangan, Kec. Rambah (Pasir Pengaraian), Kab. Rokan Hulu, Riau 28557', 0.871230, 100.305120],

  // ── Kabupaten Kampar (5) ──
  ['RS MESRA SIAK HULU KAMPAR - PEKANBARU', 'Jl. Raya Pasir Putih No. 3 A–C, Desa Tanah Merah, Kec. Siak Hulu, Kab. Kampar, Riau 28284', 0.448910, 101.464120],
  ['RS NURLIMA', 'Jl. Raya Lintas Pekanbaru – Teluk Kuantan KM 62, Kec. Kampar Kiri, Kab. Kampar, Riau 28471', 0.024150, 101.218450],
  ['RS PELITA', 'Jl. Raya Pekanbaru – Sungai Pagar RT 001/RW 001, Desa Lubuk Sakat, Kec. Perhentian Raja, Kab. Kampar, Riau 28462', 0.334120, 101.398450],
  ['RS TANDUN', 'Jl. Raya Tandun, Desa Talang Danto, Kec. Tapung Hulu, Kab. Kampar, Riau 28464', 0.568120, 100.724510],
  ['RSUD BANGKINANG', 'Jl. Lingkar Luar Bangkinang – Batu Belah KM 01, Kel. Kumantan, Kec. Bangkinang Kota, Kab. Kampar, Riau 28463', 0.338910, 101.038120],
  ['KLINIK PELITA HATI, KAB. KAMPAR', 'Jl. Raya Pekanbaru – Sungai Pagar, Desa Lubuk Sakat, Kec. Perhentian Raja, Kab. Kampar, Riau 28452', 0.3444, 101.4217],

  // ── Kabupaten Pelalawan (4) ──
  ['RS AMALIA MEDIKA', 'Jl. Maharaja Indra No. 433, Kel. Pangkalan Kerinci Kota, Kec. Pangkalan Kerinci, Kab. Pelalawan, Riau 28353', 0.395120, 101.861450],
  ['RS EFARINA - PELALAWAN', 'Jl. Lintas Timur Sumatera No. 1, Kec. Pangkalan Kerinci, Kab. Pelalawan, Riau 28654', 0.399510, 101.857890],
  ['RS MEDICARE SOREK', 'Jl. Datuk Laksamana, Kel. Sorek Satu, Kec. Pangkalan Kuras, Kab. Pelalawan, Riau 28382', 0.118450, 102.075120],
  ['RSUD SELASIH KABUPATEN PELALAWAN', 'Jl. Rumah Sakit No. 01, Kec. Pangkalan Kerinci, Kab. Pelalawan, Riau 28654', 0.412340, 101.851230],

  // ── Kabupaten Indragiri Hulu (3) ──
  ['RS KASIH IBU RENGAT', 'Jl. Azki Aris, Kel. Sekip Hulu, Kec. Rengat, Kab. Indragiri Hulu, Riau 29314', -0.376890, 102.539120],
  ['RS MUIZZAH', 'Jl. Lintas Timur Belilas, Kel. Pangkalan Kasai, Kec. Seberida, Kab. Indragiri Hulu, Riau 29371', -0.531240, 102.415680],
  ['RSUD INDRASARI RENGAT', 'Jl. Lintas Timur Sumatera, Desa Pematang Reba, Kec. Rengat Barat, Kab. Indragiri Hulu, Riau 29351', -0.395120, 102.441230],

  // ── Kabupaten Indragiri Hilir (4) ──
  ['RS 3M PLUS', 'Jl. Lingkar II, Kel. Tembilahan Kota, Kec. Tembilahan, Kab. Indragiri Hilir, Riau 29214', -0.318910, 103.151230],
  ['RSUD RAJA MUSA SEI GUNTUNG', 'Jl. Tunas Harapan, Kel. Tagaraja (Sungai Guntung), Kec. Kateman, Kab. Indragiri Hilir, Riau 29255', 0.291230, 103.605410],
  ['RSUD TENGKU SULUNG', 'Jl. Penunjang, Kel. Pulau Kijang, Kec. Reteh, Kab. Indragiri Hilir, Riau 29273', -0.696812, 103.189062],
  ['UPTD RSUD PURI HUSADA TEMBILAHAN', 'Jl. Veteran No. 52, Kel. Tembilahan Hilir, Kec. Tembilahan, Kab. Indragiri Hilir, Riau 29281', -0.323318, 103.164131],

  // ── Kabupaten Siak (3) ──
  ['KLINIK HORPINTA MEDICAL CENTER', 'Jl. Simpang Libo Baru KM 77 (arah Waduk Road), Kampung Telaga Sam-Sam, Kec. Kandis, Kab. Siak, Riau 28686', 0.931240, 101.215680],
  ['RSUD Kelas D TUALANG', 'Jl. Raya Perawang – Minas KM 10, Kel. Perawang Barat, Kec. Tualang, Kab. Siak, Riau 28772', 0.668910, 101.584120],
  ['RSUD T. RAFIAN SIAK', 'Jl. Raja Kecik No. 1, Kel. Kampung Dalam, Kec. Siak, Kab. Siak, Riau 28671', 0.795120, 102.048910],

  // ── Kabupaten Kuantan Singingi & Kepulauan Meranti (3) ──
  ['KLINIK UTAMA KUANTAN MEDIKA, KAB. KUANSING', 'Jl. Tuanku Tambusai No. 86, Desa Koto Taluk, Kec. Kuantan Tengah, Kab. Kuantan Singingi, Riau 29566', -0.531240, 101.564120],
  ['RSUD TELUK KUANTAN', 'Jl. Kesehatan No. 1, Desa Sungai Jering, Kec. Kuantan Tengah, Kab. Kuantan Singingi, Riau 29566', -0.510812, 101.541188],
  // Entri DB eksisting `UPT RSUD PEMERINTAH KAF` dipetakan ke UPT RSUD Kab. Kepulauan Meranti.
  ['UPT RSUD PEMERINTAH KAB. KEPULAUAN MERANTI', 'Jl. Dorak, Desa Banglas, Kec. Tebing Tinggi, Kab. Kepulauan Meranti, Riau 28753', 0.998450, 102.718910]
].map(([nama_rs, alamat, latitude, longitude]) => ({ nama_rs, alamat, latitude, longitude, is_active: 1 }));

const legacyNameAliases = new Map([
  [normalizeNamaRs('RSIA ANDINI PEKANBARU'), 'RBIA ANDINI PEKANBARU'],
  [normalizeNamaRs('UPT BK RSUD KEC. MANDAU DURI'), 'UPT BK RSUD KEC. MANDAU D'],
  [normalizeNamaRs('UPTD RSUD PURI HUSADA TEMBILAHAN'), 'UPTD RSUD PURI HUSADA'],
  [normalizeNamaRs('UPT RSUD PEMERINTAH KAB. KEPULAUAN MERANTI'), 'UPT RSUD PEMERINTAH KAF']
]);

const inactiveNames = [];
// Catatan: entri generik `RS AB HANGTUAH` sengaja tidak diimpor karena `Hangtuah`
// sudah dikonfirmasi sebagai `RS AWAL BROS HANGTUAH` (Jl. Hangtuah No.121).
const inactiveHospitals = inactiveNames.map((nama_rs) => ({ nama_rs, alamat: null, latitude: null, longitude: null, is_active: 0 }));
const hospitals = [...activeHospitals, ...inactiveHospitals];

const officerTargets = [
  { nama: 'Kak Siti', hospitals: ['RS SYAFIRA - PEKANBARU', 'RS EKA HOSPITAL - PEKANBARU', 'RS AWAL BROS - PEKANBARU'] },
  { nama: 'Bang Dimas', hospitals: ['RS AWAL BROS HANGTUAH', 'RS BHAYANGKARA POLDA - RIAU', 'RS PEKANBARU MEDICAL CENTRE'] },
  { nama: 'Pak Ipul', hospitals: ['RS AWAL BROS AHMAD YANI PEKANBARU', 'RSUD ARIFIN ACHMAD - PEKANBARU', 'RS PROF. Dr. TABRANI - PEKANBARU', 'RS UMUM HERMINA PEKANBARU'] },
  { nama: 'Kak Lina', hospitals: ['RS AWAL BROS PANAM - PEKANBARU', 'RS AULIA HOSPITAL - PEKANBARU', 'RS MURNI TEGUH ERIA'] }
];

async function main() {
  if (hospitals.length !== 71 || activeHospitals.length !== 71 || inactiveHospitals.length !== 0) throw new Error('Daftar RS tidak valid.');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [existing] = await conn.query('SELECT id, nama_rs FROM hospitals');
    const byNormalizedName = new Map(existing.map((row) => [normalizeNamaRs(row.nama_rs), row]));
    let inserted = 0;
    let updated = 0;
    for (const hospital of hospitals) {
      const targetKey = normalizeNamaRs(hospital.nama_rs);
      let matched = byNormalizedName.get(targetKey);
      let isRename = false;
      if (!matched) {
        const legacyName = legacyNameAliases.get(targetKey);
        if (legacyName) {
          matched = byNormalizedName.get(normalizeNamaRs(legacyName));
          if (matched) isRename = true;
        }
      }
      if (matched) {
        updated += 1;
        if (!dryRun) {
          await conn.execute(
            'UPDATE hospitals SET nama_rs = ?, alamat = ?, latitude = ?, longitude = ?, is_active = ?, radius_meter = ? WHERE id = ?',
            [hospital.nama_rs, hospital.alamat, hospital.latitude, hospital.longitude, hospital.is_active, RADIUS_METER, matched.id]
          );
          if (isRename) {
            byNormalizedName.delete(normalizeNamaRs(matched.nama_rs));
            byNormalizedName.set(targetKey, { id: matched.id, nama_rs: hospital.nama_rs });
          }
        }
      } else {
        inserted += 1;
        if (!dryRun) {
          const [result] = await conn.execute(
            'INSERT INTO hospitals (nama_rs, alamat, latitude, longitude, is_active, radius_meter) VALUES (?, ?, ?, ?, ?, ?)',
            [hospital.nama_rs, hospital.alamat, hospital.latitude, hospital.longitude, hospital.is_active, RADIUS_METER]
          );
          byNormalizedName.set(targetKey, { id: result.insertId, nama_rs: hospital.nama_rs });
        }
      }
    }

    const [officers] = await conn.query('SELECT id, nama FROM officers WHERE is_active = 1');
    const byOfficerName = new Map(officers.map((officer) => [officer.nama.toLowerCase(), officer]));
    for (const target of officerTargets) {
      const officer = byOfficerName.get(target.nama.toLowerCase());
      if (!officer) {
        console.warn(`WARNING: Target officer absent: ${target.nama}. No hospital plotting created.`);
        continue;
      }
      for (const hospitalName of target.hospitals) {
        const hospital = byNormalizedName.get(normalizeNamaRs(hospitalName));
        if (!hospital) throw new Error(`Target hospital missing: ${hospitalName}`);
        if (!dryRun) await conn.execute(
          `INSERT INTO officer_hospitals (officer_id, hospital_id, is_primary, is_active)
           VALUES (?, ?, 1, 1)
           ON DUPLICATE KEY UPDATE is_primary = 1, is_active = 1, ended_at = NULL, assigned_at = NOW()`,
          [officer.id, hospital.id]
        );
      }
    }

    if (dryRun) await conn.rollback(); else await conn.commit();
    console.log(`${dryRun ? 'DRY RUN' : 'IMPORT'}: inserted=${inserted}, updated=${updated}`);
    console.log('Expected managed hospitals: total=71, active=71, inactive=0');
    if (!dryRun) {
      const [currentHospitals] = await conn.query('SELECT nama_rs, is_active FROM hospitals');
      const managedNames = new Set(hospitals.map((hospital) => normalizeNamaRs(hospital.nama_rs)));
      const managed = currentHospitals.filter((hospital) => managedNames.has(normalizeNamaRs(hospital.nama_rs)));
      const active = managed.filter((hospital) => hospital.is_active === 1).length;
      console.log(`Managed hospitals: total=${managed.length}, active=${active}, inactive=${managed.length - active}`);
    }
  } finally {
    conn.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { normalizeNamaRs };
