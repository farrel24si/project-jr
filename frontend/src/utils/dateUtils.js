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

/**
 * Format tanggal Indonesia seragam: contoh "11 November 2026"
 */
export function formatDateIndo(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return dateInput ? String(dateInput) : '—';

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
    return dateInput.getHours() !== 0 || dateInput.getMinutes() !== 0;
  }
  const s = String(dateInput).trim();
  if (/T\d{2}:\d{2}/.test(s)) return true;
  if (/\s\d{1,2}[:.]\d{2}/.test(s)) return true;
  return false;
}

/**
 * Mengambil jam & menit aktual dari tanggal yang telah di-parse.
 */
export function getRealisticTime(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return { hours: 0, minutes: 0 };
  return { hours: d.getHours(), minutes: d.getMinutes() };
}

/**
 * Format jam Indonesia seragam: contoh "09.30 WIB".
 * Mengembalikan fallback ('—' default) bila input tidak punya informasi waktu.
 */
export function formatTimeIndo(dateInput, defaultTime = '—') {
  const d = parseDateSafe(dateInput);
  if (!d) return defaultTime;
  if (!hasExplicitTime(dateInput) && d.getHours() === 0 && d.getMinutes() === 0) {
    return defaultTime;
  }

  const hStr = String(d.getHours()).padStart(2, '0');
  const mStr = String(d.getMinutes()).padStart(2, '0');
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
    return formatDateIndo(d);
  }
  return `${formatDateIndo(d)}, ${formattedTime}`;
}
