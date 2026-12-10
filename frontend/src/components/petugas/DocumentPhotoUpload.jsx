import { useState } from 'react';
import { Upload, X, FileImage, AlertCircle } from 'lucide-react';
import { fileToSafeDataUrl } from '../../services/photoUtils';

/**
 * Komponen unggah dokumen foto pendukung (Surat Rujukan / Surat Keterangan Kematian)
 * dengan pratinjau, validasi ukuran/format, dan kompresi aman untuk browser.
 */
export default function DocumentPhotoUpload({
  label,
  required = true,
  value = null,
  onChange,
  accent = 'violet',
  helperText = 'Format JPG, PNG, atau WebP (maks. 5 MB).'
}) {
  const [error, setError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  const borderAccent =
    accent === 'red'
      ? 'border-red-300 hover:border-red-400 bg-white'
      : 'border-violet-300 hover:border-violet-400 bg-white';

  const btnAccent =
    accent === 'red'
      ? 'text-red-700 bg-red-50 hover:bg-red-100 border-red-200'
      : 'text-violet-700 bg-violet-50 hover:bg-violet-100 border-violet-200';

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');

    if (file.size > 5 * 1024 * 1024) {
      setError('Ukuran foto maksimal 5 MB.');
      return;
    }

    setIsProcessing(true);
    try {
      const dataUrl = await fileToSafeDataUrl(file, 1024, 1024, 0.82);
      if (!dataUrl || dataUrl === 'data:,' || !dataUrl.startsWith('data:image/')) {
        setError('Format foto tidak didukung atau file rusak. Gunakan JPG, PNG, atau WebP.');
        return;
      }
      onChange?.(dataUrl);
    } catch {
      setError('Gagal memproses gambar. Silakan coba file lain.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="block font-semibold text-slate-800 text-xs">
        {label} {required && <span className="text-red-500">*</span>}
      </label>

      {value ? (
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
          <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
            <img
              src={value}
              alt={label}
              onError={() => {
                setError('Gambar gagal dimuat. Silakan unggah ulang.');
                onChange?.(null);
              }}
              className="w-full max-h-48 object-contain mx-auto"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <FileImage className="w-3.5 h-3.5" />
              <span>Dokumen terlampir</span>
            </span>
            <div className="flex items-center gap-1.5">
              <label className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${btnAccent}`}>
                <span>Ganti Foto</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  onChange?.(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <label className={`flex flex-col items-center justify-center gap-1.5 p-4 rounded-xl border-2 border-dashed cursor-pointer transition-colors ${borderAccent}`}>
          <Upload className="w-5 h-5 text-slate-400" />
          <span className="text-xs font-semibold text-slate-700">
            {isProcessing ? 'Memproses gambar...' : `Unggah ${label}`}
          </span>
          <span className="text-[10px] text-slate-400">{helperText}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            disabled={isProcessing}
            className="hidden"
          />
        </label>
      )}

      {error && (
        <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
