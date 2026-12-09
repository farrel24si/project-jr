import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { storageService } from '../services/storageService';
import { api, clearAuthToken } from '../services/api';
import { clearPhotoCache } from '../services/photoService';
import { fileToSafeDataUrl } from '../services/photoUtils';
import { dataUrlToFile } from '../services/backendMapper';

const AuthContext = createContext(null);

// Ekstrak numeric userId secara aman dari payload token JWT
function getUserIdFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const parts = token.split('.');
    if (parts.length >= 2) {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      const parsed = JSON.parse(jsonPayload);
      return parsed.userId || parsed.id || null;
    }
  } catch (_) { }
  return null;
}

// Waktu tidak aktif maksimal sebelum otomatis logout: 15 menit
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => {
    const stored = storageService.getCurrentUser();
    // Pastikan tidak ada password yang terbawa di memori state
    if (stored?.profile?.password) {
      delete stored.profile.password;
    }
    return stored;
  });

  const [authNotice, setAuthNotice] = useState('');
  const inactivityTimerRef = useRef(null);
  const lastProfileRefreshRef = useRef(0);

  /**
   * Fungsi Logout Aman:
   * Memanggil API backend untuk mencabut token, membersihkan storage, dan mereset state.
   */
  const logout = useCallback(async (reason = '') => {
    try {
      await api.logout();
    } catch (_) { }

    clearAuthToken();
    storageService.setCurrentUser(null);
    if (typeof storageService.clearAll === 'function') {
      storageService.clearAll();
    }
    await clearPhotoCache().catch(() => {});
    setCurrentUser(null);

    try {
      [
        'jr_auth_token',
        'jr_monitoring_current_user_v2',
        'jr_monitoring_current_user_v1',
        'jr_adm_sec',
        'jr_pelayanan_password',
        'jr_pelayanan_phone',
        'jr_read_notification_ids',
        'jr_retired_officer_emails'
      ].forEach((k) => localStorage.removeItem(k));
    } catch (_) { }

    if (reason === 'TIMEOUT') {
      setAuthNotice('Sesi Anda telah berakhir karena tidak ada aktivitas selama 15 menit. Silakan masuk kembali.');
    } else if (reason === 'EXPIRED') {
      setAuthNotice('Sesi Anda telah kedaluwarsa. Silakan masuk kembali untuk melanjutkan.');
    } else {
      setAuthNotice('');
    }
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice('');
  }, []);

  /**
   * Reset timer inaktivitas setiap kali terdeteksi interaksi pengguna
   */
  const resetInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    if (currentUser) {
      inactivityTimerRef.current = setTimeout(() => {
        logout('TIMEOUT');
      }, INACTIVITY_TIMEOUT_MS);
    }
  }, [currentUser, logout]);

  // Dengarkan aktivitas interaksi pengguna di browser
  useEffect(() => {
    if (!currentUser) return;

    resetInactivityTimer();
    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    const handleActivity = () => resetInactivityTimer();

    activityEvents.forEach((evt) => window.addEventListener(evt, handleActivity, { passive: true }));

    return () => {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      activityEvents.forEach((evt) => window.removeEventListener(evt, handleActivity));
    };
  }, [currentUser, resetInactivityTimer]);

  // Dengarkan sinyal token kedaluwarsa (401) dari api.js / photoService.js
  useEffect(() => {
    const handleAuthExpired = () => {
      logout('EXPIRED');
    };
    window.addEventListener('jr_auth_expired', handleAuthExpired);
    return () => window.removeEventListener('jr_auth_expired', handleAuthExpired);
  }, [logout]);

  // Verifikasi sesi token JWT saat pertama kali dimuat
  useEffect(() => {
    async function verifySession() {
      const token = api.getAuthToken();
      if (!token || token.startsWith('local-')) {
        if (currentUser || token) {
          await logout();
        }
        return;
      }

      try {
        const me = await api.getMe();
        if (me && me.role) {
          // Token valid, sinkronkan profil user terbaru dari server
          setCurrentUser((prev) => {
            const localOfficer = me.officer_id
              ? storageService.getOfficers().find((o) => String(o.backendOfficerId || o.id) === String(me.officer_id))
              : null;
            const resolvedEmail = me.email || (localOfficer?.email && localOfficer.email !== '—' ? localOfficer.email : null) || prev?.profile?.email || `${me.username}@jasaraharja.co.id`;
            const resolvedPhone = me.telepon || (localOfficer?.telepon && localOfficer.telepon !== '—' ? localOfficer.telepon : null) || prev?.profile?.telepon || '';
            const defaultJabatan =
              me.role === 'kabag'
                ? 'Kepala Bagian Operasional'
                : (me.role === 'admin_pelayanan' ? 'Admin Bagian Pelayanan' : 'Mobile Service Officer');
            const defaultProfileId =
              me.officer_id
                ? `PET-${String(me.officer_id).padStart(2, '0')}`
                : (me.role === 'admin_pelayanan' ? 'PELAYANAN-01' : 'KABAG-01');
            const displayName = me.nama || prev?.profile?.nama || (me.role === 'admin_pelayanan' ? 'Bagian Pelayanan' : me.username);
            const serverAvatarUrl = me.avatar_url || localOfficer?.avatarUrl || prev?.profile?.avatarUrl || '';

            const updated = {
              role: me.role,
              token,
              profile: {
                id: defaultProfileId,
                backendUserId: me.id,
                backendOfficerId: me.officer_id,
                nama: displayName,
                username: me.username,
                nip: me.nip || (localOfficer?.nip && localOfficer.nip !== '—' ? localOfficer.nip : null) || prev?.profile?.nip || '—',
                jabatan: me.jabatan || prev?.profile?.jabatan || defaultJabatan,
                cabang: me.cabang || prev?.profile?.cabang || 'Cabang Utama Riau',
                wilayah: me.wilayah || prev?.profile?.wilayah || 'Pekanbaru',
                email: resolvedEmail,
                telepon: resolvedPhone,
                avatarUrl: serverAvatarUrl,
                fotoProfil: serverAvatarUrl,
                avatar: prev?.profile?.avatar || (displayName ? displayName.slice(0, 2).toUpperCase() : 'JR'),
                plottingRs: Array.isArray(localOfficer?.plottingRs) && localOfficer.plottingRs.length > 0
                  ? localOfficer.plottingRs
                  : (prev?.profile?.plottingRs || [])
              }
            };
            storageService.setCurrentUser(updated);
            return updated;
          });
          lastProfileRefreshRef.current = Date.now();
          await storageService.syncWithBackend(true);
        }
      } catch (err) {
        // Jika token ditolak server (401) atau akun dinonaktifkan (404), akhiri sesi
        if (err.message && (err.message.includes('401') || err.message.includes('404'))) {
          logout('EXPIRED');
        }
      }
    }

    verifySession();
  }, []);

  // Sinkronisasi otomatis antar perangkat (HP <-> Komputer) saat tab aktif/fokus & interval berkala
  useEffect(() => {
    if (!currentUser) return undefined;

    const refreshMyProfileIfNeeded = async () => {
      if (!api.getAuthToken()) return;
      if (Date.now() - lastProfileRefreshRef.current < 30000) return;
      lastProfileRefreshRef.current = Date.now();
      try {
        const me = await api.getMe();
        if (!me || !me.role) return;
        setCurrentUser((prev) => {
          if (!prev) return prev;
          const nextNama = me.nama || prev.profile?.nama;
          const nextJabatan = me.jabatan || prev.profile?.jabatan;
          const nextCabang = me.cabang || prev.profile?.cabang;
          const nextWilayah = me.wilayah || prev.profile?.wilayah;
          const nextEmail = me.email || prev.profile?.email;
          const nextTelepon = me.telepon ?? prev.profile?.telepon ?? '';
          const nextNip = me.nip || prev.profile?.nip || '—';
          const nextAvatarUrl = me.avatar_url !== undefined && me.avatar_url !== null
            ? me.avatar_url
            : (prev.profile?.avatarUrl || '');
          const unchanged =
            prev.role === me.role &&
            prev.profile?.nama === nextNama &&
            prev.profile?.jabatan === nextJabatan &&
            prev.profile?.cabang === nextCabang &&
            prev.profile?.wilayah === nextWilayah &&
            prev.profile?.email === nextEmail &&
            prev.profile?.telepon === nextTelepon &&
            prev.profile?.nip === nextNip &&
            prev.profile?.avatarUrl === nextAvatarUrl &&
            prev.profile?.backendOfficerId === me.officer_id;
          if (unchanged) return prev;

          const updated = {
            ...prev,
            role: me.role,
            profile: {
              ...prev.profile,
              backendUserId: me.id,
              backendOfficerId: me.officer_id,
              nama: nextNama,
              nip: nextNip,
              jabatan: nextJabatan,
              cabang: nextCabang,
              wilayah: nextWilayah,
              email: nextEmail,
              telepon: nextTelepon,
              avatarUrl: nextAvatarUrl,
              fotoProfil: nextAvatarUrl
            }
          };
          storageService.setCurrentUser(updated);
          return updated;
        });
      } catch (err) {
        if (err?.message && (err.message.includes('401') || err.message.includes('404'))) {
          logout('EXPIRED');
        }
      }
    };

    const triggerLiveSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      storageService.syncWithBackend(true).catch(() => { });
      refreshMyProfileIfNeeded();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerLiveSync();
      }
    };

    window.addEventListener('focus', triggerLiveSync);
    window.addEventListener('online', triggerLiveSync);
    document.addEventListener('visibilitychange', handleVisibility);

    const intervalId = setInterval(triggerLiveSync, 25000);

    return () => {
      window.removeEventListener('focus', triggerLiveSync);
      window.removeEventListener('online', triggerLiveSync);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(intervalId);
    };
  }, [currentUser?.role, currentUser?.profile?.id, logout]);

  // Dengarkan pembaruan data master petugas & plotting RS secara real-time
  useEffect(() => {
    const handleOfficersUpdated = () => {
      if (currentUser?.role === 'petugas') {
        const officers = storageService.getOfficers();
        const myOfficer = officers.find(
          (o) => o.id === currentUser.profile?.id ||
            o.backendOfficerId === currentUser.profile?.backendOfficerId ||
            (o.nama && currentUser.profile?.nama && o.nama.trim().toLowerCase() === currentUser.profile.nama.trim().toLowerCase())
        );
        if (myOfficer) {
          setCurrentUser((prev) => {
            if (!prev) return prev;
            const updated = {
              ...prev,
              profile: {
                ...prev.profile,
                nama: myOfficer.nama || prev.profile?.nama,
                nip: (myOfficer.nip && myOfficer.nip !== '—') ? myOfficer.nip : prev.profile?.nip,
                jabatan: myOfficer.jabatan || prev.profile?.jabatan,
                wilayah: myOfficer.wilayah || prev.profile?.wilayah,
                email: (myOfficer.email && myOfficer.email !== '—') ? myOfficer.email : prev.profile?.email,
                telepon: (myOfficer.telepon && myOfficer.telepon !== '—') ? myOfficer.telepon : prev.profile?.telepon,
                avatarUrl: myOfficer.avatarUrl || prev.profile?.avatarUrl || '',
                fotoProfil: myOfficer.fotoProfil || myOfficer.avatarUrl || prev.profile?.fotoProfil || '',
                plottingRs: Array.isArray(myOfficer.plottingRs) ? myOfficer.plottingRs : prev.profile?.plottingRs
              }
            };
            storageService.setCurrentUser(updated);
            return updated;
          });
        }
      }
    };
    window.addEventListener('jr_officers_updated', handleOfficersUpdated);
    return () => window.removeEventListener('jr_officers_updated', handleOfficersUpdated);
  }, [currentUser?.role, currentUser?.profile?.id, currentUser?.profile?.backendOfficerId, currentUser?.profile?.nama]);

  /**
   * Autentikasi Pengguna:
   * Memvalidasi identitas ke backend API. Jika server offline, memvalidasi dengan kredensial aman dinamis.
   * Wajib menggunakan domain email resmi @jasaraharja.co.id dan tidak menggunakan password dummy hardcode.
   */
  const login = async (identifierInput, passwordInput) => {
    const inputStr = String(identifierInput || '').trim();
    const password = String(passwordInput || '').trim();

    if (!inputStr || !password) {
      return {
        success: false,
        message: 'Email perusahaan dan kata sandi wajib diisi.'
      };
    }

    const emailLower = inputStr.toLowerCase();
    const companyDomainRegex = /^[a-zA-Z0-9._%+-]+@jasaraharja\.co\.id$/;
    if (!companyDomainRegex.test(emailLower)) {
      return {
        success: false,
        message: 'Email harus menggunakan domain resmi perusahaan.'
      };
    }

    const allOfficers = storageService.getOfficers();
    const userPrefix = emailLower.split('@')[0];
    let retiredList = [];
    if (typeof localStorage !== 'undefined') {
      try {
        const parsedRetired = JSON.parse(localStorage.getItem('jr_retired_officer_emails') || '[]');
        if (Array.isArray(parsedRetired)) retiredList = parsedRetired;
      } catch (_) {
        retiredList = [];
      }
    }

    // Validasi: Jangan izinkan masuk menggunakan email lama yang telah diganti
    const isOldReplacedEmail =
      retiredList.map((e) => e.toLowerCase().trim()).includes(emailLower) ||
      allOfficers.some((o) => Array.isArray(o.previousEmails) && o.previousEmails.map((e) => e.toLowerCase().trim()).includes(emailLower)) ||
      allOfficers.some((o) => {
        const uName = (o.username || '').toLowerCase().trim();
        const curEmail = (o.email || '').toLowerCase().trim();
        return uName && userPrefix === uName && curEmail && curEmail !== '—' && curEmail !== emailLower;
      });

    if (isOldReplacedEmail) {
      return {
        success: false,
        message: 'Email kedinasan ini sudah tidak aktif karena telah diperbarui. Silakan masuk menggunakan email kedinasan terbaru Anda.'
      };
    }

    // Autentikasi langsung ke Backend Express + MySQL (backend mencocokkan username, prefix @jasaraharja.co.id, atau email)
    let backendNetworkError = false;
    let serverErrorMessage = '';
    let authErrorMessage = '';
    let backendRes = null;
    try {
      const res = await api.login(emailLower, password);
      if (res && res.success && res.user) {
        backendRes = res;
      }
    } catch (err) {
      const errMsg = err.message || '';
      const errLower = errMsg.toLowerCase();
      if (!err.status || err.status === 502 || err.status === 503 || err.status === 504) {
        backendNetworkError = true;
      } else if (err.status >= 500) {
        serverErrorMessage = errMsg || 'Terjadi gangguan pada server saat memproses login.';
      } else if (
        errLower.includes('username') ||
        errLower.includes('tidak sesuai') ||
        errLower.includes('salah') ||
        errLower.includes('tidak aktif') ||
        errLower.includes('ditangguhkan') ||
        errLower.includes('terlalu banyak')
      ) {
        authErrorMessage = errMsg;
      } else {
        authErrorMessage = errMsg || 'Email atau kata sandi tidak sesuai.';
      }
    }

    if (!backendRes && !backendNetworkError && authErrorMessage) {
      return {
        success: false,
        message: authErrorMessage.toLowerCase().includes('terlalu banyak')
          ? authErrorMessage
          : 'Email atau kata sandi tidak sesuai.'
      };
    }

    if (backendRes && backendRes.success && backendRes.user) {
      const u = backendRes.user;

      const displayName = u.nama || (u.role === 'admin_pelayanan' ? 'Bagian Pelayanan' : u.username);
      const nameParts = String(displayName || 'JR').split(/\s+/);
      const avatar = nameParts.length >= 2
        ? (nameParts[0][0] + nameParts[1][0]).toUpperCase()
        : String(displayName || 'JR').slice(0, 2).toUpperCase();

      let officerPlottingRs = [];
      if (u.officerId) {
        try {
          const plotData = await api.getOfficerHospitals(u.officerId);
          if (Array.isArray(plotData) && plotData.length > 0) {
            officerPlottingRs = plotData.map((p) => p.nama_rs);
          }
        } catch (_) { }
      }

      const finalOfficer = storageService.getOfficers().find(
        (o) => (u.officerId && (String(o.backendOfficerId) === String(u.officerId) || String(o.id) === `PET-${String(u.officerId).padStart(2, '0')}`)) ||
          (o.email && o.email.toLowerCase().trim() === emailLower)
      );

      const defaultId =
        u.officerId
          ? `PET-${String(u.officerId).padStart(2, '0')}`
          : (u.role === 'admin_pelayanan' ? 'PELAYANAN-01' : (u.role === 'kabag' ? 'KABAG-01' : 'PET-01'));
      const defaultJabatan =
        u.role === 'admin_pelayanan'
          ? 'Admin Bagian Pelayanan'
          : (u.role === 'kabag' ? 'Kepala Bagian Operasional' : 'Mobile Service Officer');

      const finalId = finalOfficer?.id || defaultId;
      const finalBackendOfficerId = finalOfficer?.backendOfficerId || finalOfficer?.backendId || u.officerId || null;
      const finalNama = displayName || finalOfficer?.nama;
      const finalPlottingRs = officerPlottingRs.length > 0
        ? officerPlottingRs
        : (Array.isArray(finalOfficer?.plottingRs) ? finalOfficer.plottingRs : []);
      const serverAvatarUrl = u.avatar_url || finalOfficer?.avatarUrl || '';

      const newUser = {
        role: u.role,
        token: backendRes.token,
        profile: {
          id: finalId,
          backendUserId: u.userId,
          backendOfficerId: finalBackendOfficerId,
          nama: finalNama,
          username: u.username,
          nip: u.nip || finalOfficer?.nip || '—',
          jabatan: u.jabatan || finalOfficer?.jabatan || defaultJabatan,
          cabang: u.cabang || 'Cabang Utama Riau',
          wilayah: u.wilayah || finalOfficer?.wilayah || 'Pekanbaru',
          email: u.email || emailLower,
          telepon: u.telepon || finalOfficer?.telepon || '',
          avatarUrl: serverAvatarUrl,
          fotoProfil: serverAvatarUrl,
          avatar: finalOfficer?.avatar || avatar,
          plottingRs: finalPlottingRs
        }
      };

      setCurrentUser(newUser);
      storageService.setCurrentUser(newUser);
      setAuthNotice('');

      try {
        await storageService.syncWithBackend(true);
      } catch (_) { }

      return { success: true, role: u.role };
    }

    // Jika backend mengalami internal server error (HTTP 500)
    if (serverErrorMessage) {
      return {
        success: false,
        message: serverErrorMessage
      };
    }

    // Jika server backend offline / tidak dapat dijangkau
    if (backendNetworkError) {
      return {
        success: false,
        message: 'Server backend sedang tidak dapat dihubungi. Pastikan server aktif dan periksa koneksi Anda.'
      };
    }

    return {
      success: false,
      message: 'Email atau kata sandi tidak sesuai.'
    };
  };

  /**
   * Mengubah nomor telepon kontak akun (Kabag, Pelayanan, maupun Petugas)
   * Tersimpan permanen ke MySQL via PATCH /api/auth/profile agar sinkron lintas perangkat.
   */
  const updatePhoneNumber = async (newPhone) => {
    if (!currentUser) throw new Error('Pengguna belum terautentikasi.');
    const cleanPhone = String(newPhone || '').trim();
    if (!cleanPhone) throw new Error('Nomor HP tidak boleh kosong.');

    // Validasi format nomor HP Indonesia
    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      throw new Error('Nomor HP minimal 10 digit dan maksimal 15 digit.');
    }
    if (!cleanPhone.startsWith('08') && !cleanPhone.startsWith('628') && !cleanPhone.startsWith('+628')) {
      throw new Error('Nomor HP harus diawali dengan 08 atau 628.');
    }

    const updatedServerProfile = await api.updateMyProfile({ telepon: cleanPhone });
    const resolvedPhone = updatedServerProfile?.telepon || cleanPhone;

    const updatedUser = {
      ...currentUser,
      profile: {
        ...currentUser.profile,
        telepon: resolvedPhone
      }
    };
    setCurrentUser(updatedUser);
    storageService.setCurrentUser(updatedUser);

    if (currentUser.role === 'petugas' && currentUser.profile?.id) {
      storageService.updateOfficer(currentUser.profile.id, { telepon: resolvedPhone });
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new Event('jr_officers_updated'));
      }
    }

    return { success: true };
  };

  const updatePassword = async (newPassword) => {
    if (!currentUser) throw new Error('Pengguna belum terautentikasi.');
    const cleanPass = String(newPassword || '').trim();
    if (!cleanPass) throw new Error('Kata sandi baru tidak boleh kosong.');
    if (cleanPass.length < 6) throw new Error('Kata sandi baru minimal 6 karakter.');

    // Cari ID numeric akun user yang sedang aktif
    let targetUserId = currentUser.profile?.backendUserId;
    if (!targetUserId) {
      targetUserId = getUserIdFromToken(api.getAuthToken());
    }
    if (!targetUserId) {
      try {
        const me = await api.getMe();
        if (me?.id) targetUserId = me.id;
      } catch (_) { }
    }

    if (!targetUserId) {
      throw new Error('Identitas pengguna server tidak ditemukan. Silakan muat ulang halaman.');
    }

    // Panggil API backend untuk memproses hashing bcrypt dan update ke tabel users
    const res = await api.updateUserPassword(targetUserId, cleanPass);
    if (!res || !res.success) {
      throw new Error(res?.message || 'Gagal mengubah kata sandi pada server.');
    }

    return { success: true };
  };

  const updateKabagProfile = async (updates) => {
    if (!currentUser || !['kabag', 'admin_pelayanan', 'super_admin'].includes(currentUser.role)) {
      throw new Error('Hanya akun manajemen yang dapat mengubah profil ini.');
    }

    const cleanUpdates = {
      nama: String(updates?.nama ?? currentUser.profile?.nama ?? '').trim(),
      jabatan: String(updates?.jabatan ?? currentUser.profile?.jabatan ?? '').trim(),
      cabang: String(updates?.cabang ?? currentUser.profile?.cabang ?? '').trim(),
      wilayah: String(updates?.wilayah ?? currentUser.profile?.wilayah ?? '').trim(),
      email: String(updates?.email ?? currentUser.profile?.email ?? '').trim()
    };

    if (!cleanUpdates.nama) throw new Error('Nama tidak boleh kosong.');
    if (!cleanUpdates.jabatan) throw new Error('Jabatan tidak boleh kosong.');
    if (!cleanUpdates.cabang) throw new Error('Unit Kerja Cabang tidak boleh kosong.');
    if (!cleanUpdates.wilayah) throw new Error('Wilayah Kerja tidak boleh kosong.');
    if (!cleanUpdates.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanUpdates.email)) {
      throw new Error('Format email tidak valid.');
    }

    if (updates?.telepon !== undefined) {
      const cleanPhone = String(updates.telepon || '').trim();
      if (!cleanPhone) throw new Error('Nomor HP tidak boleh kosong.');
      const phoneDigits = cleanPhone.replace(/\D/g, '');
      if (phoneDigits.length < 10 || phoneDigits.length > 15) {
        throw new Error('Nomor HP minimal 10 digit dan maksimal 15 digit.');
      }
      if (!cleanPhone.startsWith('08') && !cleanPhone.startsWith('628') && !cleanPhone.startsWith('+628')) {
        throw new Error('Nomor HP harus diawali dengan 08 atau 628.');
      }
      cleanUpdates.telepon = cleanPhone;
    }

    const updatedServerProfile = await api.updateMyProfile(cleanUpdates);

    const updatedUser = {
      ...currentUser,
      profile: {
        ...currentUser.profile,
        nama: updatedServerProfile?.nama || cleanUpdates.nama,
        jabatan: updatedServerProfile?.jabatan || cleanUpdates.jabatan,
        cabang: updatedServerProfile?.cabang || cleanUpdates.cabang,
        wilayah: updatedServerProfile?.wilayah || cleanUpdates.wilayah,
        email: updatedServerProfile?.email || cleanUpdates.email,
        telepon: updatedServerProfile?.telepon ?? cleanUpdates.telepon ?? currentUser.profile?.telepon
      }
    };
    setCurrentUser(updatedUser);
    storageService.setCurrentUser(updatedUser);

    return { success: true };
  };

  const updateProfilePhoto = async (file) => {
    if (!currentUser) throw new Error('Pengguna belum terautentikasi.');
    if (!file) throw new Error('File foto profil tidak ditemukan.');
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('Ukuran foto maksimal 5 MB.');
    }

    const dataUrl = await fileToSafeDataUrl(file, 400, 400, 0.82);
    if (!dataUrl || dataUrl === 'data:,' || !dataUrl.startsWith('data:image/')) {
      throw new Error('Format foto tidak didukung atau file rusak. Gunakan foto JPG, PNG, atau WebP.');
    }

    const uploadFile = dataUrlToFile(dataUrl, 'avatar.webp');
    if (!uploadFile) {
      throw new Error('Gagal memproses file foto profil untuk diunggah.');
    }

    const res = await api.uploadMyAvatar(uploadFile);
    const serverAvatarUrl = res?.avatar_url;
    if (!serverAvatarUrl) {
      throw new Error('Server tidak mengembalikan URL foto profil.');
    }

    const updatedUser = {
      ...currentUser,
      profile: {
        ...currentUser.profile,
        avatarUrl: serverAvatarUrl,
        fotoProfil: serverAvatarUrl
      }
    };
    setCurrentUser(updatedUser);
    storageService.setCurrentUser(updatedUser);

    if (currentUser.role === 'petugas') {
      storageService.syncWithBackend(true).catch(() => {});
    }

    return { success: true, avatarUrl: serverAvatarUrl };
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        login,
        logout,
        authNotice,
        clearAuthNotice,
        updatePhoneNumber,
        updateKabagProfile,
        updateProfilePhoto,
        updatePassword,
        isAuthenticated: !!currentUser,
        isPetugas: currentUser?.role === 'petugas',
        isKabag: currentUser?.role === 'kabag',
        isPelayanan: currentUser?.role === 'admin_pelayanan'
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
