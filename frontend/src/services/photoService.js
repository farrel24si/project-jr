import { getAuthToken, clearAuthToken } from './api.js';

const memoryPhotoCache = new Map();
const inFlightRequests = new Map();
const MAX_MEMORY_PHOTO_ENTRIES = 150;
let photoCacheEpoch = 0;
const SESSION_CACHE_PREFIX = 'jr_photo_cache_';
const LOCAL_CACHE_PREFIX = 'jr_photo_loc_';

function isProtectedUploadPath(src) {
  return typeof src === 'string' && (src.includes('/uploads/') || src.startsWith('uploads/'));
}

function setBoundedMemoryPhoto(key, value) {
  if (!key || !value) return;
  if (memoryPhotoCache.has(key)) {
    const prev = memoryPhotoCache.get(key);
    if (prev && prev !== value && typeof prev === 'string' && prev.startsWith('blob:')) {
      // Hanya revoke jika tidak lagi direferensikan oleh key lain
      let stillUsed = false;
      for (const [k, v] of memoryPhotoCache.entries()) {
        if (k !== key && v === prev) {
          stillUsed = true;
          break;
        }
      }
      if (!stillUsed) {
        try { URL.revokeObjectURL(prev); } catch (_) {}
      }
    }
    memoryPhotoCache.delete(key);
  }
  while (memoryPhotoCache.size >= MAX_MEMORY_PHOTO_ENTRIES) {
    const oldestKey = memoryPhotoCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestVal = memoryPhotoCache.get(oldestKey);
    memoryPhotoCache.delete(oldestKey);
    if (typeof oldestVal === 'string' && oldestVal.startsWith('blob:')) {
      const stillReferenced = Array.from(memoryPhotoCache.values()).includes(oldestVal);
      if (!stillReferenced) {
        try { URL.revokeObjectURL(oldestVal); } catch (_) {}
      }
    }
  }
  memoryPhotoCache.set(key, value);
}

const DB_NAME = 'jr_photos_db';
const DB_VERSION = 1;
const STORE_NAME = 'photos';

let dbPromise = null;

/**
 * Inisialisasi IndexedDB untuk penyimpanan foto asli persisten
 * Tanpa batas quota 1.5MB sessionStorage sehingga foto asli lapangan tersimpan aman dan tidak hilang
 */
function getDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = (e) => {
          const db = e.target.result;
          try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const getAllReq = store.getAll();
            getAllReq.onsuccess = () => {
              const records = getAllReq.result || [];
              records.forEach((rec) => {
                if (rec && rec.key && rec.data) {
                  const keyStr = String(rec.key).trim();
                  const isDeadBlob = typeof rec.data === 'string' && rec.data.startsWith('blob:');
                  if (!/^\d+$/.test(keyStr) && !isDeadBlob) {
                    memoryPhotoCache.set(rec.key, rec.data);
                  }
                }
              });
            };
          } catch (_) {}
          resolve(db);
        };
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

// Inisialisasi awal saat bundle dimuat di browser
if (typeof window !== 'undefined') {
  getDb();
  // Bersihkan cache lama yang sempat tersimpan dengan key angka telanjang (misal '1')
  // atau data: URL lama yang mengklaim nama file resmi /uploads/ atau VISIT
  try {
    [sessionStorage, localStorage].forEach((store) => {
      if (!store) return;
      for (let i = store.length - 1; i >= 0; i--) {
        const k = store.key(i);
        if (k && (k.startsWith(SESSION_CACHE_PREFIX) || k.startsWith(LOCAL_CACHE_PREFIX))) {
          const stripped = k.replace(SESSION_CACHE_PREFIX, '').replace(LOCAL_CACHE_PREFIX, '');
          if (/^\d+$/.test(stripped) || k.includes('uploads') || k.includes('VISIT_') || k.includes('mon_') || k.includes('visit_')) {
            store.removeItem(k);
          }
        }
      }
    });
    getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const st = tx.objectStore(STORE_NAME);
        const req = st.getAll();
        req.onsuccess = () => {
          (req.result || []).forEach((row) => {
            if (row && row.key) {
              const kStr = String(row.key);
              if (
                /^\d+$/.test(kStr) ||
                (typeof row.data === 'string' && row.data.startsWith('blob:')) ||
                (kStr.includes('uploads') &&
                  typeof row.data === 'string' &&
                  row.data.startsWith('data:'))
              ) {
                st.delete(row.key);
                memoryPhotoCache.delete(row.key);
              }
            }
          });
        };
      } catch (_) {}
    });
  } catch (_) {}
}

/**
 * Normalisasi key pencarian foto (mengambil nama file jika berupa URL)
 */
export function normalizePhotoKey(key) {
  if (!key) return '';
  const s = String(key).trim();
  const avatarMatch = s.match(/\/?uploads\/(avatars\/[^?#]+)/i);
  if (avatarMatch) {
    return avatarMatch[1];
  }
  if (s.includes('/')) {
    return s.split('/').pop().split('?')[0];
  }
  return s;
}

/**
 * Menyimpan data foto (Base64 Data URL atau Object URL) ke cache multi-tier:
 * 1. In-memory Map (akses instan sinkron)
 * 2. IndexedDB (penyimpanan persisten tahan refresh, tanpa batas quota 1.5MB)
 * 3. SessionStorage & LocalStorage (fallback sekunder)
 */
export function cachePhoto(key, dataUrlOrBlob) {
  if (!key || !dataUrlOrBlob) return;
  const rawKey = String(key).trim();
  // Cegah caching pada key angka telanjang (misal '1', '2') yang bertabrakan antar kasus/kunjungan berbeda
  if (/^\d+$/.test(rawKey)) {
    return;
  }
  const normalizedKey = normalizePhotoKey(rawKey);

  setBoundedMemoryPhoto(rawKey, dataUrlOrBlob);
  if (normalizedKey && normalizedKey !== rawKey) {
    setBoundedMemoryPhoto(normalizedKey, dataUrlOrBlob);
  }

  const isBlobUrl = typeof dataUrlOrBlob === 'string' && dataUrlOrBlob.startsWith('blob:');
  const isProtected = isProtectedUploadPath(rawKey) || /^(VISIT_|mon_|visit_)/i.test(normalizedKey);

  // Simpan foto lokal non-upload ke IndexedDB sementara (tanpa duplikasi ke localStorage/sessionStorage yang menghabiskan kuota)
  if (!isBlobUrl && !isProtected) {
    getDb()
      .then((db) => {
        if (!db) return;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put({ key: rawKey, data: dataUrlOrBlob, updatedAt: Date.now() });
        } catch (_) {}
      })
      .catch(() => {});
  }
}

/**
 * Mengambil foto dari cache lokal multi-tier (sinkron)
 */
export function getCachedPhoto(key) {
  if (!key) return null;
  const rawKey = String(key).trim();
  // Cegah pencarian pada key angka telanjang (misal '1', '2') yang bertabrakan antar kasus/kunjungan berbeda
  if (/^\d+$/.test(rawKey)) {
    return null;
  }
  const normalizedKey = normalizePhotoKey(rawKey);

  if (memoryPhotoCache.has(rawKey)) {
    const val = memoryPhotoCache.get(rawKey);
    memoryPhotoCache.delete(rawKey);
    memoryPhotoCache.set(rawKey, val);
    return val;
  }
  if (normalizedKey && memoryPhotoCache.has(normalizedKey)) {
    const val = memoryPhotoCache.get(normalizedKey);
    memoryPhotoCache.delete(normalizedKey);
    memoryPhotoCache.set(normalizedKey, val);
    return val;
  }

  // Cek sessionStorage
  if (typeof sessionStorage !== 'undefined' && normalizedKey) {
    try {
      const stored =
        sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${normalizedKey}`) ||
        sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${rawKey}`);
      if (stored && !stored.startsWith('blob:')) {
        setBoundedMemoryPhoto(normalizedKey, stored);
        if (rawKey !== normalizedKey) setBoundedMemoryPhoto(rawKey, stored);
        return stored;
      }
    } catch (_) {}
  }

  // Cek localStorage
  if (typeof localStorage !== 'undefined' && normalizedKey) {
    try {
      const stored =
        localStorage.getItem(`${LOCAL_CACHE_PREFIX}${normalizedKey}`) ||
        localStorage.getItem(`${LOCAL_CACHE_PREFIX}${rawKey}`);
      if (stored && !stored.startsWith('blob:')) {
        setBoundedMemoryPhoto(normalizedKey, stored);
        if (rawKey !== normalizedKey) setBoundedMemoryPhoto(rawKey, stored);
        return stored;
      }
    } catch (_) {}
  }

  return null;
}

export async function clearPhotoCache() {
  photoCacheEpoch += 1;
  for (const val of memoryPhotoCache.values()) {
    if (typeof val === 'string' && val.startsWith('blob:')) {
      try { URL.revokeObjectURL(val); } catch (_) {}
    }
  }
  memoryPhotoCache.clear();
  inFlightRequests.clear();

  try {
    [sessionStorage, localStorage].forEach((store) => {
      if (!store) return;
      for (let i = store.length - 1; i >= 0; i--) {
        const k = store.key(i);
        if (k && (k.startsWith(SESSION_CACHE_PREFIX) || k.startsWith(LOCAL_CACHE_PREFIX))) {
          store.removeItem(k);
        }
      }
    });
  } catch (_) {}

  try {
    const db = await getDb();
    if (db) {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
    }
  } catch (_) {}
}

/**
 * Memuat foto dari URL bukti backend dengan menyertakan token autentikasi (Authorization: Bearer)
 * Mencegah error 401/403 yang menyebabkan foto kembali ke SVG default.
 */
export async function loadAuthenticatedPhoto(src) {
  if (!src || typeof src !== 'string') return null;

  // Jika sudah berupa Data URL atau Blob URL, langsung gunakan
  if (src.startsWith('data:') || src.startsWith('blob:')) {
    return src;
  }

  const isUploadPath = isProtectedUploadPath(src);

  // Cek cache lokal sinkron (untuk /uploads/, hanya gunakan cache jika sudah berupa Object URL blob: aktif)
  const cached = getCachedPhoto(src);
  if (cached) {
    if (!isUploadPath || (typeof cached === 'string' && cached.startsWith('blob:'))) {
      return cached;
    }
  }

  // Jika URL tidak mengarah ke /uploads/, cek IndexedDB lalu kembalikan langsung
  if (!isUploadPath) {
    const db = await getDb();
    if (db) {
      const fromDb = await new Promise((res) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const normKey = normalizePhotoKey(src);
          const req = store.get(src);
          req.onsuccess = () => {
            if (req.result?.data) {
              res(req.result.data);
              return;
            }
            if (normKey && normKey !== src) {
              try {
                const reqFallback = store.get(normKey);
                reqFallback.onsuccess = () => res(reqFallback.result?.data || null);
                reqFallback.onerror = () => res(null);
                return;
              } catch (_) {}
            }
            res(null);
          };
          req.onerror = () => res(null);
        } catch (_) {
          res(null);
        }
      });
      if (fromDb) {
        cachePhoto(src, fromDb);
        return fromDb;
      }
    }
    return src;
  }

  const relMatch = src.match(/\/?uploads\/([^?#]+)/i);
  const relPath = relMatch ? relMatch[1] : normalizePhotoKey(src);
  if (!relPath) return null;

  // Deduplikasi fetch paralel untuk file upload yang sama
  if (inFlightRequests.has(relPath)) {
    return inFlightRequests.get(relPath);
  }

  const targetPath = `/uploads/${relPath}`;
  const apiBase = ((typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || '').replace(/\/+$/, '');
  const candidateUrls = apiBase && !targetPath.startsWith(apiBase)
    ? [`${apiBase}${targetPath}`, targetPath]
    : [targetPath];

  const fetchPromise = (async () => {
    const reqEpoch = photoCacheEpoch;
    const token = getAuthToken();
    const headers = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    for (const baseUrl of candidateUrls) {
      try {
        const res = await fetch(baseUrl, {
          method: 'GET',
          headers
        });

        if (res.status === 401) {
          const hadToken = Boolean(getAuthToken());
          clearAuthToken();
          if (hadToken && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('jr_auth_expired', { detail: { endpoint: baseUrl } }));
          }
          return null;
        }

        if (!res.ok) {
          console.warn(`[photoService] Gagal memuat foto ${baseUrl}: HTTP ${res.status}`);
          continue;
        }

        const contentType = res.headers.get('content-type') || '';
        if (contentType && !contentType.startsWith('image/')) {
          console.warn(`[photoService] Respons bukan gambar untuk ${baseUrl}: ${contentType}`);
          continue;
        }

        const blob = await res.blob();
        if (!blob || blob.size === 0) {
          continue;
        }
        if (reqEpoch !== photoCacheEpoch || !getAuthToken()) {
          return null;
        }

        const objectUrl = URL.createObjectURL(blob);
        setBoundedMemoryPhoto(src, objectUrl);
        if (targetPath !== src) setBoundedMemoryPhoto(targetPath, objectUrl);
        if (relPath !== targetPath && relPath !== src) setBoundedMemoryPhoto(relPath, objectUrl);
        return objectUrl;
      } catch (err) {
        console.warn(`[photoService] Error fetching authenticated photo ${baseUrl}:`, err.message);
      }
    }
    return null;
  })();

  inFlightRequests.set(relPath, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    inFlightRequests.delete(relPath);
  }
}

export default {
  cachePhoto,
  getCachedPhoto,
  normalizePhotoKey,
  loadAuthenticatedPhoto,
  clearPhotoCache
};
