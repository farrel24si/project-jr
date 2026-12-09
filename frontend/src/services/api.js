/**
 * API Service for communicating with Backend Express + MySQL
 * Includes JWT Authentication, Cases, Visits, Hospitals, and Officers endpoints.
 */

const API_BASE = ((typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || '').replace(/\/+$/, '');
const TOKEN_KEY = 'jr_auth_token';

export function getAuthToken() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(TOKEN_KEY) || null;
    }
  } catch (_) {}
  return null;
}

export function setAuthToken(token) {
  try {
    if (typeof localStorage !== 'undefined') {
      if (token) {
        localStorage.setItem(TOKEN_KEY, token);
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    }
  } catch (_) {}
}

export function clearAuthToken() {
  setAuthToken(null);
}

async function safeJson(res) {
  try {
    return await res.json();
  } catch (_) {
    return {};
  }
}

function normalizeDateGlForApi(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymd) {
    return `${ymd[3]}/${ymd[2]}/${ymd[1]}`;
  }
  return trimmed;
}

async function fetchWithFallback(endpoint, options = {}) {
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;
  const token = getAuthToken();

  const { timeoutMs = 25000, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: fetchOptions.signal || controller.signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Permintaan ke server melebihi batas waktu (timeout). Periksa koneksi internet Anda.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  // Jika unauthorized (401) dan bukan endpoint login, bersihkan token dan kirim sinyal sesi berakhir
  if (res.status === 401 && !endpoint.includes('/api/auth/login')) {
    clearAuthToken();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jr_auth_expired', { detail: { endpoint } }));
    }
  }

  return res;
}

export const api = {
  getAuthToken,
  setAuthToken,
  clearAuthToken,

  /**
   * Health check backend & database
   */
  async getHealth() {
    const res = await fetchWithFallback('/api/health');
    return await safeJson(res);
  },

  /**
   * Login user (Kabag atau Petugas)
   * POST /api/auth/login
   * Body: { username, password }
   */
  /**
   * Mengakhiri sesi pengguna secara aman di server & lokal
   */
  async logout() {
    try {
      const token = getAuthToken();
      if (token) {
        await fetchWithFallback('/api/auth/logout', { method: 'POST' });
      }
    } catch (_) {
      // Abaikan error jaringan saat logout
    } finally {
      clearAuthToken();
    }
  },

  async login(username, password) {
    const res = await fetchWithFallback('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      const err = new Error(json.message || 'Login gagal.');
      err.status = res.status;
      throw err;
    }
    if (json.token) {
      setAuthToken(json.token);
    }
    return json;
  },

  /**
   * Mengambil data profil user yang sedang login
   * GET /api/auth/me
   */
  async getMe() {
    const res = await fetchWithFallback('/api/auth/me');
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil data user.`);
    }
    const json = await safeJson(res);
    return json.data || null;
  },

  /**
   * Mengambil daftar semua kasus dari tabel cases & rekap visits
   * Format response: { success: true, data: [ { id, nomor_tiket, rumah_sakit, nama_korban, nik, umur, ... } ] }
   */
  async getCases() {
    const res = await fetchWithFallback('/api/cases');
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil data kasus dari server.`);
    }
    const json = await safeJson(res);
    return json.data || [];
  },

  /**
   * Mengambil detail 1 kasus beserta riwayat tabel visits, hospital, and referrals
   * Format response: { success: true, data: { case: {...}, hospital: {...}, assigned_officer: {...}, visits: [...], referrals: [...] } }
   */
  async getCaseById(id) {
    const res = await fetchWithFallback(`/api/cases/${id}`);
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil detail kasus.`);
    }
    const json = await safeJson(res);
    return json.data || null;
  },

  /**
   * Input kasus manual ke backend
   * POST /api/cases
   * Body: { hospital_id, nama_korban, nomor_laporan, ruangan_rs, nik, umur, jenis_kelamin, alamat, telepon_korban, tgl_laka, tgl_masuk, kronologi, jenis_laka, status_kondisi }
   */
  async createCase(caseData) {
    const res = await fetchWithFallback('/api/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(caseData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menyimpan kasus baru ke server.');
    }
    return json.data || json;
  },

  /**
   * Submit checklist kunjungan ke backend
   * Endpoint: POST /api/visits/:visitId/submit
   * Form-data: case_id, cek_komunikasi_keluarga, cek_edukasi_santunan, cek_arahan_lp,
   *            catatan_kondisi, status_kondisi_terbaru, lat_petugas, lng_petugas, foto_bukti,
   *            (if referral: rujukan_hospital_id, alasan_rujukan, catatan_rujukan)
   */
  async submitVisit(visitId, formData) {
    const res = await fetchWithFallback(`/api/visits/${visitId}/submit`, {
      method: 'POST',
      body: formData,
      timeoutMs: 45000
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menyimpan kunjungan ke server.');
    }
    return json;
  },

  /**
   * Override petugas rujukan oleh Kabag
   * PATCH /api/cases/:caseId/referrals/:referralId/assignee
   * Body: { officer_id }
   */
  async updateReferralAssignee(caseId, referralId, officerId) {
    const res = await fetchWithFallback(`/api/cases/${caseId}/referrals/${referralId}/assignee`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ officer_id: Number(officerId) })
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui petugas rujukan.');
    }
    return json;
  },

  async updateCase(caseId, payload) {
    const res = await fetchWithFallback(`/api/cases/${caseId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui data korban ke server.');
    }
    return json.data || json;
  },

  /**
   * Mengaktifkan kembali pemantauan kasus pasca pulang (Rawat Lanjutan) ke MySQL
   * POST /api/cases/:id/reactivate
   */
  async reactivateCase(caseId, payload) {
    const res = await fetchWithFallback(`/api/cases/${caseId}/reactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal mengaktifkan kembali pemantauan kasus di server.');
    }
    return json.data || json;
  },

  /**
   * Memperbarui tanggal & jam Meninggal Dunia (MD) ke MySQL
   * PATCH /api/cases/:id/md-time
   */
  async updateCaseMdTime(caseId, payload) {
    const res = await fetchWithFallback(`/api/cases/${caseId}/md-time`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui waktu kematian korban di server.');
    }
    return json.data || json;
  },

  /**
   * Memperbarui status keterjaminan & data GL kasus di backend MySQL
   * PATCH /api/cases/:id/keterjaminan
   */
  async updateKeterjaminan(caseId, { status_keterjaminan, no_gl, tgl_gl }) {
    const res = await fetchWithFallback(`/api/cases/${caseId}/keterjaminan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status_keterjaminan,
        no_gl,
        tgl_gl: normalizeDateGlForApi(tgl_gl)
      })
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui status keterjaminan.');
    }
    return json;
  },

  /**
   * Lookup data korban berdasarkan NIK 16 digit (read-only cross-RS)
   * GET /api/cases/lookup-nik/:nik
   */
  async lookupCaseByNik(nik) {
    const cleanNik = String(nik || '').replace(/\D/g, '');
    if (cleanNik.length !== 16) {
      return { success: true, found: false, data: null };
    }
    const res = await fetchWithFallback(`/api/cases/lookup-nik/${cleanNik}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.message || 'Gagal memeriksa NIK pada server.');
    }
    return json;
  },

  /**
   * Mengambil master rumah sakit
   * GET /api/hospitals
   */
  async getHospitals(includeInactive = false) {
    const res = await fetchWithFallback(`/api/hospitals${includeInactive ? '?include_inactive=true' : ''}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil data rumah sakit.`);
    }
    const json = await safeJson(res);
    return json.data || [];
  },

  /**
   * Tambah master rumah sakit baru (Kabag)
   * POST /api/hospitals
   */
  async createHospital(hospitalData) {
    const res = await fetchWithFallback('/api/hospitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(hospitalData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menambah rumah sakit.');
    }
    return json.data || json;
  },

  /**
   * Ubah data rumah sakit (Kabag)
   * PUT /api/hospitals/:id
   */
  async updateHospital(id, hospitalData) {
    const res = await fetchWithFallback(`/api/hospitals/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(hospitalData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui rumah sakit.');
    }
    return json.data || json;
  },

  /**
   * Nonaktifkan master rumah sakit (Kabag)
   * DELETE /api/hospitals/:id
   */
  async deleteHospital(id) {
    const res = await fetchWithFallback(`/api/hospitals/${id}`, {
      method: 'DELETE'
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menonaktifkan rumah sakit.');
    }
    return json;
  },

  /**
   * Mengambil master petugas
   * GET /api/officers
   */
  async getOfficers(includeInactive = false) {
    const res = await fetchWithFallback(`/api/officers${includeInactive ? '?include_inactive=true' : ''}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil data petugas.`);
    }
    const json = await safeJson(res);
    return json.data || [];
  },

  /**
   * Mengambil detail satu petugas
   * GET /api/officers/:id
   */
  async getOfficerById(id) {
    const res = await fetchWithFallback(`/api/officers/${id}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil detail petugas.`);
    }
    const json = await safeJson(res);
    return json.data || null;
  },

  /**
   * Tambah petugas baru (Kabag)
   * POST /api/officers
   */
  async createOfficer(officerData) {
    const res = await fetchWithFallback('/api/officers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(officerData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menambah petugas.');
    }
    return json.data || json;
  },

  /**
   * Update data petugas (Kabag)
   * PUT /api/officers/:id
   */
  async updateOfficer(id, officerData) {
    const res = await fetchWithFallback(`/api/officers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(officerData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal memperbarui data petugas.');
    }
    return json.data || json;
  },

  /**
   * Nonaktifkan petugas (soft delete) (Kabag)
   * DELETE /api/officers/:id
   */
  async deleteOfficer(id) {
    const res = await fetchWithFallback(`/api/officers/${id}`, {
      method: 'DELETE'
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menonaktifkan petugas.');
    }
    return json;
  },

  /**
   * Mengambil plotting RS per petugas
   * GET /api/officers/:id/hospitals
   */
  async getOfficerHospitals(officerId) {
    const res = await fetchWithFallback(`/api/officers/${officerId}/hospitals`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil plotting RS petugas.`);
    }
    const json = await safeJson(res);
    return json.data || [];
  },

  /**
   * Plotting RS ke petugas (Kabag)
   * POST /api/officers/:id/hospitals
   */
  async plotHospitalToOfficer(officerId, hospitalId, isPrimary = false) {
    const res = await fetchWithFallback(`/api/officers/${officerId}/hospitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hospital_id: Number(hospitalId), is_primary: Boolean(isPrimary) })
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menambahkan plotting rumah sakit.');
    }
    return json;
  },

  /**
   * Hapus plotting RS dari petugas (Kabag)
   * DELETE /api/officers/:id/hospitals/:hospitalId
   */
  async removeHospitalFromOfficer(officerId, hospitalId) {
    const res = await fetchWithFallback(`/api/officers/${officerId}/hospitals/${hospitalId}`, {
      method: 'DELETE'
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menghapus plotting rumah sakit.');
    }
    return json;
  },

  /**
   * Mengambil data akun users (Kabag)
   * GET /api/users
   */
  async getUsers() {
    const res = await fetchWithFallback('/api/users');
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengambil data user.`);
    }
    const json = await safeJson(res);
    return json.data || [];
  },

  /**
   * Buat akun user baru (Kabag)
   * POST /api/users
   */
  async createUser(userData) {
    const res = await fetchWithFallback('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData)
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal membuat akun user.');
    }
    return json.data || json;
  },

  /**
   * Nonaktifkan akun user (Kabag)
   * DELETE /api/users/:id
   */
  async deleteUser(id) {
    const res = await fetchWithFallback(`/api/users/${id}`, {
      method: 'DELETE'
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || 'Gagal menonaktifkan akun user.');
    }
    return json;
  },

  /**
   * Mengubah kata sandi user via endpoint PUT /api/users/:userId
   */
  async updateUserPassword(userId, newPassword) {
    if (!userId) {
      throw new Error('ID pengguna server tidak valid.');
    }
    const cleanPassword = String(newPassword || '').trim();
    if (!cleanPassword || cleanPassword.length < 6) {
      throw new Error('Kata sandi baru minimal 6 karakter.');
    }

    const res = await fetchWithFallback(`/api/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: cleanPassword })
    });

    let json = {};
    try {
      json = await res.json();
    } catch (_) {}

    if (!res.ok || !json.success) {
      throw new Error(json.message || `Gagal mengubah kata sandi pada server (HTTP ${res.status}).`);
    }

    return json;
  },

  /**
   * Perbarui profil user aktif ke MySQL agar sinkron lintas perangkat
   * PATCH /api/auth/profile
   */
  async updateMyProfile(payload) {
    const res = await fetchWithFallback('/api/auth/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || `Gagal memperbarui profil (HTTP ${res.status}).`);
    }
    return json.data || json;
  },

  /**
   * Unggah foto profil user aktif ke backend (/uploads/avatars/...) & MySQL
   * POST /api/auth/avatar
   */
  async uploadMyAvatar(file) {
    const formData = new FormData();
    formData.append('avatar', file);
    const res = await fetchWithFallback('/api/auth/avatar', {
      method: 'POST',
      body: formData,
      timeoutMs: 45000
    });
    const json = await safeJson(res);
    if (!res.ok || !json.success) {
      throw new Error(json.message || `Gagal mengunggah foto profil (HTTP ${res.status}).`);
    }
    return json.data || json;
  }
};
