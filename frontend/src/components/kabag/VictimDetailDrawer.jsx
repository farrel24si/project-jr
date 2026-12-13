import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from '../common/Modal';
import RiwayatPerawatanTimeline, { resolveReferralHospitals } from '../common/RiwayatPerawatanTimeline';
import ModalDetailKunjunganReadOnly from '../petugas/ModalDetailKunjunganReadOnly';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { storageService } from '../../services/storageService';
import { calculateFirstVisitSla, calculateMonitoringSla } from '../../services/slaService';
import { formatDateTimeIndo } from '../../utils/dateUtils';
import { isSameHospital } from '../../utils/referralUtils';
import { isVictimFinished, isPenolakanJaminanVictim, isArchivedVictim, getCompletionReason } from '../../utils/monitoringStatus';
import MonitoringStatusBadge from '../common/MonitoringStatusBadge';
import AuthenticatedImage from '../common/AuthenticatedImage';
import { getCachedPhoto } from '../../services/photoService';
import { 
  Building2, 
  Clock, 
  User, 
  AlertOctagon,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Edit3,
  FileText,
  X
} from 'lucide-react';

function toNumericOfficerId(offOrId) {
  if (!offOrId) return '';
  if (typeof offOrId === 'object') {
    const direct = Number(offOrId.backendOfficerId ?? offOrId.backendId);
    if (Number.isInteger(direct) && direct > 0) return String(direct);
    const digits = String(offOrId.id || '').replace(/\D/g, '');
    return digits ? String(Number(digits)) : '';
  }
  const num = Number(offOrId);
  if (Number.isInteger(num) && num > 0) return String(num);
  const digits = String(offOrId).replace(/\D/g, '');
  return digits ? String(Number(digits)) : '';
}

function getLastVisitTimestamp(v) {
  if (!v) return null;
  if (Array.isArray(v.riwayatAktivitas) && v.riwayatAktivitas.length > 0) {
    const sorted = [...v.riwayatAktivitas].sort((a, b) => {
      const da = new Date(a.waktuAktualKunjungan || a.tanggalKunjungan || a.tanggal || a.waktuFoto || 0).getTime();
      const db = new Date(b.waktuAktualKunjungan || b.tanggalKunjungan || b.tanggal || b.waktuFoto || 0).getTime();
      return db - da;
    });
    const ts = sorted[0].waktuAktualKunjungan || sorted[0].tanggalKunjungan || sorted[0].tanggal || sorted[0].waktuFoto;
    if (ts) return ts;
  }
  if (Array.isArray(v.riwayatKunjungan) && v.riwayatKunjungan.length > 0) {
    const sorted = [...v.riwayatKunjungan].sort((a, b) => {
      const da = new Date(a.waktuAktualKunjungan || a.tanggalKunjungan || a.tanggal || 0).getTime();
      const db = new Date(b.waktuAktualKunjungan || b.tanggalKunjungan || b.tanggal || 0).getTime();
      return db - da;
    });
    const ts = sorted[0].waktuAktualKunjungan || sorted[0].tanggalKunjungan || sorted[0].tanggal;
    if (ts) return ts;
  }
  return (
    v.tanggalKunjunganTerakhir ||
    v.waktuPemantauanTerakhir ||
    v.kunjunganPertama?.waktuAktualKunjungan ||
    v.kunjunganPertama?.tanggalKunjungan ||
    v.kunjunganPertama?.waktuFoto ||
    null
  );
}

export default function VictimDetailDrawer({ isOpen, onClose, victim: propVictim, onRefresh }) {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [selectedVisitForDetail, setSelectedVisitForDetail] = useState(null);
  const [zoomedDoc, setZoomedDoc] = useState(null);
  const [overrideVictim, setOverrideVictim] = useState(null);

  const victim = overrideVictim || propVictim;

  const rawReferrals = Array.isArray(victim?.referrals) && victim.referrals.length > 0
    ? victim.referrals
    : (Array.isArray(victim?.riwayatRujukan) ? victim.riwayatRujukan : []);
  const latestBackendRef = [...rawReferrals].reverse().find((r) => Number(r?.referralId ?? r?.id) > 0) || null;
  const referralIdNum = Number(latestBackendRef?.referralId ?? latestBackendRef?.id ?? 0);
  const caseIdNum = Number(victim?.backendCaseId ?? victim?.caseId ?? victim?.id ?? 0);

  const [selectedOverrideOfficerId, setSelectedOverrideOfficerId] = useState('');
  const [isSavingOverride, setIsSavingOverride] = useState(false);
  const [overrideFeedback, setOverrideFeedback] = useState({ type: '', message: '' });

  useEffect(() => {
    setOverrideVictim(null);
    setOverrideFeedback({ type: '', message: '' });
  }, [propVictim?.id, isOpen]);

  useEffect(() => {
    const defaultOffId = toNumericOfficerId(
      latestBackendRef?.new_officer_id ||
      latestBackendRef?.newOfficerId ||
      latestBackendRef?.petugasTujuanId ||
      victim?.assigned_officer_id ||
      victim?.backendOfficerId ||
      victim?.petugasId ||
      ''
    );
    setSelectedOverrideOfficerId(defaultOffId);
  }, [victim?.id, victim?.petugasId, victim?.assigned_officer_id, referralIdNum]);

  if (!victim) return null;

  const firstVisitSla = calculateFirstVisitSla(
    victim.tanggalInformasiDiterima,
    victim.kunjunganPertama
  );

  const monitoringSla = calculateMonitoringSla(victim);

  const formatDateTime = (dateStr) => {
    return formatDateTimeIndo(dateStr);
  };

  const { isReferred, rsAsal, rsTujuan, rsSaatIni } = resolveReferralHospitals(victim);

  const isArchived = isArchivedVictim(victim);
  const isRejectedJr = isPenolakanJaminanVictim(victim);

  const isDeceased = Boolean(
    victim.kondisiTerakhir === 'Meninggal Dunia' ||
    victim.status_kondisi === 'Meninggal Dunia' ||
    victim.tanggalMeninggal
  );

  const isDischarged = isVictimFinished(victim) && !isArchived && !isRejectedJr && !isDeceased;

  const isReferredOut =
    (typeof victim.kondisiTerakhir === 'string' && victim.kondisiTerakhir.startsWith('Dirujuk')) ||
    (typeof victim.statusPemantauan === 'string' && victim.statusPemantauan.startsWith('Dirujuk')) ||
    (victim.statusPerawatan === 'Rujukan' && !victim.rujukanAccepted);

  const isIncomingReferral = victim.isRujukanMasuk && !victim.rujukanAccepted;

  const allVisitEntries = [
    ...(Array.isArray(victim.riwayatAktivitas) ? victim.riwayatAktivitas : []),
    ...(Array.isArray(victim.riwayatKunjungan) ? victim.riwayatKunjungan : []),
    ...(victim.kunjunganPertama ? [victim.kunjunganPertama] : [])
  ];

  const caseKeyId =
    victim.caseId ||
    victim.backendCaseId ||
    (Number.isInteger(caseIdNum) && caseIdNum > 0 ? caseIdNum : null);

  const rujukanEntry = allVisitEntries.find((a) => a?.fotoSuratRujukan || a?.foto_surat_rujukan_url) || null;
  const cachedSuratRujukan =
    (rujukanEntry?.visitId ? getCachedPhoto(`surat_rujukan_VISIT-${rujukanEntry.visitId}`) : null) ||
    getCachedPhoto(`surat_rujukan_${victim.id}`) ||
    (caseKeyId ? getCachedPhoto(`surat_rujukan_case_${caseKeyId}`) : null) ||
    null;
  const suratRujukanPhoto =
    rujukanEntry?.fotoSuratRujukan ||
    rujukanEntry?.foto_surat_rujukan_url ||
    cachedSuratRujukan ||
    null;

  const kematianEntry = allVisitEntries.find((a) => a?.fotoSuratKematian || a?.foto_surat_kematian_url) || null;
  const cachedSuratKematian =
    (kematianEntry?.visitId ? getCachedPhoto(`surat_kematian_VISIT-${kematianEntry.visitId}`) : null) ||
    getCachedPhoto(`surat_kematian_${victim.id}`) ||
    (caseKeyId ? getCachedPhoto(`surat_kematian_case_${caseKeyId}`) : null) ||
    null;
  const suratKematianPhoto =
    kematianEntry?.fotoSuratKematian ||
    kematianEntry?.foto_surat_kematian_url ||
    cachedSuratKematian ||
    null;

  // Single primary status badge matching Petugas detail style
  const renderPrimaryStatusBadge = () => {
    if (isArchived) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300">
          <span className="w-2 h-2 rounded-full bg-slate-500"></span>
          <span>Diarsipkan</span>
        </span>
      );
    }

    if (isRejectedJr) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-stone-100 text-stone-800 border border-stone-300">
          <span className="w-2 h-2 rounded-full bg-stone-500"></span>
          <span>Tidak Bersedia Menggunakan Jaminan Jasa Raharja</span>
        </span>
      );
    }

    if (isDeceased) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-red-50 text-red-700 border border-red-200">
          <span className="w-2 h-2 rounded-full bg-red-500"></span>
          <span>Meninggal Dunia</span>
        </span>
      );
    }

    if (isDischarged) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
          <span>Selesai / Sudah Pulang</span>
        </span>
      );
    }

    if (isReferredOut) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-purple-50 text-purple-700 border border-purple-200">
          <span className="w-2 h-2 rounded-full bg-purple-500"></span>
          <span>Dirujuk ke {rsTujuan || rsSaatIni}</span>
        </span>
      );
    }

    if (isIncomingReferral) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-violet-50 text-violet-700 border border-violet-200">
          <span className="w-2 h-2 rounded-full bg-violet-500 animate-pulse"></span>
          <span>Rujukan dari {rsAsal}</span>
        </span>
      );
    }

    if (victim.statusPerawatan === 'Rawat Lanjutan' || victim.isRawatLanjutan) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200">
          <span className="w-2 h-2 rounded-full bg-sky-500"></span>
          <span>Rawatan Lanjutan</span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-[#145DA0] border border-blue-200">
        <span className="w-2 h-2 rounded-full bg-[#145DA0]"></span>
        <span>Masih Dirawat (Pemantauan Aktif)</span>
      </span>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Detail & Audit Monitoring Korban"
      subtitle={`ID Korban: ${victim.id} • Petugas PJ: ${victim.namaPetugas || 'Petugas Jasa Raharja'}`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4 text-xs">
        {/* Victim & SLA Overview Header (Gaya Bersih Tanpa Penumpukan Badge) */}
        {(() => {
          const completion = getCompletionReason(victim);
          if (!completion) return null;
          return (
            <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-900 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <MonitoringStatusBadge victim={victim} size="xs" />
                <span className="font-bold text-xs">Alasan Berakhir: {completion.label}</span>
              </div>
              <div className="text-[11px] text-slate-700">
                {completion.detail}
              </div>
            </div>
          );
        })()}

        <div className="bg-slate-50/80 border border-slate-200/90 rounded-2xl p-4.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-xl font-black text-slate-900">{victim.nama}</span>
              {renderPrimaryStatusBadge()}
            </div>
            <p className="text-slate-500 text-xs mt-1.5 flex items-center gap-2 flex-wrap">
              <span>ID: <strong className="font-mono text-slate-700">{victim.id}</strong></span>
              <span className="text-slate-300">•</span>
              <span>NIK: <strong className="font-mono text-slate-700">{victim.nik || '—'}</strong></span>
              <span className="text-slate-300">•</span>
              <span>
                {victim.usia !== null && victim.usia !== undefined && victim.usia !== '' && victim.usia !== '—'
                  ? `${victim.usia} Thn`
                  : 'Usia —'} ({victim.jenisKelamin || '—'})
              </span>
              <span className="text-slate-300">•</span>
              <span>RS: <strong className="text-slate-700">{victim.rumahSakit}</strong></span>
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs bg-white border border-slate-200/80 rounded-xl px-3.5 py-2.5 self-start md:self-auto shrink-0 shadow-2xs">
            <Clock className="w-4 h-4 text-slate-400 shrink-0" />
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Kepatuhan SLA</span>
              <span className={`font-bold ${monitoringSla.isOverdue ? 'text-rose-600' : 'text-emerald-700'}`}>
                {monitoringSla.isOverdue ? 'Melewati Batas SLA 3 Hari' : (firstVisitSla.description || 'SLA Terpenuhi')}
              </span>
            </div>
          </div>
        </div>

        {/* CARD KHUSUS PENCATATAN KORBAN MD (MENINGGAL DUNIA) UNTUK AUDIT KABAG */}
        {isDeceased && (
          <div className="bg-gradient-to-r from-red-50/90 via-rose-50/60 to-red-50/90 border border-red-200/90 rounded-2xl p-5 shadow-2xs space-y-3.5">
            <div className="flex items-center justify-between gap-3 border-b border-red-200/70 pb-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0 border border-red-200">
                  <AlertOctagon className="w-5 h-5 text-red-600" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-red-800 bg-red-200/80 px-2.5 py-0.5 rounded-full">
                      Status Kondisi: MD (Meninggal Dunia)
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 bg-white px-2 py-0.5 rounded-full border border-red-200">
                      Permanen
                    </span>
                  </div>
                  <h3 className="text-sm font-black text-red-950 mt-1">
                    Informasi Korban Meninggal Dunia
                  </h3>
                </div>
              </div>
              <span className="text-xs font-bold text-red-700 bg-white border border-red-200 px-3 py-1 rounded-xl">
                Pemantauan Klinis Berakhir
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="bg-white/80 p-3 rounded-xl border border-red-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Status Kondisi
                </span>
                <span className="font-extrabold text-red-700">
                  MD (Meninggal Dunia)
                </span>
              </div>

              <div className="bg-white/80 p-3 rounded-xl border border-red-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Tanggal Meninggal
                </span>
                <span className="font-extrabold text-slate-900">
                  {victim.tanggalMeninggal ? new Date(victim.tanggalMeninggal).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}
                </span>
              </div>

              <div className="bg-white/80 p-3 rounded-xl border border-red-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Jam Meninggal
                </span>
                <span className="font-extrabold text-slate-900">
                  {victim.jamMeninggal ? `${String(victim.jamMeninggal).replace(/\s*WIB/i, '').trim()} WIB` : '—'}
                </span>
              </div>

              <div className="bg-white/80 p-3 rounded-xl border border-red-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Dicatat oleh
                </span>
                <span className="font-extrabold text-slate-900">
                  {victim.dicatatOleh || victim.namaPetugas || 'Petugas Jasa Raharja'}
                </span>
              </div>
            </div>

            {victim.waktuPencatatanMD && (
              <div className="pt-2 border-t border-red-200/50 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] text-slate-500">
                <span>
                  Waktu Pencatatan Sistem: <strong className="text-slate-700">{formatDateTime(victim.waktuPencatatanMD)}</strong> (Tercatat terpisah dari waktu kematian)
                </span>
                <span className="text-red-700 font-semibold">
                  Santunan ahli waris diproses
                </span>
              </div>
            )}

            {suratKematianPhoto && (
              <div className="pt-2 border-t border-red-200/60 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-xs text-red-950 font-bold">
                  <FileText className="w-4 h-4 text-red-600" />
                  <span>Foto Surat Keterangan Kematian</span>
                </div>
                <button
                  type="button"
                  onClick={() => setZoomedDoc({
                    title: 'Foto Surat Keterangan Kematian',
                    url: suratKematianPhoto,
                    fallbackSrc: cachedSuratKematian
                  })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-red-100/70 border border-red-300 text-xs font-bold text-red-800 transition-colors cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Lihat Surat Kematian</span>
                </button>
              </div>
            )}
          </div>
        )}

        {suratRujukanPhoto && (
          <div className="bg-violet-50/70 border border-violet-200 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0 border border-violet-200">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <span className="text-xs font-extrabold text-violet-950 block">Dokumen Surat Rujukan</span>
                <span className="text-[11px] text-violet-700 block">
                  {rsAsal && rsTujuan ? `Rujukan dari ${rsAsal} ke ${rsTujuan}` : 'Lampiran surat rujukan rumah sakit'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setZoomedDoc({
                title: 'Foto Surat Rujukan',
                url: suratRujukanPhoto,
                fallbackSrc: cachedSuratRujukan
              })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-violet-100/70 border border-violet-300 text-xs font-bold text-violet-800 transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Lihat Surat Rujukan</span>
            </button>
          </div>
        )}

        {/* Grid Data Informasi Kejadian & Korban (Bersih & Elegan) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-slate-200/90 rounded-2xl p-5 bg-white space-y-3 shadow-2xs">
            <h5 className="font-bold text-slate-900 border-b border-slate-100 pb-2.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[#145DA0]" />
                <span>Data Kejadian &amp; Rumah Sakit</span>
              </span>
              <span className="text-[11px] font-semibold text-slate-400">Kasus Laka</span>
            </h5>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Rumah Sakit Saat Ini</span>
                <span className="font-semibold text-[#145DA0] text-right">{victim.rumahSakit || rsSaatIni || rsAsal}</span>
              </div>
              {victim.hospital_radius && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-medium">Radius Geofence RS</span>
                  <span className="font-semibold text-slate-700 text-right">{victim.hospital_radius} meter</span>
                </div>
              )}
              {victim.rumahSakitAsal && victim.rumahSakitAsal !== (victim.rumahSakit || rsSaatIni) && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-purple-600 font-medium">Rumah Sakit Asal</span>
                  <span className="font-semibold text-purple-700 text-right">{victim.rumahSakitAsal}</span>
                </div>
              )}
              {victim.rumahSakitTujuan && victim.rumahSakitTujuan !== (victim.rumahSakit || rsSaatIni) && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-purple-600 font-medium">Rumah Sakit Tujuan</span>
                  <span className="font-semibold text-purple-700 text-right">{victim.rumahSakitTujuan}</span>
                </div>
              )}
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Jenis Laka</span>
                <span className="font-bold text-slate-800 text-right">
                  {victim.jenis_laka || victim.jenisLaka || 'Belum Diketahui'}
                </span>
              </div>
              {(victim.no_gl || victim.noGl) && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-medium">No. Surat Jaminan (GL)</span>
                  <span className="font-mono font-bold text-slate-900 text-right">{victim.no_gl || victim.noGl}</span>
                </div>
              )}
              {(victim.tgl_gl || victim.tglGl) && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-medium">Tanggal GL</span>
                  <span className="font-semibold text-slate-800 text-right">{victim.tgl_gl || victim.tglGl}</span>
                </div>
              )}
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Tanggal Laka</span>
                <span className="font-semibold text-slate-800 text-right">{formatDateTime(victim.tanggalKecelakaan)}</span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Masuk RS</span>
                <span className="font-semibold text-slate-800 text-right">
                  {formatDateTime(victim.tanggalMasukTerbaru || victim.tanggalMasukRs || victim.tanggalInformasiDiterima)}
                </span>
              </div>
              <div className="py-2 flex flex-col sm:flex-row sm:items-start justify-between gap-1 sm:gap-3">
                <span className="text-slate-500 font-medium shrink-0">Tempat Kejadian (TKP)</span>
                <span className="font-semibold text-slate-800 text-left sm:text-right leading-relaxed">{victim.lokasiKejadian || '—'}</span>
              </div>
            </div>
          </div>

          <div className="border border-slate-200/90 rounded-2xl p-5 bg-white space-y-3 shadow-2xs">
            <h5 className="font-bold text-slate-900 border-b border-slate-100 pb-2.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5">
                <User className="w-4 h-4 text-[#145DA0]" />
                <span>Status Pemantauan &amp; Penugasan</span>
              </span>
              <span className="text-[11px] font-semibold text-slate-400">Petugas Lapangan</span>
            </h5>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Petugas Penanggung Jawab</span>
                <span className="font-bold text-slate-900 text-right">{victim.namaPetugas || 'Petugas Jasa Raharja'}</span>
              </div>
              {victim.petugasAsalNama && victim.petugasAsalNama !== victim.namaPetugas && (
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-medium">Petugas RS Asal</span>
                  <span className="font-semibold text-slate-700 text-right">{victim.petugasAsalNama}</span>
                </div>
              )}
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Status Pemantauan</span>
                <span className="font-semibold text-slate-800 text-right">{victim.statusPemantauan}</span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Kunjungan Terakhir</span>
                <span className="font-semibold text-slate-800 text-right">
                  {formatDateTime(getLastVisitTimestamp(victim)) || 'Belum Ada Kunjungan'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-500 font-medium">Status Penjaminan</span>
                <span className={`font-semibold text-right ${victim.santunanSelesai ? 'text-emerald-700' : 'text-slate-800'}`}>
                  {victim.santunanSelesai ? 'Selesai / Terpenuhi' : 'Sedang Berjalan'}
                </span>
              </div>
            </div>

            {['kabag', 'admin_pelayanan'].includes(currentUser?.role) &&
              !isVictimFinished(victim) &&
              (!latestBackendRef?.status || latestBackendRef.status === 'Aktif' || String(latestBackendRef.status).startsWith('Dirujuk')) &&
              Number.isInteger(caseIdNum) && caseIdNum > 0 &&
              Number.isInteger(referralIdNum) && referralIdNum > 0 && (() => {
                const targetHospitalId = Number(
                  latestBackendRef?.target_hospital_id ||
                  latestBackendRef?.targetHospitalId ||
                  victim.hospital_id ||
                  victim.hospitalId ||
                  0
                );
                const targetHospitalName =
                  latestBackendRef?.target_hospital_nama ||
                  latestBackendRef?.keRs ||
                  rsTujuan ||
                  victim.rumahSakit;
                const activeOfficers = storageService.getOfficers().filter((o) => o && o.status !== 'Nonaktif');
                const matchedOfficers = activeOfficers.filter((o) => {
                  const byId = targetHospitalId > 0 && Array.isArray(o.hospitals) && o.hospitals.some((h) => Number(h.hospital_id || h.id) === targetHospitalId);
                  const byName = targetHospitalName && Array.isArray(o.plottingRs) && o.plottingRs.some((rs) => isSameHospital(rs, targetHospitalName));
                  return byId || byName;
                });
                const officerOptions = matchedOfficers.length > 0 ? matchedOfficers : activeOfficers;

                const handleOverrideSubmit = async () => {
                  const officerIdNum = Number(selectedOverrideOfficerId);
                  if (!Number.isInteger(officerIdNum) || officerIdNum <= 0) {
                    setOverrideFeedback({ type: 'error', message: 'Pilih petugas tujuan terlebih dahulu.' });
                    return;
                  }
                  setIsSavingOverride(true);
                  setOverrideFeedback({ type: '', message: '' });
                  try {
                    const res = await api.updateReferralAssignee(caseIdNum, referralIdNum, officerIdNum);
                    const updated = await storageService.fetchVictimDetail(caseIdNum);
                    if (updated) {
                      setOverrideVictim(updated);
                    }
                    storageService.syncWithBackend(true).catch(() => {});
                    if (typeof onRefresh === 'function') {
                      onRefresh(updated);
                    }
                    setOverrideFeedback({
                      type: 'success',
                      message: res?.message || 'Petugas rujukan berhasil diperbarui.'
                    });
                  } catch (err) {
                    setOverrideFeedback({
                      type: 'error',
                      message: err?.message || 'Gagal memperbarui petugas rujukan.'
                    });
                  } finally {
                    setIsSavingOverride(false);
                  }
                };

                return (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                        Override Petugas Rujukan
                      </span>
                      <span className="text-[10px] text-slate-400 font-medium truncate max-w-[180px]" title={targetHospitalName}>
                        {targetHospitalName}
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={selectedOverrideOfficerId}
                        onChange={(e) => setSelectedOverrideOfficerId(e.target.value)}
                        disabled={isSavingOverride}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#145DA0]"
                      >
                        <option value="">-- Pilih Petugas RS Tujuan --</option>
                        {officerOptions.map((off) => {
                          const numId = toNumericOfficerId(off);
                          if (!numId) return null;
                          return (
                            <option key={off.id || numId} value={numId}>
                              {off.nama}{off.wilayah ? ` (${off.wilayah})` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        onClick={handleOverrideSubmit}
                        disabled={isSavingOverride || !selectedOverrideOfficerId}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A3981] hover:bg-[#072B62] disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                      >
                        {isSavingOverride ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Menyimpan...</span>
                          </>
                        ) : (
                          <span>Simpan Override</span>
                        )}
                      </button>
                    </div>
                    {matchedOfficers.length === 0 && activeOfficers.length > 0 && (
                      <p className="text-[10px] text-amber-700">
                        Belum ada petugas terplotting lokal di RS tujuan; backend akan memvalidasi plotting aktif saat disimpan.
                      </p>
                    )}
                    {overrideFeedback.message && (
                      <div
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                          overrideFeedback.type === 'success'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {overrideFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{overrideFeedback.message}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
          </div>
        </div>

        {/* ── RIWAYAT PERAWATAN & PERJALANAN FASKES KORBAN (BEAD LINE TIMELINE) ── */}
        <RiwayatPerawatanTimeline
          victim={victim}
          onSelectVisit={(act) => setSelectedVisitForDetail(act)}
          monitoringSla={monitoringSla}
        />

        {/* Footer: Action & Close Buttons */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200">
          <div>
            {currentUser?.role === 'admin_pelayanan' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(`/pelayanan/korban/${victim.id}`);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-[#145DA0] border border-blue-200 font-bold text-xs shadow-2xs transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Buka Halaman Detail &amp; Edit Korban</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>

      {/* Modal Detail Kunjungan Pasien (Read-Only) */}
      {selectedVisitForDetail && (
        <ModalDetailKunjunganReadOnly
          isOpen={!!selectedVisitForDetail}
          onClose={() => setSelectedVisitForDetail(null)}
          activity={selectedVisitForDetail}
          victim={victim}
        />
      )}

      {zoomedDoc && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4 backdrop-blur-xs"
          onClick={() => setZoomedDoc(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <span className="text-xs font-bold text-slate-800">{zoomedDoc.title}</span>
              <button
                type="button"
                onClick={() => setZoomedDoc(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-900 flex items-center justify-center">
              <AuthenticatedImage
                src={zoomedDoc.url}
                fallbackSrc={zoomedDoc.fallbackSrc || null}
                alt={zoomedDoc.title}
                className="max-h-[75vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
