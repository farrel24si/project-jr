import { useState, useEffect } from 'react';
import { loadAuthenticatedPhoto, getCachedPhoto, normalizePhotoKey } from '../services/photoService';

export function getOfficerAvatar(officer) {
  if (!officer) return '';
  return officer.fotoProfil || officer.avatarUrl || officer.avatar_url || '';
}

export function getOfficerInitials(name) {
  if (!name || typeof name !== 'string') return 'PT';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Menampilkan foto profil petugas dari server (/uploads/avatars/...) dengan fallback inisial 2 huruf.
 */
export default function OfficerAvatar({
  officer,
  sizeClass = 'w-10 h-10',
  roundedClass = 'rounded-full',
  textClass = 'text-xs',
  className = '',
}) {
  const [imgError, setImgError] = useState(false);
  const rawAvatarSrc = getOfficerAvatar(officer);
  const isProtectedUpload = Boolean(rawAvatarSrc && (rawAvatarSrc.includes('/uploads/') || rawAvatarSrc.startsWith('uploads/')));

  const [resolvedSrc, setResolvedSrc] = useState(() => {
    if (!rawAvatarSrc) return '';
    if (!isProtectedUpload) return rawAvatarSrc;
    const cached = getCachedPhoto(rawAvatarSrc) || getCachedPhoto(normalizePhotoKey(rawAvatarSrc));
    return cached && typeof cached === 'string' && cached.startsWith('blob:') ? cached : '';
  });

  useEffect(() => {
    let active = true;
    setImgError(false);

    if (!rawAvatarSrc) {
      setResolvedSrc('');
      return () => { active = false; };
    }

    if (!isProtectedUpload) {
      setResolvedSrc(rawAvatarSrc);
      return () => { active = false; };
    }

    const cached = getCachedPhoto(rawAvatarSrc) || getCachedPhoto(normalizePhotoKey(rawAvatarSrc));
    if (cached && typeof cached === 'string' && cached.startsWith('blob:')) {
      setResolvedSrc(cached);
      return () => { active = false; };
    }

    loadAuthenticatedPhoto(rawAvatarSrc)
      .then((url) => {
        if (!active) return;
        setResolvedSrc(url || '');
      })
      .catch(() => {
        if (!active) return;
        setResolvedSrc('');
      });

    return () => {
      active = false;
    };
  }, [rawAvatarSrc, isProtectedUpload]);

  const avatarSrc = !imgError ? resolvedSrc : '';
  const initials = getOfficerInitials(officer?.nama);

  if (avatarSrc) {
    return (
      <img
        src={avatarSrc}
        alt={`Foto ${officer?.nama || 'Petugas'}`}
        onError={() => setImgError(true)}
        className={`${sizeClass} ${roundedClass} object-cover border border-slate-200 shadow-2xs shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} ${roundedClass} bg-gradient-to-br from-[#0A3981] to-[#145DA0] text-white font-bold ${textClass} flex items-center justify-center shrink-0 shadow-2xs border border-blue-200/40 ${className}`}
      aria-label={`Inisial ${officer?.nama || 'Petugas'}`}
    >
      {initials}
    </div>
  );
}
