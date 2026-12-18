process.env.JR_DISABLE_WA_CACHE_DISK = 'true';
const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const { parseLaporanRS, normalizeStatus, normalizeJenisLaka, normalizeDateDDMMYYYY, generateNomorTiket } = require('../src/bot/parser');
const {
  detectHospitalFromGroup,
  resolveHospitalFromGroup,
  handleMessage,
  extractText,
  cacheSentMessage,
  getCachedSentMessage,
  _sentMessagesCache
} = require('../src/bot/whatsapp');
const { mapKeterjaminanFromJenisLaka } = require('../src/services/caseCreation');
const { haversine } = require('../src/utils/geo');
const {
  normalizeWhatsAppNumber,
  buildWhatsAppJid,
  buildNewAssignmentMessage,
  determineReminderType,
  buildReminderMessage,
} = require('../src/services/notifications');

function testAuthRefusesMissingJwtSecret() {
  const script = `
    process.env.JWT_SECRET = '';
    try {
      require(${JSON.stringify(path.resolve(__dirname, '../src/middleware/auth.js'))});
      process.exitCode = 2;
    } catch (error) {
      if (/JWT_SECRET/.test(error.message)) process.exitCode = 0;
      else { console.error(error.message); process.exitCode = 3; }
    }
  `;
  const child = spawnSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, JWT_SECRET: '' },
    encoding: 'utf8'
  });
  assert.equal(child.status, 0, `Missing JWT_SECRET should fail clearly: ${child.stderr}`);
  console.log('PASS testAuthRefusesMissingJwtSecret');
}

function testNormalizeWhatsAppNumber() {
  assert.strictEqual(normalizeWhatsAppNumber('0812-3456-7890'), '6281234567890');
  assert.strictEqual(normalizeWhatsAppNumber('+62 812 3456 7890'), '6281234567890');
  assert.strictEqual(normalizeWhatsAppNumber('6281234567890'), '6281234567890');
  assert.strictEqual(normalizeWhatsAppNumber('12345'), null);
  console.log('PASS testNormalizeWhatsAppNumber');
}

function testBuildWhatsAppJid() {
  assert.strictEqual(buildWhatsAppJid('0812-3456-7890'), '6281234567890@s.whatsapp.net');
  assert.strictEqual(buildWhatsAppJid('12345'), null);
  console.log('PASS testBuildWhatsAppJid');
}

function testBuildNewAssignmentMessage() {
  const message = buildNewAssignmentMessage({
    officerName: 'Andi Pratama',
    ticket: 'JR-ABC123',
    victimName: 'Budi Santoso',
    hospitalName: 'RS Syafira Pekanbaru',
    condition: 'Rawat Inap',
    scheduledAt: new Date('2026-11-11T16:38:01.000Z')
  });
  assert.match(message, /Andi Pratama/);
  assert.match(message, /JR-ABC123/);
  assert.match(message, /Budi Santoso/);
  assert.match(message, /RS Syafira Pekanbaru/);
  assert.match(message, /72 jam/i);
  // Tidak ada timestamp absolut di DM tugas (tanggal detail hanya di pesan pengingat)
  assert.doesNotMatch(message, /\d{4}-\d{2}-\d{2}/);
  assert.doesNotMatch(message, /\d{2}:\d{2}:\d{2}/);
  console.log('PASS testBuildNewAssignmentMessage');
}

function testDetermineReminderType() {
  const now = new Date('2026-11-09T10:00:00.000Z');
  // Sisa 20 jam -> REMINDER_24H
  assert.strictEqual(
    determineReminderType(now, new Date('2026-11-10T06:00:00.000Z')),
    'REMINDER_24H'
  );
  // Sisa 8 jam -> REMINDER_12H
  assert.strictEqual(
    determineReminderType(now, new Date('2026-11-09T18:00:00.000Z')),
    'REMINDER_12H'
  );
  // Sisa 2 jam -> REMINDER_3H
  assert.strictEqual(
    determineReminderType(now, new Date('2026-11-09T12:00:00.000Z')),
    'REMINDER_3H'
  );
  // Sisa 30 jam -> null (belum waktunya)
  assert.strictEqual(
    determineReminderType(now, new Date('2026-11-10T16:00:00.000Z')),
    null
  );
  // Sudah lewat -> null (tidak kirim reminder, dashboard yang handle overdue)
  assert.strictEqual(
    determineReminderType(now, new Date('2026-11-09T09:00:00.000Z')),
    null
  );
  console.log('PASS testDetermineReminderType');
}

function testBuildReminderMessage() {
  const msg = buildReminderMessage({
    officerName: 'Andi',
    ticket: 'JR-XYZ',
    victimName: 'Siti',
    hospitalName: 'RS Prima',
    reminderType: 'REMINDER_3H',
    scheduledAt: new Date('2026-11-09T12:00:00.000Z')
  });
  assert.match(msg, /PENGINGAT BATAS WAKTU KUNJUNGAN/i);
  assert.doesNotMatch(msg, /sisa waktu/i);
  assert.doesNotMatch(msg, /kunjungan pertama/i);
  assert.match(msg, /Batas Kunjungan: 2026-11-09 19:00:00 WIB/);
  assert.match(msg, /Segera lakukan kunjungan fisik/);
  console.log('PASS testBuildReminderMessage');
}

async function testHandleMessageRejectsDmReportUnlessAllowed() {
  const pool = require('../src/config/db');
  const originalExecute = pool.execute;
  const prevAllowDm = process.env.ALLOW_DM_REPORTS;
  delete process.env.ALLOW_DM_REPORTS;

  pool.execute = async () => {
    throw new Error('DB must not be touched when DM #LAPORLAKA is rejected');
  };

  const records = [];
  const sock = {
    sendMessage: async (jid, payload) => { records.push({ jid, payload }); }
  };

  try {
    await handleMessage(sock, {
      key: { remoteJid: '6281234567890@s.whatsapp.net', fromMe: false },
      message: { conversation: '#LAPORLAKA\nRS: RS Syafira Pekanbaru\nNama: Korban DM' }
    });
    assert.strictEqual(records.length, 1);
    assert.match(records[0].payload.text, /Grup WhatsApp Rumah Sakit/i);
  } finally {
    pool.execute = originalExecute;
    if (prevAllowDm !== undefined) process.env.ALLOW_DM_REPORTS = prevAllowDm;
    else delete process.env.ALLOW_DM_REPORTS;
  }
  console.log('PASS testHandleMessageRejectsDmReportUnlessAllowed');
}

function testParseValid() {
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Budi Setiawan
NIK: 1471012345678901
Umur: 34
Alamat: Jl. Sudirman No. 12
Tgl Laka: 29/10/2026
Tgl Masuk: 30/10/2026
Kronologi: Kecelakaan di persimpangan
Status: Rawat Inap`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nama_korban, 'Budi Setiawan');
  assert.strictEqual(result.data.nik, '1471012345678901');
  assert.strictEqual(result.data.umur, 34);
  assert.strictEqual(result.data.rumah_sakit, 'RS Syafira');
  assert.strictEqual(result.data.status_kondisi, 'Rawat Inap');
  assert.strictEqual(result.data.tgl_laka, '29/10/2026');
  console.log('PASS testParseValid');
}

function testNormalizeDateDDMMYYYY() {
  // Contract: canonical DD/MM/YYYY, four-digit year, slash separators only.
  assert.strictEqual(normalizeDateDDMMYYYY('29/10/2026'), '29/10/2026');
  assert.strictEqual(normalizeDateDDMMYYYY('01/05/2026'), '01/05/2026');

  // Single-digit day/month accepted and padded to canonical form.
  assert.strictEqual(normalizeDateDDMMYYYY('1/1/2026'), '01/01/2026');
  assert.strictEqual(normalizeDateDDMMYYYY('9/12/2026'), '09/12/2026');

  // Two-digit year and hyphen separators are not canonical -> rejected.
  assert.strictEqual(normalizeDateDDMMYYYY('29/10/26'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('01/02/05'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('29-10-2026'), null);

  // Rejected MM/DD/YYYY (e.g. month > 12 in 2nd slot or ambiguity)
  assert.strictEqual(normalizeDateDDMMYYYY('10/29/2026'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('12/31/2026'), null);

  // Impossible dates
  assert.strictEqual(normalizeDateDDMMYYYY('31/04/2026'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('29/02/2025'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('29/02/2024'), '29/02/2024'); // leap year valid
  assert.strictEqual(normalizeDateDDMMYYYY('00/10/2026'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('15/13/2026'), null);
  assert.strictEqual(normalizeDateDDMMYYYY('invalid-date'), null);

  // Optional empty values
  assert.strictEqual(normalizeDateDDMMYYYY(''), '');
  assert.strictEqual(normalizeDateDDMMYYYY(null), null);
  assert.strictEqual(normalizeDateDDMMYYYY(undefined), undefined);

  console.log('PASS testNormalizeDateDDMMYYYY');
}

function testParseLaporanRSDateHandling() {
  // Canonical four-digit DD/MM/YYYY; single-digit day/month padded.
  const valid = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Laka: 29/10/2026
Tgl Masuk: 1/1/2026`);
  assert.strictEqual(valid.isValid, true);
  assert.strictEqual(valid.data.tgl_laka, '29/10/2026');
  assert.strictEqual(valid.data.tgl_masuk, '01/01/2026');

  // Two-digit year and hyphen separators rejected in bot reports too.
  const shortYear = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Laka: 29/10/26`);
  assert.strictEqual(shortYear.isValid, false);
  assert.match(shortYear.error, /DD\/MM\/YYYY/);

  const hyphenDate = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Laka: 29-10-2026`);
  assert.strictEqual(hyphenDate.isValid, false);
  assert.match(hyphenDate.error, /DD\/MM\/YYYY/);

  // Optional empty dates
  const emptyDates = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Laka:
Tgl Masuk:`);
  assert.strictEqual(emptyDates.isValid, true);
  assert.strictEqual(emptyDates.data.tgl_laka, '');
  assert.strictEqual(emptyDates.data.tgl_masuk, '');

  // Invalid date format (MM/DD/YYYY or impossible date) in report -> invalid format error
  const invalidDate = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Laka: 10/29/2026`);
  assert.strictEqual(invalidDate.isValid, false);
  assert.match(invalidDate.error, /DD\/MM\/YYYY/);

  const impossibleDate = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Masuk: 31/04/2026`);
  assert.strictEqual(impossibleDate.isValid, false);
  assert.match(impossibleDate.error, /DD\/MM\/YYYY/);

  console.log('PASS testParseLaporanRSDateHandling');
}

function testParseLaporanRSTemplatePlaceholderTglMasuk() {
  // Template placeholder "DD/MM/YYYY" pada Tgl Masuk -> dianggap kosong, laporan valid.
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Masuk: DD/MM/YYYY`;
  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.tgl_masuk, '');
  console.log('PASS testParseLaporanRSTemplatePlaceholderTglMasuk');
}

function testParseLaporanRSTemplatePlaceholderTglLakaCaseInsensitive() {
  // Case-insensitive: "tgl laka: dd/mm/yyyy" juga dianggap kosong.
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Budi
tgl laka: dd/mm/yyyy`;
  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.tgl_laka, '');
  console.log('PASS testParseLaporanRSTemplatePlaceholderTglLakaCaseInsensitive');
}

function testParseLaporanRSNikOpsionalFullTemplateKey() {
  // Key template penuh "NIK (opsional, 16 digit):" -> nik tertangkap, tidak di-drop.
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Budi
NIK (opsional, 16 digit): 1627893678456398`;
  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nik, '1627893678456398');
  console.log('PASS testParseLaporanRSNikOpsionalFullTemplateKey');
}

function testParseLaporanRSInvalidDateStillRejected() {
  // Tanggal tidak mungkin tetap ditolak dengan pesan format DD/MM/YYYY.
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Budi
Tgl Masuk: 31/04/2026`;
  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, false);
  assert.match(result.error, /DD\/MM\/YYYY/);
  console.log('PASS testParseLaporanRSInvalidDateStillRejected');
}

async function testHandleMessageInvalidParseShowsRealError() {
  const pool = require('../src/config/db');
  const originalExecute = pool.execute;
  // Path invalid tidak boleh menyentuh DB sama sekali.
  pool.execute = async () => {
    throw new Error('DB must not be touched on invalid parse path');
  };

  const records = [];
  const sock = {
    sendMessage: async (jid, payload) => { records.push({ jid, payload }); }
  };
  const msg = {
    key: { remoteJid: '123@g.us', participant: 'x@s.whatsapp.net', fromMe: false },
    message: { conversation: '#LAPORLAKA\nNama: X\nTgl Masuk: 31/04/2026' }
  };

  try {
    await handleMessage(sock, msg);

    assert.ok(records.length >= 1, 'Harus ada balasan');
    const textReply = records[0].payload.text;
    assert.match(textReply, /Format tanggal tidak valid/);
    assert.ok(!/nama wajib/i.test(textReply), 'Tidak boleh menyalahkan nama korban');
    assert.match(textReply, /#FORMAT/);
  } finally {
    pool.execute = originalExecute;
  }
  console.log('PASS testHandleMessageInvalidParseShowsRealError');
}

async function testFormatTemplateIsClean() {
  const pool = require('../src/config/db');
  const originalExecute = pool.execute;
  // Path #FORMAT tidak boleh menyentuh DB.
  pool.execute = async () => {
    throw new Error('DB must not be touched on #FORMAT path');
  };

  const records = [];
  const sock = {
    sendMessage: async (jid, payload) => { records.push({ jid, payload }); }
  };

  try {
    // Grup: template tanpa baris RS
    await handleMessage(sock, {
      key: { remoteJid: '123@g.us', participant: 'x@s.whatsapp.net', fromMe: false },
      message: { conversation: '#FORMAT' }
    });
    assert.strictEqual(records.length, 1);
    const grupText = records[0].payload.text;
    assert.match(grupText, /^#LAPORLAKA/);
    assert.match(grupText, /Jenis Laka:\n/);
    assert.match(grupText, /Tgl Laka:\n/);
    assert.match(grupText, /Tgl Masuk:\n/);
    assert.match(grupText, /TKP:\n/);
    assert.doesNotMatch(grupText, /Kronologi:/);
    assert.match(grupText, /Status: Rawat Inap \/ Luka Ringan \/ Luka Berat \/ Meninggal Dunia$/);
    assert.doesNotMatch(grupText, /Tunggal \/ Tidak Tunggal/);
    assert.doesNotMatch(grupText, /DD\/MM\/YYYY/);
    assert.doesNotMatch(grupText, /Selesai/);
    assert.doesNotMatch(grupText, /^RS:/m);

    // DM: template wajib ada baris RS
    records.length = 0;
    await handleMessage(sock, {
      key: { remoteJid: '6281111111111@s.whatsapp.net', fromMe: false },
      message: { conversation: '#format' }
    });
    assert.strictEqual(records.length, 1);
    const dmText = records[0].payload.text;
    assert.match(dmText, /^#LAPORLAKA\nRS: /);
    assert.match(dmText, /Jenis Laka:\n/);
    assert.match(dmText, /TKP:\n/);
    assert.doesNotMatch(dmText, /Kronologi:/);
    assert.doesNotMatch(dmText, /DD\/MM\/YYYY/);
    assert.doesNotMatch(dmText, /Selesai/);
  } finally {
    pool.execute = originalExecute;
  }
  console.log('PASS testFormatTemplateIsClean');
}

function testParseValueWithColon() {
  const text = `#LAPORLAKA
RS: RS Prima
Nama: Ani
NIK: 3201012345678901
Alamat: Jl. Melati 5
Kronologi: Kecelakaan: ditabrak dari belakang saat berhenti`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.kronologi, 'Kecelakaan: ditabrak dari belakang saat berhenti');
  console.log('PASS testParseValueWithColon');
}

function testParseKeyNormalization() {
  const text = `#LAPORLAKA
rumah_sakit: RS Syafira
nama_korban: Cici
nik: 3201012345678901
tanggal_laka: 28/10/2026
tanggal_masuk: 01/11/2026
TKP: Simpang Lampu Merah Panam`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.rumah_sakit, 'RS Syafira');
  assert.strictEqual(result.data.nama_korban, 'Cici');
  assert.strictEqual(result.data.tgl_masuk, '01/11/2026');
  assert.strictEqual(result.data.tgl_laka, '28/10/2026');
  assert.strictEqual(result.data.kronologi, 'Simpang Lampu Merah Panam');
  console.log('PASS testParseKeyNormalization');
}

function testParseNikNonDigits() {
  const text = `#LAPORLAKA
RS: RS Syafira
Nama: Dodi
NIK: 3201-0123-4567-8901`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nik, '3201012345678901');
  console.log('PASS testParseNikNonDigits');
}

function testParseMinimalReport() {
  const text = `#LAPORLAKA
RS: RS Syafira Pekanbaru
Nama: Budi Setiawan`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nama_korban, 'Budi Setiawan');
  assert.strictEqual(result.data.nik, null);
  assert.strictEqual(result.data.jenis_laka, 'Belum Diketahui');
  assert.strictEqual(result.data.status_kondisi, 'Rawat Inap');
  console.log('PASS testParseMinimalReport');
}

function testParseNikEmptyIsOptional() {
  const text = `#LAPORLAKA
RS: RS Prima Pekanbaru
Nama: Siti
NIK:
Umur: 22`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nik, null);
  assert.strictEqual(result.data.umur, 22);
  console.log('PASS testParseNikEmptyIsOptional');
}

function testParseMissingRs() {
  const text = `#LAPORLAKA
Nama: Joko
NIK: 1471012345678901`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, false);
  console.log('PASS testParseMissingRs');
}

function testParseJenisLaka() {
  const tunggal = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira Pekanbaru
Nama: A
Jenis Laka: Tunggal`);
  assert.strictEqual(tunggal.data.jenis_laka, 'Tunggal');

  const tidakTunggal = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira Pekanbaru
Nama: B
jenis_laka: tidak tunggal`);
  assert.strictEqual(tidakTunggal.data.jenis_laka, 'tidak tunggal');

  const bebas = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira Pekanbaru
Nama: C
Jenis Laka: Tabrakan motor vs truk`);
  assert.strictEqual(bebas.data.jenis_laka, 'Tabrakan motor vs truk');

  const kosong = parseLaporanRS(`#LAPORLAKA
RS: RS Syafira Pekanbaru
Nama: D
Jenis Laka:   `);
  assert.strictEqual(kosong.data.jenis_laka, 'Belum Diketahui');

  const panjang = normalizeJenisLaka('X'.repeat(200));
  assert.strictEqual(panjang.length, 150);

  console.log('PASS testParseJenisLaka');
}


function testParseMissingNama() {
  const text = `#LAPORLAKA
RS: RS Syafira
NIK: 1471012345678901`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, false);
  console.log('PASS testParseMissingNama');
}

function testParseNikWrongLengthIsStoredAsNull() {
  const text = `#LAPORLAKA
RS: RS Prima Pekanbaru
Nama: Eko
NIK: 12345`;

  const result = parseLaporanRS(text);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nik, null);
  console.log('PASS testParseNikWrongLengthIsStoredAsNull');
}

function testStatusFallback() {
  assert.strictEqual(normalizeStatus('Pulang Paksa'), 'Rawat Inap');
  assert.strictEqual(normalizeStatus('meninggal dunia'), 'Meninggal Dunia');
  assert.strictEqual(normalizeStatus(''), 'Rawat Inap');
  assert.strictEqual(normalizeStatus(undefined), 'Rawat Inap');
  console.log('PASS testStatusFallback');
}

function testNomorTiketFormat() {
  const tiket = generateNomorTiket();
  assert.ok(/^JR-[0-9A-F]{6}$/.test(tiket), `Format tiket salah: ${tiket}`);
  console.log('PASS testNomorTiketFormat');
}

function testHaversine() {
  const d0 = haversine(0.49968, 101.45475, 0.49968, 101.45475);
  assert.ok(d0 < 1, 'Jarak titik sama harus ~0');
  const d = haversine(0.49968, 101.45475, 0.48231, 101.41892);
  assert.ok(d > 3000 && d < 5000, `Jarak RS Syafira -> RS Prima aneh: ${d}`);
  console.log('PASS testHaversine');
}

// --------- Test parser tanpa RS (requireRumahSakit: false) -----------
function testParseWithoutRs() {
  const text = `#LAPORLAKA
Nama: Budi Setiawan
Umur: 34`;
  const result = parseLaporanRS(text, { requireRumahSakit: false });
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.data.nama_korban, 'Budi Setiawan');
  assert.strictEqual(result.data.rumah_sakit, null);
  console.log('PASS testParseWithoutRs');
}

function testParseWithoutRsStillRequiresNama() {
  const text = `#LAPORLAKA
Umur: 34`;
  const result = parseLaporanRS(text, { requireRumahSakit: false });
  assert.strictEqual(result.isValid, false);
  console.log('PASS testParseWithoutRsStillRequiresNama');
}

// --------- Test deteksi RS dari nama grup WhatsApp -----------
function testDetectHospitalFromGroup() {
  const hospitals = [
    { id: 1, nama_rs: 'RS Prima Pekanbaru' },
    { id: 2, nama_rs: 'RS Syafira Pekanbaru' }
  ];

  // Nama standar
  const h1 = detectHospitalFromGroup('Jasa Raharja - RS Syafira Pekanbaru', hospitals);
  assert.ok(h1, 'Harus cocok RS Syafira');
  assert.strictEqual(h1.id, 2);

  // Format tidak standar
  const h2 = detectHospitalFromGroup('Grup Laka RS Prima Pekanbaru - JR Riau', hospitals);
  assert.ok(h2, 'Harus cocok RS Prima');
  assert.strictEqual(h2.id, 1);

  // Tanpa nama RS
  const h3 = detectHospitalFromGroup('Koordinasi JR Riau 2026', hospitals);
  assert.strictEqual(h3, null, 'Tidak boleh cocok');

  // Lebih dari satu RS dalam judul
  const h4 = detectHospitalFromGroup('RS Syafira Pekanbaru dan RS Prima Pekanbaru', hospitals);
  assert.strictEqual(h4, null, 'Dua RS cocok harus return null');

  console.log('PASS testDetectHospitalFromGroup');
}

function testDetectHospitalLongestFirst() {
  // Cek substring safety: RS Prima vs RS Prima Pekanbaru
  const hospitals = [
    { id: 1, nama_rs: 'RS Prima' },
    { id: 2, nama_rs: 'RS Prima Pekanbaru' }
  ];
  const h = detectHospitalFromGroup('Jasa Raharja RS Prima Pekanbaru', hospitals);
  // Keduanya match — harus null (ambigu: dua RS cocok)
  // Kecuali "RS Prima" sebagai frasa utuh juga ada terpisah oleh batas kata,
  // maka memang ambigu. Deteksi mengembalikan null.
  assert.strictEqual(h, null, 'Ambigu — dua RS cocok');
  console.log('PASS testDetectHospitalLongestFirst');
}

function testResolveHospitalFromGroup() {
  const hospitals = [
    { id: 1, nama_rs: 'RS Prima Pekanbaru' },
    { id: 2, nama_rs: 'RS Syafira Pekanbaru' }
  ];

  // 1. Binding JID grup aktif yang persis diprioritaskan.
  const bindings = [
    { group_jid: '123456789@g.us', hospital_id: 2 }
  ];
  const viaJid = resolveHospitalFromGroup('JR - RS Prima', '123456789@g.us', hospitals, [], bindings);
  assert.ok(viaJid, 'Binding JID harus menang');
  assert.strictEqual(viaJid.id, 2);

  // 2. Alias aktif unik menang atas canonical name.
  const aliases = [
    { alias_normalized: 'rs prima', alias_display: 'RS Prima', hospital_id: 1, is_active: 1 }
  ];
  const viaAlias = resolveHospitalFromGroup('JR - RS Prima', '999999999@g.us', hospitals, aliases, []);
  assert.ok(viaAlias, 'Alias harus menghasilkan RS');
  assert.strictEqual(viaAlias.id, 1, 'Alias RS Prima harus menunjuk RS Prima Pekanbaru');

  // 3. Alias tidak dikenal -> null (canonical fallback tidak cocok juga).
  const unknown = resolveHospitalFromGroup('JR - RS Tak Dikenal', '999999999@g.us', hospitals, aliases, []);
  assert.strictEqual(unknown, null, 'Alias tidak dikenal harus null');

  // 4. Alias sama dipetakan ke dua RS -> ambigu, null.
  const ambiguousAliases = aliases.concat([
    { alias_normalized: 'rs prima', alias_display: 'RS Prima', hospital_id: 2, is_active: 1 }
  ]);
  const ambiguous = resolveHospitalFromGroup('JR - RS Prima', '999999999@g.us', hospitals, ambiguousAliases, []);
  assert.strictEqual(ambiguous, null, 'Alias ambigu harus null');

  // 5. Normalisasi alias: lowercase, trim, spasi berulang, tanda baca.
  const messy = resolveHospitalFromGroup('JR - RS  Prima!!!', '999999999@g.us', hospitals, aliases, []);
  assert.ok(messy, 'Normalisasi harus tetap cocok');
  assert.strictEqual(messy.id, 1);

  // 6. Canonical fallback hanya bila hasil tepat satu.
  const canonical = resolveHospitalFromGroup('Jasa Raharja - RS Syafira Pekanbaru', '999999999@g.us', hospitals, [], []);
  assert.ok(canonical, 'Fallback canonical harus cocok');
  assert.strictEqual(canonical.id, 2);

  const twoCanonical = resolveHospitalFromGroup('RS Syafira Pekanbaru dan RS Prima Pekanbaru', '999999999@g.us', hospitals, [], []);
  assert.strictEqual(twoCanonical, null, 'Dua RS cocok harus null');

  // 7. Alias diaktifkan untuk RS non-aktif -> tidak dipakai.
  const inactiveHospital = resolveHospitalFromGroup('JR - RS Prima', '999999999@g.us', [hospitals[1]], aliases, []);
  assert.strictEqual(inactiveHospital, null, 'Alias menunjuk RS non-aktif harus null');

  // 8. Binding JID menunjuk RS non-aktif -> tidak dipakai, lanjut ke alias.
  const jidToInactive = resolveHospitalFromGroup('JR - RS Prima', '123456789@g.us', [hospitals[0]], aliases, bindings);
  assert.ok(jidToInactive, 'Binding JID ke RS non-aktif harus lanjut ke alias');
  assert.strictEqual(jidToInactive.id, 1);

  console.log('PASS testResolveHospitalFromGroup');
}

function testDetectHospitalShortKeywordsWithoutPekanbaru() {
  const activeHospitalsRiau = [
    { id: 1, nama_rs: 'RS AWAL BROS - PEKANBARU' },
    { id: 2, nama_rs: 'RS SYAFIRA - PEKANBARU' },
    { id: 3, nama_rs: 'RS EKA HOSPITAL - PEKANBARU' },
    { id: 4, nama_rs: 'RS AWAL BROS HANGTUAH' },
    { id: 5, nama_rs: 'RS BHAYANGKARA POLDA - RIAU' },
    { id: 6, nama_rs: 'RS PEKANBARU MEDICAL CENTRE' },
    { id: 7, nama_rs: 'RS AWAL BROS AHMAD YANI PEKANBARU' },
    { id: 8, nama_rs: 'RSUD ARIFIN ACHMAD - PEKANBARU' },
    { id: 9, nama_rs: 'RS PROF. Dr. TABRANI - PEKANBARU' },
    { id: 10, nama_rs: 'RS UMUM HERMINA PEKANBARU' },
    { id: 11, nama_rs: 'RS AWAL BROS PANAM - PEKANBARU' },
    { id: 12, nama_rs: 'RS AULIA HOSPITAL - PEKANBARU' },
    { id: 13, nama_rs: 'RS MURNI TEGUH ERIA' },
    { id: 14, nama_rs: 'RS Prima Pekanbaru' }
  ];

  const cases = [
    ['Grup Laka RS Syafira', 2],
    ['JR x Syafira', 2],
    ['JR - RS Prima', 14],
    ['Grup Laka Prima', 14],
    ['JR - RS Eka Hospital', 3],
    ['Grup Laka RS Eka', 3],
    ['JR - Eka Hospital', 3],
    ['JR - RS Awal Bros Sudirman', 1],
    ['Grup Laka AB Sudirman', 1],
    ['JR - Awal Bros Pekanbaru', 1],
    ['JR - RS Awal Bros', 1],
    ['JR - RS Awal Bros Panam', 11],
    ['Grup Laka AB Panam', 11],
    ['JR - Awal Bros Ahmad Yani', 7],
    ['Grup Laka RS AB A. Yani', 7],
    ['JR - Awal Bros Hangtuah', 4],
    ['Grup Laka AB Hang Tuah', 4],
    ['JR - RS Bhayangkara', 5],
    ['Grup Laka Bhayangkara', 5],
    ['JR - RS PMC', 6],
    ['Grup Laka Pekanbaru Medical Center', 6],
    ['JR - RSUD Arifin Achmad', 8],
    ['Grup Laka RS Arifin Ahmad', 8],
    ['JR - RS Tabrani', 9],
    ['Grup Laka Prof Tabrani', 9],
    ['JR - RS Hermina', 10],
    ['Grup Laka RSU Hermina', 10],
    ['JR - RS Aulia', 12],
    ['Grup Laka Aulia Soebrantas', 12],
    ['JR - RS Murni Teguh', 13],
    ['Grup Laka RS Eria', 13]
  ];

  for (const [subject, expectedId] of cases) {
    const matched = resolveHospitalFromGroup(subject, '999@g.us', activeHospitalsRiau, [], []);
    assert.ok(matched, `Harus mendeteksi RS untuk judul grup: "${subject}"`);
    assert.strictEqual(
      matched.id,
      expectedId,
      `Judul grup "${subject}" seharusnya cocok ke ID ${expectedId}, tetapi dapat ID ${matched.id} (${matched.nama_rs})`
    );
  }

  // Kata umum/lokasi saja tanpa nama RS tidak boleh mencocokkan RS mana pun
  assert.strictEqual(resolveHospitalFromGroup('Grup Koordinasi Laka Pekanbaru Riau', '999@g.us', activeHospitalsRiau, [], []), null);
  assert.strictEqual(resolveHospitalFromGroup('Grup Rumah Sakit Umum Daerah', '999@g.us', activeHospitalsRiau, [], []), null);

  // Dua nama singkat RS berbeda dalam satu judul grup harus tetap ditolak (ambigu)
  assert.strictEqual(resolveHospitalFromGroup('Grup Laka Syafira & Hermina', '999@g.us', activeHospitalsRiau, [], []), null);
  assert.strictEqual(resolveHospitalFromGroup('Grup AB Sudirman & AB Panam', '999@g.us', activeHospitalsRiau, [], []), null);

  console.log('PASS testDetectHospitalShortKeywordsWithoutPekanbaru');
}


async function testSentMessageRetryCache() {
  const sampleMsg = {
    key: { remoteJid: '6281234567890@s.whatsapp.net', fromMe: true, id: 'MSG-RETRY-001' },
    message: { conversation: 'Pesan pengingat SLA' }
  };
  cacheSentMessage(sampleMsg);
  const byJidAndId = await getCachedSentMessage({ remoteJid: '6281234567890@s.whatsapp.net', id: 'MSG-RETRY-001' });
  const byIdOnly = await getCachedSentMessage({ id: 'MSG-RETRY-001' });
  assert.deepStrictEqual(byJidAndId, { conversation: 'Pesan pengingat SLA' });
  assert.deepStrictEqual(byIdOnly, { conversation: 'Pesan pengingat SLA' });
  console.log('PASS testSentMessageRetryCache');
}

function testMapKeterjaminanFromJenisLaka() {
  assert.strictEqual(mapKeterjaminanFromJenisLaka('Tidak Tunggal'), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka('Tunggal'), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka('Belum Diketahui'), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka(null), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka(undefined), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka(''), 'Belum Dikonfirmasi');
  assert.strictEqual(mapKeterjaminanFromJenisLaka('Tabrakan motor vs mobil'), 'Belum Dikonfirmasi');
  console.log('PASS testMapKeterjaminanFromJenisLaka');
}

async function testLookupNikRouteHandler() {
  const casesRouter = require('../src/routes/cases');
  const pool = require('../src/config/db');
  const originalExecute = pool.execute;

  // Pastikan /lookup-nik/:nik terdaftar SEBELUM /:id agar tidak tertangkap sebagai :id
  const getPaths = casesRouter.stack
    .filter((layer) => layer.route && layer.route.methods.get)
    .map((layer) => layer.route.path);
  const lookupIdx = getPaths.indexOf('/lookup-nik/:nik');
  const byIdIdx = getPaths.indexOf('/:id');
  assert.ok(lookupIdx !== -1, 'Route GET /lookup-nik/:nik harus ada');
  assert.ok(byIdIdx !== -1 && lookupIdx < byIdIdx, 'GET /lookup-nik/:nik harus sebelum GET /:id');

  const lookupLayer = casesRouter.stack.find(
    (layer) => layer.route && layer.route.path === '/lookup-nik/:nik' && layer.route.methods.get
  );
  const handler = lookupLayer.route.stack[lookupLayer.route.stack.length - 1].handle;

  const callHandler = async (nikParam) => {
    let statusCode = 200;
    let payload = null;
    const req = { params: { nik: nikParam }, user: { role: 'petugas', officerId: 2 } };
    const res = {
      status(code) { statusCode = code; return this; },
      json(body) { payload = body; return this; }
    };
    await handler(req, res);
    return { statusCode, payload };
  };

  try {
    // 1. NIK bukan 16 digit -> 400 tanpa menyentuh DB
    pool.execute = async () => { throw new Error('DB tidak boleh diakses untuk NIK tidak valid'); };
    const badRes = await callHandler('12345');
    assert.strictEqual(badRes.statusCode, 400);
    assert.strictEqual(badRes.payload.success, false);

    // 2. NIK valid & ditemukan -> found: true
    pool.execute = async () => [[{ id: 10, nik: '1471012345678901', nama_korban: 'Budi', rumah_sakit: 'RS Prima Pekanbaru' }]];
    const foundRes = await callHandler('1471012345678901');
    assert.strictEqual(foundRes.statusCode, 200);
    assert.strictEqual(foundRes.payload.success, true);
    assert.strictEqual(foundRes.payload.found, true);
    assert.strictEqual(foundRes.payload.data.nama_korban, 'Budi');

    // 3. NIK valid & belum ada -> found: false, data: null
    pool.execute = async () => [[]];
    const notFoundRes = await callHandler('1471099999999999');
    assert.strictEqual(notFoundRes.statusCode, 200);
    assert.strictEqual(notFoundRes.payload.success, true);
    assert.strictEqual(notFoundRes.payload.found, false);
    assert.strictEqual(notFoundRes.payload.data, null);
  } finally {
    pool.execute = originalExecute;
  }

  console.log('PASS testLookupNikRouteHandler');
}

// --------- Guarantee Letter Service unit tests (Fase 2) -----------

// --------- Guarantee Letter billing item unit tests (Fase 3) -----------

// --------- Batch 1 Regression Tests -----------

function testExtractTextUnwrapsEphemeralAndViewOnce() {
  // Disappearing Messages (ephemeralMessage) + nested viewOnceMessage
  const eph = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: { text: '#LAPORLAKA\nNama: Korban Eph' }
      }
    }
  };
  assert.strictEqual(extractText(eph), '#LAPORLAKA\nNama: Korban Eph');

  const viewOnce = {
    viewOnceMessageV2: {
      message: {
        imageMessage: { caption: '#FORMAT' }
      }
    }
  };
  assert.strictEqual(extractText(viewOnce), '#FORMAT');

  const docCap = {
    ephemeralMessage: {
      message: {
        documentWithCaptionMessage: {
          message: {
            documentMessage: { caption: 'Laporan lampiran' }
          }
        }
      }
    }
  };
  assert.strictEqual(extractText(docCap), 'Laporan lampiran');
  console.log('PASS testExtractTextUnwrapsEphemeralAndViewOnce');
}

async function testSentMessageCacheEviction() {
  _sentMessagesCache.clear();
  for (let i = 0; i < 510; i++) {
    cacheSentMessage({
      key: { remoteJid: `628111111${i}@s.whatsapp.net`, id: `EVICT-${i}` },
      message: { conversation: `Msg ${i}` }
    });
  }
  assert.strictEqual(_sentMessagesCache.size, 500, 'Cache tidak boleh melebihi 500 entri');
  const evicted = await getCachedSentMessage({ id: 'EVICT-0' });
  assert.strictEqual(evicted, undefined, 'Entri terlama harus ter-evict');
  const kept = await getCachedSentMessage({ id: 'EVICT-509' });
  assert.deepStrictEqual(kept, { conversation: 'Msg 509' });
  _sentMessagesCache.clear();
  console.log('PASS testSentMessageCacheEviction');
}

function testImageMagicBytesValidation() {
  const visitsRouter = require('../src/routes/visits');
  const { hasValidImageMagicBytes } = visitsRouter._helpers;
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = Buffer.from('RIFF1234WEBP', 'ascii');
  const fake = Buffer.from('<html>not an image</html>', 'utf8');

  assert.strictEqual(hasValidImageMagicBytes(jpg, 'image/jpeg'), true);
  assert.strictEqual(hasValidImageMagicBytes(png, 'image/png'), true);
  assert.strictEqual(hasValidImageMagicBytes(webp, 'image/webp'), true);
  assert.strictEqual(hasValidImageMagicBytes(fake, 'image/jpeg'), false);
  assert.strictEqual(hasValidImageMagicBytes(png, 'image/jpeg'), false);
  console.log('PASS testImageMagicBytesValidation');
}

function testCasesOptionalFieldsNullUmurAndFreeTextJenisLaka() {
  const casesRouter = require('../src/routes/cases');
  const { validOptionalFields, normalizeCaseDateInput } = casesRouter._helpers;
  assert.strictEqual(validOptionalFields({ umur: null, jenis_laka: 'Tabrakan beruntun 3 motor' }), true);
  assert.strictEqual(validOptionalFields({ umur: -1 }), false);
  assert.strictEqual(validOptionalFields({ jenis_laka: 'A'.repeat(151) }), false);
  assert.strictEqual(normalizeCaseDateInput('2026-12-07'), '07/12/2026');
  console.log('PASS testCasesOptionalFieldsNullUmurAndFreeTextJenisLaka');
}

async function testRbacRejectsNullOfficerId() {
  const casesRouter = require('../src/routes/cases');
  const evidenceRouter = require('../src/routes/evidence');
  const pool = require('../src/config/db');
  const originalExecute = pool.execute;

  const caseByIdLayer = casesRouter.stack.find(
    (layer) => layer.route && layer.route.path === '/:id' && layer.route.methods.get
  );
  const caseByIdHandler = caseByIdLayer.route.stack[caseByIdLayer.route.stack.length - 1].handle;

  const evidenceLayer = evidenceRouter.stack.find(
    (layer) => layer.route && layer.route.path === '/:filename' && layer.route.methods.get
  );
  const evidenceHandler = evidenceLayer.route.stack[evidenceLayer.route.stack.length - 1].handle;

  try {
    let callCount = 0;
    pool.execute = async () => {
      callCount += 1;
      if (callCount === 1) {
        return [[{ id: 1, assigned_officer_id: null, nik: null, rumah_sakit: 'RS Prima' }]];
      }
      return [[]];
    };
    let statusCase = 200;
    let bodyCase = null;
    await caseByIdHandler(
      { params: { id: '1' }, user: { role: 'petugas', officerId: null } },
      { status(c) { statusCase = c; return this; }, json(b) { bodyCase = b; return this; } }
    );
    assert.strictEqual(statusCase, 403, 'Petugas dengan officerId null harus ditolak pada GET /cases/:id');
    assert.strictEqual(bodyCase.success, false);

    pool.execute = async () => [[{ foto_bukti_url: '/uploads/VISIT_1.jpg', visit_officer_id: null, case_id: 1, assigned_officer_id: null, case_nik: null }]];
    let statusEv = 200;
    let bodyEv = null;
    await evidenceHandler(
      { params: { filename: 'VISIT_1.jpg' }, user: { role: 'petugas', officerId: null } },
      { status(c) { statusEv = c; return this; }, json(b) { bodyEv = b; return this; }, set() {} }
    );
    assert.strictEqual(statusEv, 403, 'Petugas dengan officerId null harus ditolak pada GET /uploads/:filename');
    assert.strictEqual(bodyEv.success, false);
  } finally {
    pool.execute = originalExecute;
  }
  console.log('PASS testRbacRejectsNullOfficerId');
}

async function testPatchCaseEditKorbanValidationAndRbac() {
  const casesRouter = require('../src/routes/cases');
  const { validatePatchCasePayload } = casesRouter._helpers;
  const pool = require('../src/config/db');
  const originalGetConnection = pool.getConnection;

  const patchLayer = casesRouter.stack.find(
    (layer) => layer.route && layer.route.path === '/:id' && layer.route.methods.patch
  );
  assert.ok(patchLayer, 'Route PATCH /cases/:id harus terdaftar');

  // Pastikan middleware authorize menolak kabag (read-only) dan mengizinkan admin_pelayanan & petugas
  const authzMiddleware = patchLayer.route.stack[1].handle;
  let kabagStatus = 200;
  authzMiddleware(
    { user: { role: 'kabag' } },
    { status(c) { kabagStatus = c; return this; }, json() { return this; } },
    () => { throw new Error('Kabag tidak boleh lolos authorize PATCH /cases/:id'); }
  );
  assert.strictEqual(kabagStatus, 403);

  const valid = validatePatchCasePayload({
    nama_korban: 'Budi Edit',
    nik: '1471012345678901',
    umur: '28',
    lokasi_kejadian: 'Jl. Riau Ujung',
    tgl_laka: '2026-12-01',
    jenis_laka: 'Laka ganda'
  });
  assert.strictEqual(valid.error, undefined);
  assert.strictEqual(valid.updates.nama_korban, 'Budi Edit');
  assert.strictEqual(valid.updates.umur, 28);
  assert.strictEqual(valid.updates.kronologi, 'Jl. Riau Ujung');
  assert.strictEqual(valid.updates.tgl_laka, '01/12/2026');
  assert.strictEqual(valid.updates.jenis_laka, 'Laka ganda');

  const invalidNik = validatePatchCasePayload({ nik: '12345' });
  assert.ok(invalidNik.error);

  const handler = patchLayer.route.stack[patchLayer.route.stack.length - 1].handle;
  let rolledBack = false;
  let released = false;
  try {
    pool.getConnection = async () => ({
      beginTransaction: async () => {},
      execute: async () => [[{ id: 15, assigned_officer_id: 9 }]],
      commit: async () => {},
      rollback: async () => { rolledBack = true; },
      release: () => { released = true; }
    });

    let statusUnassigned = 200;
    await handler(
      { params: { id: '15' }, body: { nama_korban: 'X' }, user: { role: 'petugas', officerId: 2 } },
      { status(c) { statusUnassigned = c; return this; }, json() { return this; } }
    );
    assert.strictEqual(statusUnassigned, 403);
    assert.strictEqual(rolledBack, true);
    assert.strictEqual(released, true);
  } finally {
    pool.getConnection = originalGetConnection;
  }

  console.log('PASS testPatchCaseEditKorbanValidationAndRbac');
}

function testAuthProfileValidationAndRbac() {
  const authRouter = require('../src/routes/auth');
  const { validateProfileUpdate } = authRouter._helpers;

  const kabagOk = validateProfileUpdate('kabag', {
    nama: 'Dr. Budi Kabag',
    jabatan: 'Kepala Bagian Pelayanan',
    cabang: 'Cabang Riau',
    wilayah: 'Provinsi Riau',
    email: 'Budi.Kabag@JasaRaharja.co.id',
    telepon: '081270019988'
  });
  assert.strictEqual(kabagOk.errorStatus, undefined);
  assert.strictEqual(kabagOk.userUpdates.nama_lengkap, 'Dr. Budi Kabag');
  assert.strictEqual(kabagOk.userUpdates.email, 'budi.kabag@jasaraharja.co.id');
  assert.strictEqual(kabagOk.officerUpdates.telepon, '081270019988');

  const badEmail = validateProfileUpdate('kabag', { email: 'bukan-email' });
  assert.strictEqual(badEmail.errorStatus, 400);

  const badPhone = validateProfileUpdate('petugas', { telepon: '0215551234' });
  assert.strictEqual(badPhone.errorStatus, 400);

  const petugasOk = validateProfileUpdate('petugas', { telepon: '081234567890' });
  assert.strictEqual(petugasOk.errorStatus, undefined);
  assert.strictEqual(petugasOk.officerUpdates.telepon, '081234567890');

  const petugasForbidden = validateProfileUpdate('petugas', { nama: 'Hacker', telepon: '081234567890' });
  assert.strictEqual(petugasForbidden.errorStatus, 403);

  console.log('PASS testAuthProfileValidationAndRbac');
}

function testAvatarMagicBytesValidation() {
  const authRouter = require('../src/routes/auth');
  const { hasValidAvatarMagicBytes } = authRouter._helpers;

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = Buffer.from('RIFF1234WEBP', 'ascii');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');

  assert.strictEqual(hasValidAvatarMagicBytes(jpg, 'image/jpeg'), true);
  assert.strictEqual(hasValidAvatarMagicBytes(png, 'image/png'), true);
  assert.strictEqual(hasValidAvatarMagicBytes(webp, 'image/webp'), true);
  assert.strictEqual(hasValidAvatarMagicBytes(svg, 'image/png'), false);
  console.log('PASS testAvatarMagicBytesValidation');
}

async function testAuthenticateRefreshesOfficerId() {
  const jwt = require('jsonwebtoken');
  const pool = require('../src/config/db');
  const { authenticate, JWT_SECRET } = require('../src/middleware/auth');
  const originalExecute = pool.execute;

  try {
    // Token lama berisi officerId: 5, tetapi di DB officer_id sudah dilepas menjadi null (atau dipindah ke 9)
    const token = jwt.sign({ userId: 77, officerId: 5, role: 'petugas' }, JWT_SECRET, { expiresIn: '1h' });
    pool.execute = async () => [[{ id: 77, role: 'petugas', officer_id: 9, is_active: 1 }]];

    const req = { headers: { authorization: `Bearer ${token}` } };
    let nextCalled = false;
    await authenticate(req, { status() { return this; }, json() { return this; } }, () => { nextCalled = true; });
    assert.strictEqual(nextCalled, true);
    assert.strictEqual(req.user.officerId, 9, 'authenticate harus me-refresh officerId dari DB');
  } finally {
    pool.execute = originalExecute;
  }
  console.log('PASS testAuthenticateRefreshesOfficerId');
}

async function testOfficersPutPetugasPhoneOnlyRbac() {
  const officersRouter = require('../src/routes/officers');
  const putLayer = officersRouter.stack.find(
    (layer) => layer.route && layer.route.path === '/:id' && layer.route.methods.put
  );
  const putHandler = putLayer.route.stack[putLayer.route.stack.length - 1].handle;

  let statusForbiddenField = 200;
  await putHandler(
    {
      params: { id: '3' },
      user: { role: 'petugas', officerId: 3 },
      body: { nama: 'Ganti Nama Sendiri', telepon: '081234567890' }
    },
    { status(c) { statusForbiddenField = c; return this; }, json() { return this; } }
  );
  assert.strictEqual(statusForbiddenField, 403, 'Petugas harus ditolak 403 bila mengubah field selain telepon');

  let statusBadPhone = 200;
  await putHandler(
    {
      params: { id: '3' },
      user: { role: 'petugas', officerId: 3 },
      body: { telepon: '12345' }
    },
    { status(c) { statusBadPhone = c; return this; }, json() { return this; } }
  );
  assert.strictEqual(statusBadPhone, 400, 'Nomor telepon tidak valid harus ditolak 400');
  console.log('PASS testOfficersPutPetugasPhoneOnlyRbac');
}

function testParserBoundsUmurAndNamaLength() {
  const overflowAge = parseLaporanRS('#LAPORLAKA\nRS: RS Syafira\nNama: Budi\nUmur: 081234567890\nStatus: Rawat Inap');
  assert.strictEqual(overflowAge.isValid, true);
  assert.strictEqual(overflowAge.data.umur, null, 'Umur > 150 harus dinormalisasi menjadi null');

  const negAge = parseLaporanRS('#LAPORLAKA\nRS: RS Syafira\nNama: Budi\nUmur: -4\nStatus: Rawat Inap');
  assert.strictEqual(negAge.data.umur, null, 'Umur negatif harus dinormalisasi menjadi null');

  const tooLongName = parseLaporanRS(`#LAPORLAKA\nRS: RS Syafira\nNama: ${'A'.repeat(151)}\nStatus: Rawat Inap`);
  assert.strictEqual(tooLongName.isValid, false, 'Nama > 150 karakter harus ditolak dengan pesan jelas');
  console.log('PASS testParserBoundsUmurAndNamaLength');
}

function testCasesUsiaAliasAndMdTimeValidation() {
  const casesRouter = require('../src/routes/cases');
  const { validatePatchCasePayload, validateMdTimePayload } = casesRouter._helpers;

  const patched = validatePatchCasePayload({ usia: 42 });
  assert.strictEqual(patched.error, undefined);
  assert.strictEqual(patched.updates.umur, 42, 'Alias usia harus dipetakan ke kolom umur');

  const fixedNow = new Date('2026-12-09T12:00:00+07:00').getTime();
  const mdValid = validateMdTimePayload(
    { tanggal_meninggal: '2026-12-09', jam_meninggal: '09:45', dicatat_oleh: 'Siti' },
    fixedNow
  );
  assert.strictEqual(mdValid.error, undefined);
  assert.strictEqual(mdValid.jam_meninggal, '09:45');

  const mdFuture = validateMdTimePayload(
    { tanggal_meninggal: '2026-12-10', jam_meninggal: '09:45' },
    fixedNow
  );
  assert.ok(mdFuture.error, 'Waktu kematian di masa depan harus ditolak');
  console.log('PASS testCasesUsiaAliasAndMdTimeValidation');
}

function testVisitPhoneConfirmationMethodHelper() {
  const visitsRouter = require('../src/routes/visits');
  const { isPhoneConfirmationMethod } = visitsRouter._helpers;
  assert.strictEqual(isPhoneConfirmationMethod('Konfirmasi Telepon'), true);
  assert.strictEqual(isPhoneConfirmationMethod('Konfirmasi Melalui Telepon'), true);
  assert.strictEqual(isPhoneConfirmationMethod('telepon'), true);
  assert.strictEqual(isPhoneConfirmationMethod('Kunjungan Langsung'), false);
  assert.strictEqual(isPhoneConfirmationMethod(''), false);
  assert.strictEqual(isPhoneConfirmationMethod(null), false);
  console.log('PASS testVisitPhoneConfirmationMethodHelper');
}

function testVisitSupportingDocMagicBytesValidation() {
  const visitsRouter = require('../src/routes/visits');
  const { hasValidImageMagicBytes } = visitsRouter._helpers;
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const validWebp = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50
  ]);
  const fakeDoc = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.strictEqual(hasValidImageMagicBytes(validPng, 'image/png'), true);
  assert.strictEqual(hasValidImageMagicBytes(validWebp, 'image/webp'), true);
  assert.strictEqual(hasValidImageMagicBytes(fakeDoc, 'image/png'), false);
  assert.strictEqual(hasValidImageMagicBytes(fakeDoc, 'image/webp'), false);
  console.log('PASS testVisitSupportingDocMagicBytesValidation');
}

function testVisitSanitizeAlasanTerlambatHelper() {
  const visitsRouter = require('../src/routes/visits');
  const { sanitizeBracketTagValue } = visitsRouter._helpers;
  assert.strictEqual(
    sanitizeBracketTagValue('Pasien [ICU]\ndan keluarga   belum hadir'),
    'Pasien (ICU) dan keluarga belum hadir'
  );
  assert.strictEqual(sanitizeBracketTagValue('   '), '');
  assert.strictEqual(sanitizeBracketTagValue(null), '');
  assert.strictEqual(sanitizeBracketTagValue('a'.repeat(600), 500).length, 500);
  console.log('PASS testVisitSanitizeAlasanTerlambatHelper');
}

async function testVisitSubmitReferralSetsSameCreatedAtAndKondisiKorban() {
  const pool = require('../src/config/db');
  const visitsRouter = require('../src/routes/visits');
  const submitLayer = visitsRouter.stack.find(
    (l) => l.route && l.route.path === '/:visitId/submit' && l.route.methods.post
  );
  assert.ok(submitLayer, 'Route POST /:visitId/submit harus ditemukan');
  const handler = submitLayer.route.stack[submitLayer.route.stack.length - 1].handle;

  const originalGetConnection = pool.getConnection;
  const executedCalls = [];
  let committed = false;
  let released = false;

  try {
    pool.getConnection = async () => ({
      beginTransaction: async () => {},
      execute: async (sql, params) => {
        executedCalls.push({ sql, params });
        if (sql.includes('FROM visits WHERE id = ?')) {
          return [[{
            id: 101,
            case_id: 55,
            kunjungan_ke: 1,
            jadwal_kunjungan: new Date(Date.now() + 3600 * 1000).toISOString(),
            status_kunjungan: 'Menunggu'
          }]];
        }
        if (sql.includes('FROM cases WHERE id = ?')) {
          return [[{
            id: 55,
            nomor_tiket: 'JR-TEST55',
            nama_korban: 'Korban Uji Rujukan',
            hospital_id: 1,
            assigned_officer_id: 10,
            status_kondisi: 'Rawat Inap'
          }]];
        }
        if (sql.includes('FROM hospitals WHERE id = ? AND is_active = 1 LIMIT 1')) {
          return [[{ id: 1, nama_rs: 'RS Asal', latitude: '0.5000', longitude: '101.4000', radius_meter: 200 }]];
        }
        if (sql.includes('FROM hospitals WHERE id = ? AND is_active = 1 FOR UPDATE')) {
          return [[{ id: 2, nama_rs: 'RS Tujuan' }]];
        }
        if (sql.includes('FROM officer_hospitals oh')) {
          return [[{ officer_id: 20, id: 20, nama: 'Petugas Tujuan', telepon: null }]];
        }
        if (sql.includes('INSERT INTO case_referrals')) {
          return [{ insertId: 777 }];
        }
        if (sql.includes('INSERT INTO visits')) {
          return [{ insertId: 102 }];
        }
        return [{ affectedRows: 1 }];
      },
      commit: async () => { committed = true; },
      rollback: async () => {},
      release: () => { released = true; }
    });

    let statusCode = 200;
    let jsonPayload = null;
    await handler(
      {
        params: { visitId: '101' },
        user: { officerId: 10, role: 'petugas' },
        body: {
          case_id: '55',
          lat_petugas: '0.5000',
          lng_petugas: '101.4000',
          metode_pemantauan: 'Kunjungan Langsung',
          status_kondisi_terbaru: 'Dirujuk ke RS Lain',
          rujukan_hospital_id: '2',
          alasan_rujukan: 'Butuh ICU',
          catatan_kondisi: 'Pasien dirujuk ke RS Tujuan'
        },
        app: { get: () => null }
      },
      {
        status(code) { statusCode = code; return this; },
        json(payload) { jsonPayload = payload; return this; }
      }
    );

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(jsonPayload?.success, true);
    assert.strictEqual(committed, true);
    assert.strictEqual(released, true);

    const updateVisitCall = executedCalls.find((c) => c.sql.includes('UPDATE visits SET'));
    assert.ok(updateVisitCall, 'Query UPDATE visits harus dijalankan');
    assert.ok(updateVisitCall.sql.includes('kondisi_korban = ?'), 'UPDATE visits harus menyertakan kondisi_korban');
    assert.strictEqual(updateVisitCall.params[2], 'Dirujuk ke RS Lain');

    const insertReferralCall = executedCalls.find((c) => c.sql.includes('INSERT INTO case_referrals'));
    assert.ok(insertReferralCall, 'Query INSERT INTO case_referrals harus dijalankan');
    assert.ok(insertReferralCall.sql.includes('created_at'), 'INSERT INTO case_referrals harus menyertakan created_at');
    const visitActualDate = updateVisitCall.params[1];
    const referralCreatedAt = insertReferralCall.params[8];
    assert.ok(visitActualDate instanceof Date);
    assert.strictEqual(referralCreatedAt, visitActualDate, 'created_at rujukan harus memakai objek Date now yang sama persis');
  } finally {
    pool.getConnection = originalGetConnection;
  }

  console.log('PASS testVisitSubmitReferralSetsSameCreatedAtAndKondisiKorban');
}

const tests = [
  testAuthRefusesMissingJwtSecret,
  testNormalizeWhatsAppNumber,
  testBuildWhatsAppJid,
  testBuildNewAssignmentMessage,
  testDetermineReminderType,
  testBuildReminderMessage,
  testHandleMessageRejectsDmReportUnlessAllowed,
  testParseValid,
  testNormalizeDateDDMMYYYY,
  testParseLaporanRSDateHandling,
  testParseLaporanRSTemplatePlaceholderTglMasuk,
  testParseLaporanRSTemplatePlaceholderTglLakaCaseInsensitive,
  testParseLaporanRSNikOpsionalFullTemplateKey,
  testParseLaporanRSInvalidDateStillRejected,
  testHandleMessageInvalidParseShowsRealError,
  testFormatTemplateIsClean,
  testParseValueWithColon,
  testParseKeyNormalization,
  testParseNikNonDigits,
  testParseMinimalReport,
  testParseNikEmptyIsOptional,
  testParseMissingRs,
  testParseJenisLaka,
  testParseMissingNama,
  testParseNikWrongLengthIsStoredAsNull,
  testStatusFallback,
  testNomorTiketFormat,
  testHaversine,
  testParseWithoutRs,
  testParseWithoutRsStillRequiresNama,
  testDetectHospitalFromGroup,
  testDetectHospitalLongestFirst,
  testResolveHospitalFromGroup,
  testDetectHospitalShortKeywordsWithoutPekanbaru,
  testSentMessageRetryCache,
  testMapKeterjaminanFromJenisLaka,
  testLookupNikRouteHandler,
  testExtractTextUnwrapsEphemeralAndViewOnce,
  testSentMessageCacheEviction,
  testImageMagicBytesValidation,
  testCasesOptionalFieldsNullUmurAndFreeTextJenisLaka,
  testRbacRejectsNullOfficerId,
  testPatchCaseEditKorbanValidationAndRbac,
  testAuthProfileValidationAndRbac,
  testAvatarMagicBytesValidation,
  testAuthenticateRefreshesOfficerId,
  testOfficersPutPetugasPhoneOnlyRbac,
  testParserBoundsUmurAndNamaLength,
  testCasesUsiaAliasAndMdTimeValidation,
  testVisitPhoneConfirmationMethodHelper,
  testVisitSupportingDocMagicBytesValidation,
  testVisitSanitizeAlasanTerlambatHelper,
  testVisitSubmitReferralSetsSameCreatedAtAndKondisiKorban
];

let failed = 0;
(async () => {
  for (const test of tests) {
    try {
      await test();
    } catch (err) {
      failed += 1;
      console.error(`FAIL ${test.name}:`, err.message);
    }
  }

  if (failed > 0) {
    console.error(`${failed} test gagal`);
    process.exitCode = 1;
    return;
  }
  console.log(`Semua ${tests.length} test lulus`);
})();
