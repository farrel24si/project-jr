import React, { useState, useEffect } from 'react';
import { Camera } from 'lucide-react';
import { loadAuthenticatedPhoto, getCachedPhoto, normalizePhotoKey } from '../../services/photoService';

/**
 * Komponen gambar yang otomatis menyertakan header Authorization: Bearer <token>
 * saat memuat foto bukti kunjungan dari endpoint /uploads/:filename backend.
 */
export default function AuthenticatedImage({
  src,
  alt = 'Dokumentasi Kunjungan',
  className = '',
  imgClassName = '',
  fallbackSrc = null,
  onClick,
  ...props
}) {
  const safeSrc = typeof src === 'string' ? src : null;
  const isUploadEndpoint = Boolean(safeSrc && (safeSrc.includes('/uploads/') || safeSrc.startsWith('uploads/')));

  const [resolvedSrc, setResolvedSrc] = useState(() => {
    if (!safeSrc) return fallbackSrc;
    if (safeSrc.startsWith('data:') || safeSrc.startsWith('blob:')) return safeSrc;
    const cached = getCachedPhoto(safeSrc) || getCachedPhoto(normalizePhotoKey(safeSrc));
    if (cached && (!isUploadEndpoint || (typeof cached === 'string' && cached.startsWith('blob:')))) {
      return cached;
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState(!resolvedSrc && Boolean(safeSrc));
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    let isMounted = true;

    if (!safeSrc) {
      setResolvedSrc(fallbackSrc);
      setIsLoading(false);
      setHasError(!fallbackSrc);
      return;
    }

    if (safeSrc.startsWith('data:') || safeSrc.startsWith('blob:')) {
      setResolvedSrc(safeSrc);
      setIsLoading(false);
      setHasError(false);
      return;
    }

    const cached = getCachedPhoto(safeSrc) || getCachedPhoto(normalizePhotoKey(safeSrc));
    if (cached && (!isUploadEndpoint || (typeof cached === 'string' && cached.startsWith('blob:')))) {
      setResolvedSrc(cached);
      setIsLoading(false);
      setHasError(false);
      return;
    }

    setResolvedSrc(null);
    setIsLoading(true);
    setHasError(false);

    loadAuthenticatedPhoto(safeSrc)
      .then((url) => {
        if (!isMounted) return;
        if (url) {
          setResolvedSrc(url);
          setHasError(false);
        } else {
          const fallbackCached = !isUploadEndpoint
            ? (getCachedPhoto(safeSrc) || getCachedPhoto(normalizePhotoKey(safeSrc)))
            : null;
          if (fallbackCached) {
            setResolvedSrc(fallbackCached);
            setHasError(false);
          } else {
            setResolvedSrc(fallbackSrc);
            setHasError(!fallbackSrc);
          }
        }
        setIsLoading(false);
      })
      .catch(() => {
        if (!isMounted) return;
        const fallbackCached = !isUploadEndpoint
          ? (getCachedPhoto(safeSrc) || getCachedPhoto(normalizePhotoKey(safeSrc)))
          : null;
        if (fallbackCached) {
          setResolvedSrc(fallbackCached);
          setHasError(false);
        } else {
          setResolvedSrc(fallbackSrc);
          setHasError(!fallbackSrc);
        }
        setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [safeSrc, fallbackSrc, isUploadEndpoint]);

  const activeSrc = resolvedSrc || fallbackSrc;

  return (
    <div className={`relative overflow-hidden ${isLoading ? 'bg-slate-100 animate-pulse' : ''} ${className}`}>
      {activeSrc && !hasError ? (
        <img
          src={activeSrc}
          alt={alt}
          onClick={onClick}
          onError={() => {
            const fallbackCached = !isUploadEndpoint
              ? (getCachedPhoto(safeSrc) || getCachedPhoto(normalizePhotoKey(safeSrc)))
              : null;
            if (fallbackCached && fallbackCached !== activeSrc) {
              setResolvedSrc(fallbackCached);
            } else if (fallbackSrc && fallbackSrc !== activeSrc) {
              setResolvedSrc(fallbackSrc);
            } else {
              setHasError(true);
            }
          }}
          className={`w-full h-full ${
            imgClassName || (/\bobject-(cover|contain|fill|none|scale-down)\b/.test(className) ? '' : 'object-cover')
          } transition-opacity duration-300 ${isLoading ? 'opacity-0' : 'opacity-100'}`}
          {...props}
        />
      ) : !isLoading ? (
        <div className="w-full h-full min-h-[120px] flex flex-col items-center justify-center gap-1.5 bg-slate-50 text-slate-400 p-4 text-center">
          <Camera className="w-6 h-6 text-slate-300" />
          <span className="text-[11px] font-medium">Foto bukti tidak tersedia</span>
        </div>
      ) : null}
    </div>
  );
}
