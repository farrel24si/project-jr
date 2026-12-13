import React, { useState } from 'react';
import Modal from '../common/Modal';
import AuthenticatedImage from '../common/AuthenticatedImage';
import { parseCatatanKondisi } from '../../services/backendMapper';
import { getCachedPhoto } from '../../services/photoService';
import { formatDateIndo, formatDateTimeIndo } from '../../utils/dateUtils';
import { isValidCoordPair } from '../../utils/geoUtils';
import {
  Calendar,
  Clock,
  Building2,
  User,
  CheckCircle2,
  Camera,
  Navigation,
  ExternalLink,
  Lock,
  X,
  AlertTriangle,
  Phone,
  FileText
} from 'lucide-react';

function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  return formatDateTimeIndo(dateStr);
}

export default function ModalDetailKunjunganReadOnly({
  isOpen,
  onClose,
  activity,
  victim
}) {
  const [photoZoom, setPhotoZoom] = useState(false);
  const [zoomedPhotoUrl, setZoomedPhotoUrl] = useState(null);

  if (!isOpen || !activity) return null;

  const actDate = activity.tanggal || activity.tanggalKunjungan;
  const parsed = parseCatatanKondisi(
    activity.catatan_kondisi ||
    activity.hasilKomunikasi ||
    activity.hasilKunjungan ||
    activity.hasilPemantauan
  );

  const tindakanList =
    activity.checklistTindakan && activity.checklistTindakan.length > 0
      ? activity.checklistTindakan
      : parsed.tindakanList;

  const statusTL = activity.statusTindakLanjut || parsed.statusTindakLanjut;
  const kebutuhanTL =
    activity.checklistKebutuhanLanjutan && activity.checklistKebutuhanLanjutan.length > 0
      ? activity.checklistKebutuhanLanjutan
      : parsed.kebutuhanLanjutanList;

  const customNote = activity.catatanTambahan || parsed.catatanTambahan;
  const ringkasanTeks =
    parsed.cleanRingkasan ||
    activity.hasilKomunikasi ||
    activity.hasilKunjungan ||
    activity.hasilPemantauan;

  const victimName =
    victim?.namaKorban ||
    victim?.nama ||
    activity.victimName ||
    activity.namaKorban ||
    '—';

  const accidentDate = formatDateIndo(
    victim?.tanggalKecelakaan || activity.tanggalKecelakaan
  );

  const admissionDate = formatDateIndo(
    victim?.tanggalMasukRs ||
    victim?.tanggalInformasiDiterima ||
    activity.tanggalMasukRs
  );

  const extraNote = (() => {
    if (customNote && String(customNote).trim()) return String(customNote).trim();
    const tindakanJoined = (tindakanList || []).join(', ').trim();
    const ringkasan = ringkasanTeks ? String(ringkasanTeks).trim() : '';
    if (ringkasan && ringkasan !== tindakanJoined) return ringkasan;
    return '';
  })();

  const hospitalName =
    activity.rumahSakit ||
    activity.rumahSakitRujukan ||
    victim?.rumahSakit ||
    'Rumah Sakit';

  const officerName = activity.petugasNama || victim?.namaPetugas || 'Petugas Jasa Raharja';

  const monitoringMethod = (() => {
    const raw = String(
      activity.metodePemantauan ||
      activity.metode ||
      parsed.metodePemantauan ||
      ''
    ).trim();
    if (raw) {
      return raw.toLowerCase().includes('telepon') ? 'Konfirmasi Telepon' : 'Kunjungan Langsung';
    }
    const textHint = String(
      activity.catatan_kondisi ||
      activity.hasilKomunikasi ||
      activity.hasilKunjungan ||
      activity.jenisAktivitas ||
      ''
    ).toLowerCase();
    return textHint.includes('telepon') ? 'Konfirmasi Telepon' : 'Kunjungan Langsung';
  })();

  const slaTimingInfo = (() => {
    const actualMs = new Date(activity.waktuAktualKunjungan || actDate || 0).getTime();
    const isMarkedLate =
      Boolean(activity.terlambat || activity.wasLate) ||
      String(activity.statusKunjungan || '').toLowerCase().includes('terlambat');

    let deadlineMs = 0;
    const rawDeadline = activity.scheduledDeadline || activity.deadline || activity.batasWaktu;
    if (rawDeadline) {
      deadlineMs = new Date(rawDeadline).getTime();
    } else if (actualMs > 0) {
      // Cari kunjungan sebelumnya atau tanggal informasi diterima untuk menghitung batas 3 hari (72 jam)
      const allVisits = [];
      if (victim?.kunjunganPertama) {
        const kpDate = victim.kunjunganPertama.waktuAktualKunjungan || victim.kunjunganPertama.tanggalKunjungan || victim.kunjunganPertama.tanggal;
        if (kpDate) allVisits.push(new Date(kpDate).getTime());
      }
      const list = Array.isArray(victim?.riwayatAktivitas) ? victim.riwayatAktivitas : (victim?.riwayatKunjungan || []);
      list.forEach((item) => {
        const d = item?.waktuAktualKunjungan || item?.tanggalKunjungan || item?.tanggal;
        if (d) {
          const t = new Date(d).getTime();
          if (Number.isFinite(t) && t > 0) allVisits.push(t);
        }
      });
      const prevTimes = allVisits.filter((t) => t > 0 && t < actualMs).sort((a, b) => b - a);
      if (prevTimes.length > 0) {
        deadlineMs = prevTimes[0] + 72 * 60 * 60 * 1000;
      } else if (victim?.tanggalInformasiDiterima || victim?.tanggalMasukRs) {
        const baseMs = new Date(victim.tanggalInformasiDiterima || victim.tanggalMasukRs).getTime();
        if (Number.isFinite(baseMs) && baseMs > 0) {
          deadlineMs = baseMs + 72 * 60 * 60 * 1000;
        }
      }
    }

    if (actualMs > 0 && deadlineMs > 0 && actualMs > deadlineMs) {
      const diffHours = Math.max(1, Math.round((actualMs - deadlineMs) / (1000 * 60 * 60)));
      if (diffHours >= 24) {
        const days = Math.floor(diffHours / 24);
        const remHours = diffHours % 24;
        return {
          isLate: true,
          label: remHours > 0 ? `Terlambat ${days} hari ${remHours} jam` : `Terlambat ${days} hari`
        };
      }
      return { isLate: true, label: `Terlambat ${diffHours} jam` };
    }

    if (isMarkedLate) {
      const rawHours = Number(activity.selisihJam || activity.overdueHours || activity.keterlambatanJam);
      if (Number.isFinite(rawHours) && rawHours > 0) {
        if (rawHours >= 24) {
          const days = Math.floor(rawHours / 24);
          const remHours = Math.round(rawHours % 24);
          return {
            isLate: true,
            label: remHours > 0 ? `Terlambat ${days} hari ${remHours} jam` : `Terlambat ${days} hari`
          };
        }
        return { isLate: true, label: `Terlambat ${Math.round(rawHours)} jam` };
      }
      return { isLate: true, label: 'Terlambat (Lewat 72 Jam)' };
    }

    return { isLate: false, label: 'Tepat Waktu' };
  })();

  const directDataPhoto =
    [activity.fotoUrl, activity.foto, activity.fotoKunjungan, activity.fotoDokumentasi].find(
      (u) => typeof u === 'string' && u.startsWith('data:')
    ) || null;

  const fallbackPhoto =
    directDataPhoto ||
    (activity.visitId ? getCachedPhoto(`VISIT-${activity.visitId}`) : null) ||
    (activity.id && !/^\d+$/.test(String(activity.id)) ? getCachedPhoto(activity.id) : null) ||
    null;

  const nonDataPhoto =
    activity.foto_bukti_url ||
    [activity.fotoUrl, activity.foto, activity.fotoKunjungan, activity.fotoDokumentasi].find(
      (u) => typeof u === 'string' && u.trim() && !u.startsWith('data:')
    ) ||
    null;

  const photoToDisplay = nonDataPhoto || fallbackPhoto;

  const cachedSuratRujukan =
    (activity.visitId ? getCachedPhoto(`surat_rujukan_VISIT-${activity.visitId}`) : null) ||
    (activity.caseId ? getCachedPhoto(`surat_rujukan_case_${activity.caseId}`) : null) ||
    null;

  const suratRujukanPhoto =
    activity.fotoSuratRujukan ||
    activity.foto_surat_rujukan_url ||
    cachedSuratRujukan ||
    null;

  const cachedSuratKematian =
    (activity.visitId ? getCachedPhoto(`surat_kematian_VISIT-${activity.visitId}`) : null) ||
    (activity.caseId ? getCachedPhoto(`surat_kematian_case_${activity.caseId}`) : null) ||
    null;

  const suratKematianPhoto =
    activity.fotoSuratKematian ||
    activity.foto_surat_kematian_url ||
    cachedSuratKematian ||
    null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Detail Riwayat Kunjungan Pasien"
      subtitle="Arsip historis resmi pemantauan dan kunjungan rumah sakit (Read-Only)."
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4 text-xs">
        {/* Read-Only Notice Badge */}
        <div className="flex items-center gap-2 p-2.5 bg-slate-100 border border-slate-200/90 rounded-xl text-slate-600 text-[11px]">
          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>
            <strong>Arsip Historis Permanen:</strong> Data kunjungan ini bersifat read-only dan tidak dapat diubah atau dihapus untuk menjaga integritas riwayat pelayanan dan batas waktu.
          </span>
        </div>

        {/* Ringkasan Header + Layout 2 Kolom: Kiri (Data Vertikal) | Kanan (Foto Dokumentasi & GPS) */}
        <div className="bg-gradient-to-br from-blue-50/60 via-white to-slate-50/70 border border-blue-100/90 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2.5 flex-wrap pb-3 border-b border-blue-100/80">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-black text-base text-slate-900 tracking-tight">
                {activity.jenisAktivitas || (activity.kunjunganKe === 1 ? 'Kunjungan Awal' : 'Kunjungan Pemantauan')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#145DA0] bg-white border border-blue-200 px-2.5 py-1 rounded-full shadow-2xs">
                <span className="w-2 h-2 rounded-full bg-[#145DA0]" />
                <span>{activity.kondisiKorban || activity.kondisi || 'Masih Dirawat'}</span>
              </span>
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border shadow-2xs ${
                monitoringMethod === 'Konfirmasi Telepon'
                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}>
                {monitoringMethod === 'Konfirmasi Telepon' ? (
                  <Phone className="w-3 h-3 text-sky-600 shrink-0" />
                ) : (
                  <Building2 className="w-3 h-3 text-emerald-600 shrink-0" />
                )}
                <span>{monitoringMethod}</span>
              </span>
            </div>

            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-full">
              <User className="w-3 h-3 text-[#145DA0] shrink-0" />
              <span>{officerName}</span>
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Kolom Kiri: Data Urut Ke Bawah */}
            <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl divide-y divide-slate-100">
              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Nama Korban</span>
                <span className="text-xs font-bold text-slate-900 sm:text-right">{victimName}</span>
              </div>

              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Tgl Kecelakaan</span>
                <span className="text-xs font-semibold text-slate-800 sm:text-right">{accidentDate}</span>
              </div>

              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Rumah Sakit</span>
                <span className="text-xs font-bold text-slate-800 sm:text-right">{hospitalName}</span>
              </div>

              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Tanggal Masuk Rumah Sakit</span>
                <span className="text-xs font-semibold text-slate-800 sm:text-right">{admissionDate}</span>
              </div>

              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Waktu Kunjungan</span>
                <span className="text-xs font-semibold text-slate-800 sm:text-right">
                  {formatDateTime(activity.waktuAktualKunjungan || actDate)}
                </span>
              </div>

              <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-500">Ketepatan SLA</span>
                <span className={`text-xs font-bold sm:text-right ${slaTimingInfo.isLate ? 'text-orange-700' : 'text-emerald-700'}`}>
                  {slaTimingInfo.label}
                </span>
              </div>

              {monitoringMethod === 'Konfirmasi Telepon' && activity.namaPihakDihubungi && (
                <div className="px-4 py-2.5 bg-sky-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <span className="text-[11px] font-semibold text-sky-800">Pihak Dihubungi</span>
                  <span className="text-xs font-semibold text-slate-800 sm:text-right">
                    {activity.namaPihakDihubungi}
                    {(activity.hubunganPihakDihubungi || activity.pihakDihubungi)
                      ? ` (${activity.hubunganPihakDihubungi || activity.pihakDihubungi})`
                      : ''}
                  </span>
                </div>
              )}

              {activity.alasanTerlambat && (
                <div className="px-4 py-2.5 bg-rose-50/70 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1">
                  <span className="text-[11px] font-semibold text-rose-700 shrink-0">Alasan Keterlambatan (&gt; 3 Hari)</span>
                  <span className="text-xs font-medium text-rose-950 sm:text-right">{activity.alasanTerlambat}</span>
                </div>
              )}

              <div className="px-4 py-3 space-y-2">
                <span className="text-[11px] font-semibold text-slate-500 block">Tindakan</span>
                {tindakanList && tindakanList.length > 0 ? (
                  <ul className="space-y-1.5">
                    {tindakanList.map((item, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2 text-xs text-slate-700 bg-slate-50/80 px-3 py-2 rounded-xl border border-slate-100"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span className="font-medium leading-snug">{item}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-600 italic text-xs">
                    {ringkasanTeks || 'Pemeriksaan kondisi pasien fisik terlaksana.'}
                  </p>
                )}
              </div>

              {extraNote && (
                <div className="px-4 py-3 space-y-1 bg-slate-50/50 rounded-b-2xl">
                  <span className="text-[11px] font-semibold text-slate-500 block">Catatan</span>
                  <p className="text-xs text-slate-700 leading-relaxed">{extraNote}</p>
                </div>
              )}
            </div>

            {/* Kolom Kanan: Foto Dokumentasi & GPS */}
            <div className="lg:col-span-5 space-y-4">
              {/* Foto Dokumentasi */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2.5">
                <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-[#145DA0]" />
                  <span>Foto Dokumentasi Kunjungan</span>
                </span>

                {photoToDisplay ? (
                  <div
                    onClick={() => {
                      setZoomedPhotoUrl(photoToDisplay);
                      setPhotoZoom(true);
                    }}
                    className="cursor-pointer rounded-xl border border-slate-200 overflow-hidden group relative shadow-2xs hover:shadow-md transition-shadow"
                  >
                    <AuthenticatedImage
                      src={photoToDisplay}
                      fallbackSrc={fallbackPhoto}
                      alt="Dokumentasi Kunjungan"
                      className="w-full h-56 object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 flex items-center justify-center transition-colors">
                      <span className="bg-black/75 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity">
                        Klik untuk Perbesar
                      </span>
                    </div>
                  </div>
                ) : monitoringMethod === 'Konfirmasi Telepon' ? (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 py-6 px-4 text-center text-blue-900">
                    <Phone className="w-5 h-5 text-[#145DA0] mx-auto mb-1.5" />
                    <span className="text-[11px] font-semibold block">
                      Konfirmasi Melalui Telepon — foto dokumentasi lapangan &amp; GPS tidak diperlukan
                    </span>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-8 px-4 text-center text-slate-400">
                    <Camera className="w-6 h-6 text-slate-300 mx-auto mb-1" />
                    <span className="text-[11px] font-medium block">Tidak ada foto dokumentasi</span>
                  </div>
                )}
              </div>

              {/* Foto Surat Rujukan (jika ada) */}
              {suratRujukanPhoto && (
                <div className="bg-white border border-violet-200 rounded-2xl p-4 space-y-2.5">
                  <span className="text-[11px] font-bold text-violet-800 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-violet-600" />
                    <span>Foto Surat Rujukan</span>
                  </span>
                  <div
                    onClick={() => {
                      setZoomedPhotoUrl(suratRujukanPhoto);
                      setPhotoZoom(true);
                    }}
                    className="cursor-pointer rounded-xl border border-violet-200 overflow-hidden group relative shadow-2xs hover:shadow-md transition-shadow"
                  >
                    <AuthenticatedImage
                      src={suratRujukanPhoto}
                      fallbackSrc={cachedSuratRujukan}
                      alt="Foto Surat Rujukan"
                      className="w-full h-44 object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 flex items-center justify-center transition-colors">
                      <span className="bg-black/75 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity">
                        Klik untuk Perbesar
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Foto Surat Keterangan Kematian (jika ada) */}
              {suratKematianPhoto && (
                <div className="bg-white border border-red-200 rounded-2xl p-4 space-y-2.5">
                  <span className="text-[11px] font-bold text-red-800 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-red-600" />
                    <span>Foto Surat Keterangan Kematian</span>
                  </span>
                  <div
                    onClick={() => {
                      setZoomedPhotoUrl(suratKematianPhoto);
                      setPhotoZoom(true);
                    }}
                    className="cursor-pointer rounded-xl border border-red-200 overflow-hidden group relative shadow-2xs hover:shadow-md transition-shadow"
                  >
                    <AuthenticatedImage
                      src={suratKematianPhoto}
                      fallbackSrc={cachedSuratKematian}
                      alt="Foto Surat Keterangan Kematian"
                      className="w-full h-44 object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 flex items-center justify-center transition-colors">
                      <span className="bg-black/75 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity">
                        Klik untuk Perbesar
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Koordinat GPS */}
              {isValidCoordPair(activity.latitude ?? activity.lat_petugas, activity.longitude ?? activity.lng_petugas) && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5 text-[#145DA0]" />
                      <span>Lokasi GPS Tervalidasi</span>
                    </span>
                    <a
                      href={`https://www.google.com/maps?q=${activity.latitude ?? activity.lat_petugas},${activity.longitude ?? activity.lng_petugas}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#145DA0] hover:underline"
                    >
                      <span>Buka Maps</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 text-[11px] space-y-1.5">
                    <div className="font-mono text-slate-800 flex items-center justify-between">
                      <span className="text-slate-400 font-sans">Koordinat:</span>
                      <strong>{activity.latitude ?? activity.lat_petugas}, {activity.longitude ?? activity.lng_petugas}</strong>
                    </div>
                    {((activity.jarak_dari_rs_meter !== null && activity.jarak_dari_rs_meter !== undefined) ||
                      (activity.jarakDariRsMeter !== null && activity.jarakDariRsMeter !== undefined)) && (
                      <div className="pt-1 border-t border-slate-200/70">
                        {((activity.jarak_dari_rs_meter ?? activity.jarakDariRsMeter) > (victim?.hospital_radius || 200) || activity.is_outside_hospital_radius) ? (
                          <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 font-bold text-[10px] flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                            <span>Di Luar Radius RS ({activity.jarak_dari_rs_meter ?? activity.jarakDariRsMeter} m)</span>
                          </p>
                        ) : (
                          <p className="text-emerald-700 font-bold flex items-center gap-1.5 text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                            <span>Jarak ke RS: {activity.jarak_dari_rs_meter ?? activity.jarakDariRsMeter} m (Dalam Radius)</span>
                          </p>
                        )}
                      </div>
                    )}
                    <p className="text-[10px] text-slate-400">
                      Akurasi Lokasi: ±{activity.akurasi_lokasi_meter || activity.akurasiLokasi || 10} meter
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Zoom Foto */}
        {photoZoom && photoToDisplay && (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-xs"
            onClick={() => setPhotoZoom(false)}
          >
            <div
              className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Pratinjau Foto Dokumentasi Kunjungan
                </span>
                <button
                  type="button"
                  onClick={() => setPhotoZoom(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 bg-slate-900 flex items-center justify-center min-h-[300px]">
                <AuthenticatedImage
                  src={zoomedPhotoUrl || photoToDisplay}
                  alt="Foto Kunjungan Penuh"
                  className="max-h-[75vh] w-auto object-contain rounded"
                />
              </div>
            </div>
          </div>
        )}

        {/* Footer: Read-only Close Button Only */}
        <div className="flex items-center justify-end pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            Tutup Pratinjau
          </button>
        </div>
      </div>
    </Modal>
  );
}

