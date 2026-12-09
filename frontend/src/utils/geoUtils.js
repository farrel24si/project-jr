/**
 * Validasi ketat koordinat geografis (latitude & longitude):
 * - Menolak null, undefined, string kosong, boolean, NaN, Infinity, serta pasangan (0, 0).
 * - Mengizinkan koordinat di garis khatulistiwa (latitude === 0) selama longitude valid dan bukan 0.
 */
export function isValidCoordPair(lat, lng) {
  if (
    lat === null || lat === undefined || lat === '' || typeof lat === 'boolean' || Array.isArray(lat) ||
    lng === null || lng === undefined || lng === '' || typeof lng === 'boolean' || Array.isArray(lng) ||
    (typeof lat === 'string' && lat.trim() === '') ||
    (typeof lng === 'string' && lng.trim() === '')
  ) {
    return false;
  }
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return false;
  if (numLat === 0 && numLng === 0) return false;
  return numLat >= -90 && numLat <= 90 && numLng >= -180 && numLng <= 180;
}
