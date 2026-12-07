import { useState, useEffect } from 'react';

export function getOfficerAvatar(officer) {
  if (!officer) return '';
  try {
    return (
      officer.fotoProfil ||
      officer.avatarUrl ||
      (officer.id ? localStorage.getItem(`jr_officer_avatar_${officer.id}`) : '') ||
      (officer.email ? localStorage.getItem(`jr_officer_avatar_${officer.email}`) : '') ||
      ''
    );
  } catch {
    return '';
  }
}

export function getOfficerInitials(name) {
  if (!name || typeof name !== 'string') return 'PT';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Menampilkan foto profil petugas dari localStorage/profil dengan fallback inisial 2 huruf.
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

  useEffect(() => {
    setImgError(false);
  }, [rawAvatarSrc]);

  const avatarSrc = !imgError ? rawAvatarSrc : '';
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
