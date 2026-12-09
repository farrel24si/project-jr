/**
 * Utility Pemformatan Tanggal & Waktu Standar Jasa Raharja
 * Format seragam: "11 November 2026", "09.30 WIB"
 */

const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

/**
 * Parsing tanggal secara aman dan robust:
 * Menangani string ISO, Date object, timestamp, format DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD
 */
export function parseDateSafe(dateInput) {
  if (!dateInput) return null;
  if (dateInput instanceof Date) {
    return isNaN(dateInput.getTime()) ? null : dateInput;
  }
  if (typeof dateInput === 'number') {
    const d = new Date(dateInput);
    return isNaN(d.getTime()) ? null : d;
  }

  const s = String(dateInput).trim();
  if (!s) return null;

  // 1. Format DD/MM/YYYY atau DD-MM-YYYY (contoh: 31/10/2026 atau 31-10-2026 09:30)
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?)?$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1; // 0-based
    const year = parseInt(dmyMatch[3], 10);
    const hour = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
    const min = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
    const sec = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
    const d = new Date(year, month, day, hour, min, sec);
    if (!isNaN(d.getTime())) return d;
  }

  // 2. Format YYYY-MM-DD atau YYYY/MM/DD (hanya jika bukan ISO string dengan 'T' / zona waktu)
  const ymdMatch = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?)?$/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10) - 1;
    const day = parseInt(ymdMatch[3], 10);
    const hour = ymdMatch[4] ? parseInt(ymdMatch[4], 10) : 0;
    const min = ymdMatch[5] ? parseInt(ymdMatch[5], 10) : 0;
    const sec = ymdMatch[6] ? parseInt(ymdMatch[6], 10) : 0;
    const d = new Date(year, month, day, hour, min, sec);
    if (!isNaN(d.getTime())) return d;
  }

  // 3. Standard JS Date parser (ISO strings, English dates, dsb.)
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return parsed;

  return null;
}

function isTimezoneAwareInput(dateInput) {
  if (!dateInput) return false;
  if (typeof dateInput === 'number' || dateInput instanceof Date) return true;
  if (typeof dateInput === 'string') {
    const s = dateInput.trim();
    return /T\d{2}:\d{2}/i.test(s) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  }
  return false;
}

function getWibParts(dateObj) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(dateObj);
    const map = {};
    parts.forEach((p) => {
      if (p.type !== 'literal') map[p.type] = p.value;
    });
    return {
      year: parseInt(map.year, 10),
      monthIndex: parseInt(map.month, 10) - 1,
      day: parseInt(map.day, 10),
      hours: parseInt(map.hour, 10) % 24,
      minutes: parseInt(map.minute, 10)
    };
  } catch (_) {
    const wibDate = new Date(dateObj.getTime() + 7 * 60 * 60 * 1000);
    return {
      year: wibDate.getUTCFullYear(),
      monthIndex: wibDate.getUTCMonth(),
      day: wibDate.getUTCDate(),
      hours: wibDate.getUTCHours(),
      minutes: wibDate.getUTCMinutes()
    };
  }
}

/**
 * Mengembalikan tanggal hari ini dalam zona waktu Asia/Jakarta (WIB) dengan format YYYY-MM-DD
 */
export function getTodayWibDateString(referenceDate = new Date()) {
  const d = parseDateSafe(referenceDate) || new Date();
  const { year, monthIndex, day } = getWibParts(d);
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Format tanggal Indonesia seragam: contoh "11 November 2026"
 */
export function formatDateIndo(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return dateInput ? String(dateInput) : '—';

  if (isTimezoneAwareInput(dateInput)) {
    const { day, monthIndex, year } = getWibParts(d);
    const monthName = INDONESIAN_MONTHS[monthIndex] || '';
    return `${day} ${monthName} ${year}`;
  }

  const day = d.getDate();
  const monthName = INDONESIAN_MONTHS[d.getMonth()] || '';
  const year = d.getFullYear();

  return `${day} ${monthName} ${year}`;
}

/**
 * Mengecek apakah input tanggal memiliki komponen waktu eksplisit (bukan date-only)
 */
function hasExplicitTime(dateInput) {
  if (!dateInput) return false;
  if (typeof dateInput === 'number') return true;
  if (dateInput instanceof Date) {
    return true;
  }
  const s = String(dateInput).trim();
  if (/T\d{2}:\d{2}/.test(s)) return true;
  if (/\s\d{1,2}[:.]\d{2}/.test(s)) return true;
  return false;
}

/**
 * Mengambil jam & menit aktual dari tanggal yang telah di-parse (WIB untuk timestamp berzona waktu).
 */
export function getRealisticTime(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return { hours: 0, minutes: 0 };
  if (isTimezoneAwareInput(dateInput)) {
    const { hours, minutes } = getWibParts(d);
    return { hours, minutes };
  }
  return { hours: d.getHours(), minutes: d.getMinutes() };
}

/**
 * Format jam Indonesia seragam: contoh "09.30 WIB".
 * Mengembalikan fallback ('—' default) bila input tidak punya informasi waktu.
 */
export function formatTimeIndo(dateInput, defaultTime = '—') {
  const d = parseDateSafe(dateInput);
  if (!d) return defaultTime;
  const { hours, minutes } = getRealisticTime(dateInput);
  if (!hasExplicitTime(dateInput) && hours === 0 && minutes === 0) {
    return defaultTime;
  }

  const hStr = String(hours).padStart(2, '0');
  const mStr = String(minutes).padStart(2, '0');
  return `${hStr}.${mStr} WIB`;
}

/**
 * Format tanggal dan waktu seragam: contoh "11 November 2026, 09.30 WIB"
 * Jika input hanya berupa tanggal tanpa jam, tampilkan tanggal saja tanpa mengarang jam.
 */
export function formatDateTimeIndo(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return dateInput ? String(dateInput) : '—';
  const formattedTime = formatTimeIndo(dateInput, '');
  if (!formattedTime) {
    return formatDateIndo(dateInput);
  }
  return `${formatDateIndo(dateInput)}, ${formattedTime}`;
}
