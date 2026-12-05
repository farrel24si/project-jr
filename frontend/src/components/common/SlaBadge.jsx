import React from 'react';
import { Clock, AlertTriangle, AlertCircle, CheckCircle2, TimerOff } from 'lucide-react';

export default function SlaBadge({ slaInfo, size = 'md' }) {
  if (!slaInfo) return null;

  const { status, isOverdue, isWarning, isCompleted, wasLate } = slaInfo;

  const sizeClasses = size === 'xs'
    ? 'text-[10px] px-2 py-0.5'
    : 'text-[11px] px-2.5 py-0.5';

  // TERLAMBAT: Merah tegas
  if (status === 'TERLAMBAT' || isOverdue) {
    return (
      <span className={`inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 text-red-700 font-bold ${sizeClasses}`}>
        <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
        <span>Terlambat</span>
      </span>
    );
  }

  // MENDEKATI SLA: Kuning
  if (status === 'MENDEKATI_TENGGAT' || isWarning) {
    return (
      <span className={`inline-flex items-center gap-1.5 rounded-full border border-yellow-300 bg-yellow-50 text-yellow-800 font-bold ${sizeClasses}`}>
        <AlertTriangle className="w-3.5 h-3.5 text-yellow-600 shrink-0" />
        <span>Mendekati SLA</span>
      </span>
    );
  }

  // SELESAI TERLAMBAT
  if (status === 'SELESAI_TERLAMBAT' || (isCompleted && wasLate)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 font-medium">
        <CheckCircle2 className="w-3 h-3 text-slate-400 shrink-0" />
        <span>Selesai (Terlambat)</span>
      </span>
    );
  }

  // SELESAI TEPAT WAKTU
  if (status === 'SELESAI_TEPAT_WAKTU' || isCompleted) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 font-medium">
        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>Selesai</span>
      </span>
    );
  }

  // PEMANTAUAN DITUTUP
  if (status === 'SELESAI') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
        <CheckCircle2 className="w-3 h-3 text-slate-400 shrink-0" />
        <span>Selesai</span>
      </span>
    );
  }

  // TEPAT WAKTU (aktif)
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-[#145DA0] font-medium">
      <Clock className="w-3 h-3 text-[#145DA0]/60 shrink-0" />
      <span>Tepat Waktu</span>
    </span>
  );
}
