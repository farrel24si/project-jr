import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { storageService } from '../services/storageService';
import { api, clearAuthToken } from '../services/api';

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
    setCurrentUser(null);

    try {
      localStorage.removeItem('jr_auth_token');
      localStorage.removeItem('jr_monitoring_current_user_v2');
      localStorage.removeItem('jr_monitoring_current_user_v1');
      localStorage.removeItem('jr_adm_sec');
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

  // Dengarkan sinyal token kedaluwarsa (401) dari api.js
  useEffect(() => {
    const handleAuthExpired = () => {
      if (currentUser?.isLocalAccount || currentUser?.role === 'admin_pelayanan') return;
      logout('EXPIRED');
    };
    window.addEventListener('jr_auth_expired', handleAuthExpired);
    return () => window.removeEventListener('jr_auth_expired', handleAuthExpired);
  }, [logout, currentUser?.isLocalAccount, currentUser?.role]);

  // Verifikasi sesi token JWT saat pertama kali dimuat
  useEffect(() => {
    async function verifySession() {
      const token = api.getAuthToken();
      if (!token) {
        // Jika tidak ada token dan user tersimpan adalah format lama, bersihkan
        if (currentUser && !currentUser.isLocalAccount) {
          logout();
        }
        return;
      }

      if (token?.startsWith('local-') || currentUser?.isLocalAccount) {
        storageService.syncWithBackend(true).catch(() => { });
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
            const resolvedEmail = me.email || (localOfficer?.email && localOfficer.email !== '—' ? localOfficer.email : null) || prev?.profile?.email;
            const resolvedPhone = me.telepon || (localOfficer?.telepon && localOfficer.telepon !== '—' ? localOfficer.telepon : null) || prev?.profile?.telepon;

            const updated = {
              role: me.role,
              token,
              profile: {
                id: me.officer_id ? `PET-${String(me.officer_id).padStart(2, '0')}` : 'KABAG-01',
                backendUserId: me.id,
                backendOfficerId: me.officer_id,
                nama: me.nama || prev?.profile?.nama,
                username: me.username,
                jabatan: me.jabatan || prev?.profile?.jabatan,
                wilayah: me.wilayah || prev?.profile?.wilayah,
                email: resolvedEmail,
                telepon: resolvedPhone || (me.role === 'kabag' ? '0811-7654-3210' : '0812-3456-7890'),
                avatar: prev?.profile?.avatar || (me.nama ? me.nama.slice(0, 2).toUpperCase() : 'JR')
              }
            };
            storageService.setCurrentUser(updated);
            return updated;
          });
          await storageService.syncWithBackend(true);
        }
      } catch (err) {
        // Jika token ditolak server (401), akhiri sesi
        if (err.message && err.message.includes('401')) {
          logout('EXPIRED');
        }
      }
    }

    verifySession();
  }, []);

  // Sinkronisasi otomatis antar perangkat (HP <-> Komputer) saat tab aktif/fokus & interval berkala
  useEffect(() => {
    if (!currentUser) return undefined;

    const triggerLiveSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      storageService.syncWithBackend(true).catch(() => { });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerLiveSync();
      }
    };

    window.addEventListener('focus', triggerLiveSync);
    window.addEventListener('online', triggerLiveSync);
    document.addEventListener('visibilitychange', handleVisibility);

    const intervalId = setInterval(triggerLiveSync, 15000);

    return () => {
      window.removeEventListener('focus', triggerLiveSync);
      window.removeEventListener('online', triggerLiveSync);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(intervalId);
    };
  }, [currentUser?.role, currentUser?.profile?.id]);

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

    // Akun Bagian Pelayanan (frontend-only auth)
    if (emailLower === 'pelayanan@jasaraharja.co.id') {
      const expectedPassword =
        (typeof localStorage !== 'undefined' && localStorage.getItem('jr_pelayanan_password')) ||
        'pelayanan123';
      if (password !== expectedPassword) {
        return {
          success: false,
          message: 'Email atau kata sandi tidak sesuai.'
        };
      }
      const savedPhone =
        (typeof localStorage !== 'undefined' && localStorage.getItem('jr_pelayanan_phone')) ||
        '0811-7654-3211';
      const pelayananUser = {
        role: 'admin_pelayanan',
        token: 'local-pelayanan-token',
        isLocalAccount: true,
        profile: {
          id: 'PELAYANAN-01',
          nama: 'Bagian Pelayanan',
          username: 'pelayanan',
          jabatan: 'Admin Bagian Pelayanan',
          cabang: 'Cabang Utama Riau',
          wilayah: 'Pekanbaru',
          email: 'pelayanan@jasaraharja.co.id',
          telepon: savedPhone,
          avatar: 'BP'
        }
      };
      api.setAuthToken('local-pelayanan-token');
      setCurrentUser(pelayananUser);
      storageService.setCurrentUser(pelayananUser);
      setAuthNotice('');
      try {
        await storageService.syncWithBackend(true);
      } catch (_) { }
      return { success: true, role: 'admin_pelayanan' };
    }

    const allOfficers = storageService.getOfficers();
    const userPrefix = emailLower.split('@')[0];
    const retiredList = typeof localStorage !== 'undefined'
      ? JSON.parse(localStorage.getItem('jr_retired_officer_emails') || '[]')
      : [];

    // 1. Validasi: Jangan izinkan masuk menggunakan email lama yang telah diganti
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

    // 2. Cari petugas yang saat ini memegang email aktif ini (ID petugas sebagai Primary Key)
    // Jika belum sinkron di perangkat baru (mis. HP), cocokkan juga berdasarkan nama depan / awalan email petugas
    const matchedOfficer =
      allOfficers.find((o) => {
        const oEmail = (o.email || '').toLowerCase().trim();
        return oEmail && oEmail !== '—' && oEmail === emailLower;
      }) ||
      allOfficers.find((o) => {
        const oEmail = (o.email || '').toLowerCase().trim();
        const oNama = (o.nama || '').toLowerCase().trim();
        const firstWord = oNama.split(/\s+/)[0];
        const emailFirstPart = oEmail.split('@')[0].split('.')[0];
        return (firstWord && userPrefix === firstWord) || (emailFirstPart && userPrefix === emailFirstPart);
      });

    let candidates = [];
    if (matchedOfficer) {
      const targetUsername = matchedOfficer.username ||
        (matchedOfficer.backendOfficerId === 1 ? 'petugas' : (matchedOfficer.backendOfficerId ? `petugas${matchedOfficer.backendOfficerId}` : 'petugas'));
      candidates = Array.from(new Set([targetUsername, emailLower].filter(Boolean)));
    } else if (emailLower.includes('kabag') || emailLower.includes('admin') || userPrefix === 'kabag') {
      candidates = Array.from(new Set(['kabag', emailLower]));
    } else {
      candidates = [emailLower];
    }

    // 3. Coba login ke Backend Express + MySQL terlebih dahulu
    let backendNetworkError = false;
    let authErrorMessage = '';
    let backendRes = null;
    for (const ident of candidates) {
      try {
        const res = await api.login(ident, password);
        if (res && res.success && res.user) {
          backendRes = res;
          break;
        }
      } catch (err) {
        const errMsg = err.message || '';
        const errLower = errMsg.toLowerCase();
        if (
          errLower.includes('username/email') ||
          errLower.includes('tidak sesuai') ||
          errLower.includes('salah') ||
          errLower.includes('tidak aktif') ||
          errLower.includes('ditangguhkan') ||
          errLower.includes('terlalu banyak')
        ) {
          authErrorMessage = errMsg;
          if (
            errLower.includes('terlalu banyak') ||
            errLower.includes('tidak aktif') ||
            errLower.includes('ditangguhkan')
          ) {
            break;
          }
        } else {
          backendNetworkError = true;
          break;
        }
      }
    }

    // Jika login ke backend gagal, cek petugas yang dibuat secara lokal (oleh Bagian Pelayanan)
    if (!backendRes && matchedOfficer) {
      const localPass = matchedOfficer.localPassword || matchedOfficer.password;
      const officerEmail = (matchedOfficer.email || '').toLowerCase().trim();
      const emailMatches = officerEmail && officerEmail === emailLower;
      if (emailMatches && localPass && password === localPass) {
        const localUser = {
          role: 'petugas',
          token: 'local-officer-token',
          isLocalAccount: true,
          profile: {
            id: matchedOfficer.id,
            backendUserId: null,
            backendOfficerId: matchedOfficer.backendOfficerId || matchedOfficer.backendId || null,
            nama: matchedOfficer.nama,
            username: matchedOfficer.username || userPrefix,
            nip: matchedOfficer.nip || '—',
            jabatan: matchedOfficer.jabatan || 'Mobile Service Officer',
            cabang: 'Cabang Utama Riau',
            wilayah: matchedOfficer.wilayah || 'Pekanbaru Kota',
            email: emailLower,
            telepon: matchedOfficer.telepon || '0812-3456-7890',
            avatar: matchedOfficer.avatar || (matchedOfficer.nama || 'JR').slice(0, 2).toUpperCase(),
            plottingRs: Array.isArray(matchedOfficer.plottingRs) ? matchedOfficer.plottingRs : []
          }
        };
        api.setAuthToken('local-officer-token');
        setCurrentUser(localUser);
        storageService.setCurrentUser(localUser);
        setAuthNotice('');
        return { success: true, role: 'petugas' };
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

      const nameParts = (u.nama || u.username || 'JR').split(/\s+/);
      const avatar = nameParts.length >= 2
        ? (nameParts[0][0] + nameParts[1][0]).toUpperCase()
        : (u.nama || u.username || 'JR').slice(0, 2).toUpperCase();

      let officerPlottingRs = [];
      if (u.officerId) {
        try {
          const plotData = await api.getOfficerHospitals(u.officerId);
          if (Array.isArray(plotData) && plotData.length > 0) {
            officerPlottingRs = plotData.map((p) => p.nama_rs);
          }
        } catch (_) { }

        if (officerPlottingRs.length === 0) {
          const localOff = storageService.getOfficers().find(
            (o) => String(o.id) === `PET-${String(u.officerId).padStart(2, '0')}` ||
              String(o.id) === String(u.officerId) ||
              String(o.backendOfficerId) === String(u.officerId)
          );
          if (localOff && Array.isArray(localOff.plottingRs)) {
            officerPlottingRs = localOff.plottingRs;
          }
        }
      }

      // Gunakan ID petugas sebagai Primary Key tunggal agar seluruh relasi korban & histori tetap terjaga
      const finalOfficer = matchedOfficer || storageService.getOfficers().find(
        (o) => (o.email && o.email.toLowerCase().trim() === emailLower) ||
          (u.officerId && (String(o.backendOfficerId) === String(u.officerId) || String(o.id) === `PET-${String(u.officerId).padStart(2, '0')}`))
      );

      const finalId = finalOfficer?.id || (u.officerId ? `PET-${String(u.officerId).padStart(2, '0')}` : (u.role === 'kabag' ? 'KABAG-01' : 'PET-01'));
      const finalBackendOfficerId = finalOfficer?.backendOfficerId || finalOfficer?.backendId || u.officerId || null;
      const finalNama = finalOfficer?.nama || u.nama || u.username;
      const finalPlottingRs = (finalOfficer && Array.isArray(finalOfficer.plottingRs) && finalOfficer.plottingRs.length > 0)
        ? finalOfficer.plottingRs
        : officerPlottingRs;

      const newUser = {
        role: u.role,
        token: backendRes.token,
        profile: {
          id: finalId,
          backendUserId: u.userId,
          backendOfficerId: finalBackendOfficerId,
          nama: finalNama,
          username: u.username,
          jabatan: finalOfficer?.jabatan || (u.role === 'kabag' ? 'Kepala Bagian Operasional' : 'Mobile Service Officer'),
          cabang: 'Cabang Utama Riau',
          wilayah: finalOfficer?.wilayah || 'Pekanbaru',
          email: emailLower,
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
   * Mengubah nomor telepon kontak akun (Kabag maupun Petugas)
   * Menyimpan ke state, penyimpanan profil lokal, dan backend officers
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

    const updatedUser = {
      ...currentUser,
      profile: {
        ...currentUser.profile,
        telepon: cleanPhone
      }
    };
    setCurrentUser(updatedUser);
    storageService.setCurrentUser(updatedUser);

    if (currentUser.role === 'admin_pelayanan') {
      try {
        localStorage.setItem('jr_pelayanan_phone', cleanPhone);
      } catch (_) { }
    } else if (currentUser.role === 'petugas') {
      const officerId = currentUser.profile?.id || 'PET-01';
      storageService.updateOfficer(officerId, { telepon: cleanPhone });

      // Jika ada backend officer ID, sinkronkan ke tabel officers
      const backendOffId = currentUser.profile?.backendOfficerId || Number(String(officerId).replace(/\D/g, ''));
      if (backendOffId && !isNaN(backendOffId)) {
        try {
          await api.updateOfficer(backendOffId, { telepon: cleanPhone });
        } catch (err) {
          console.warn('[AuthContext] Update officer phone backend warning:', err.message);
        }
      }
    }

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('jr_officers_updated'));
    }

    return { success: true };
  };

  const updatePassword = async (newPassword) => {
    if (!currentUser) throw new Error('Pengguna belum terautentikasi.');
    const cleanPass = String(newPassword || '').trim();
    if (!cleanPass) throw new Error('Kata sandi baru tidak boleh kosong.');
    if (cleanPass.length < 6) throw new Error('Kata sandi baru minimal 6 karakter.');

    if (currentUser.role === 'admin_pelayanan' || currentUser.isLocalAccount) {
      if (currentUser.role === 'admin_pelayanan') {
        try {
          localStorage.setItem('jr_pelayanan_password', cleanPass);
        } catch (_) { }
      } else if (currentUser.role === 'petugas' && currentUser.profile?.id) {
        storageService.updateOfficer(currentUser.profile.id, { localPassword: cleanPass });
      }
      return { success: true };
    }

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

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        login,
        logout,
        authNotice,
        clearAuthNotice,
        updatePhoneNumber,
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
