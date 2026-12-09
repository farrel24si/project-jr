import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storageService';
import ModalDetailKunjunganReadOnly from '../../components/petugas/ModalDetailKunjunganReadOnly';
import SortableHeader from '../../components/common/SortableHeader';
import { getOfficerInitials } from '../../components/OfficerAvatar';
import { formatDateIndo, formatTimeIndo, parseDateSafe } from '../../utils/dateUtils';
import { isSameHospital } from '../../utils/referralUtils';
import {
  History,
  Search,
  Calendar,
  Building2,
  CheckCircle2,
  Activity,
  Eye,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Users,
  User,
  TrendingUp
} from 'lucide-react';

function formatDateShort(dateStr) {
  return formatDateIndo(dateStr);
}

const PAGE_SIZE = 10;

export default function PetugasHistoryPage() {
  const { currentUser } = useAuth();
  const officerId = currentUser?.profile?.id || 'PET-01';

  const [victims, setVictims] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [filterHospital, setFilterHospital] = useState('ALL');
  const [filterCondition, setFilterCondition] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });

  const handleSort = (key) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        if (prev.direction === 'asc') return { key, direction: 'desc' };
        return { key: null, direction: 'asc' };
      }
      return { key, direction: 'asc' };
    });
    setCurrentPage(1);
  };

  const [selectedVisitForDetail, setSelectedVisitForDetail] = useState(null);

  const loadData = () => {
    const activeOfficerIdent = officerId || currentUser?.profile?.id || currentUser?.profile?.backendOfficerId || currentUser?.profile?.nama;
    const myVictims = storageService.getOfficerVictimsForPortal(activeOfficerIdent);
    setVictims(myVictims);
  };

  useEffect(() => {
    storageService.syncWithBackend(true).catch(() => {});
    loadData();
    window.addEventListener('jr_victims_updated', loadData);
    return () => window.removeEventListener('jr_victims_updated', loadData);
  }, [officerId]);

  // Ekstraksi komprehensif seluruh riwayat kunjungan & pemantauan yang telah selesai dilaksanakan
  const allActivities = useMemo(() => {
    const list = [];
    const seen = new Set();

    const pushActivity = (v, item, rawDate, fallbackKey, defaultJenis) => {
      if (!item || item.statusKunjungan === 'Menunggu' || !rawDate) return;
      const parsedDate = parseDateSafe(rawDate);
      if (!parsedDate) return;
      const uniqueKey = item.id || fallbackKey;
      if (seen.has(uniqueKey)) return;
      seen.add(uniqueKey);
      list.push({
        ...item,
        id: uniqueKey,
        rawDate: parsedDate,
        jenisAktivitas: defaultJenis,
        victimId: v.id,
        korbanNama: v.nama,
        nik: v.nik,
        nomorLaporan: v.nomorLaporan,
        rumahSakit: item.rumahSakit || v.rumahSakit,
        kondisiKorban: item.kondisiKorban || item.kondisi || v.kondisiTerakhir
      });
    };

    victims.forEach((v) => {
      if (v.kunjunganPertama) {
        const kp = v.kunjunganPertama;
        const kpDate = kp.waktuAktualKunjungan || kp.tanggalKunjungan || kp.waktuFoto || v.tanggalKunjunganTerakhir || kp.tanggal;
        pushActivity(v, kp, kpDate, `${v.id}-kp-${kpDate}`, 'Kunjungan Pertama');
      }

      if (Array.isArray(v.riwayatAktivitas)) {
        v.riwayatAktivitas.forEach((act) => {
          const d = act?.waktuAktualKunjungan || act?.tanggalKunjungan || act?.tanggal || act?.waktuFoto;
          pushActivity(v, act, d, `${v.id}-${d}`, act?.jenisAktivitas || 'Kunjungan Pemantauan');
        });
      }

      if (Array.isArray(v.riwayatKunjungan)) {
        v.riwayatKunjungan.forEach((vis, idx) => {
          const d = vis?.waktuAktualKunjungan || vis?.tanggalKunjungan || vis?.tanggal;
          pushActivity(v, vis, d, `${v.id}-vis-${d}`, vis?.jenisAktivitas || (idx === 0 ? 'Kunjungan Pertama' : 'Kunjungan Pemantauan'));
        });
      }

      if (Array.isArray(v.riwayatPemantauan)) {
        v.riwayatPemantauan.forEach((mon) => {
          const d = mon?.waktuAktualKunjungan || mon?.tanggal;
          pushActivity(v, mon, d, `${v.id}-mon-${d}`, mon?.jenisAktivitas || 'Pemantauan Berkala');
        });
      }
    });

    list.sort((a, b) => b.rawDate.getTime() - a.rawDate.getTime());
    return list;
  }, [victims]);

  // Hitung metrik ringkasan riwayat
  const historyMetrics = useMemo(() => {
    let firstVisits = 0;
    let monitoringVisits = 0;
    let finishedPatients = 0;

    allActivities.forEach((act) => {
      if (act.jenisAktivitas === 'Kunjungan Pertama') firstVisits++;
      else monitoringVisits++;

      const cond = act.kondisiKorban || '';
      if (['Sudah Pulang', 'Pulang', 'Selesai'].includes(cond)) finishedPatients++;
    });

    return {
      total: allActivities.length,
      firstVisits,
      monitoringVisits,
      finishedPatients
    };
  }, [allActivities]);

  const hospitals = useMemo(() => {
    const prof = currentUser?.profile || {};
    let assigned = [];
    if (Array.isArray(prof.plottingRs) && prof.plottingRs.length > 0) {
      assigned = prof.plottingRs;
    } else if (Array.isArray(prof.hospitals) && prof.hospitals.length > 0) {
      assigned = prof.hospitals.map((h) => h?.nama_rs || h).filter(Boolean);
    } else {
      const storedOfficer = storageService.getOfficerById(prof?.id || prof?.backendOfficerId || officerId);
      if (Array.isArray(storedOfficer?.plottingRs) && storedOfficer.plottingRs.length > 0) {
        assigned = storedOfficer.plottingRs;
      } else if (Array.isArray(storedOfficer?.hospitals) && storedOfficer.hospitals.length > 0) {
        assigned = storedOfficer.hospitals.map((h) => h?.nama_rs || h).filter(Boolean);
      }
    }
    const cleanAssigned = Array.from(new Set(assigned.map((h) => String(h || '').trim()).filter(Boolean)));
    if (cleanAssigned.length > 0) {
      return cleanAssigned.sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
    }
    return Array.from(new Set(allActivities.map((a) => a.rumahSakit).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
  }, [allActivities, currentUser, officerId]);

  const filtered = useMemo(() => {
    return allActivities.filter((act) => {
      const matchSearch =
        act.korbanNama?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        act.rumahSakit?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        act.nik?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (act.nomorLaporan && act.nomorLaporan.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (act.hasilKomunikasi && act.hasilKomunikasi.toLowerCase().includes(searchTerm.toLowerCase()));

      if (!matchSearch) return false;

      if (filterHospital !== 'ALL' && !isSameHospital(act.rumahSakit, filterHospital)) return false;

      if (filterType !== 'ALL') {
        if (filterType === 'Kunjungan Pertama') {
          if (act.jenisAktivitas !== 'Kunjungan Pertama') return false;
        } else if (filterType === 'Pemantauan') {
          if (act.jenisAktivitas === 'Kunjungan Pertama') return false;
        }
      }

      if (filterCondition !== 'ALL') {
        const cond = act.kondisiKorban || '';
        const condLow = cond.toLowerCase();
        if (filterCondition === 'Selesai' && !['sudah pulang', 'pulang', 'selesai'].includes(condLow)) return false;
        if (filterCondition === 'Masih Dirawat' && !['masih dirawat', 'sedang dirawat', 'rawat inap', 'rawat lanjutan', 'luka ringan', 'luka berat', 'belum dapat dikonfirmasi'].includes(condLow)) return false;
        if (filterCondition === 'Dirujuk' && !cond.startsWith('Dirujuk')) return false;
        if (filterCondition === 'Meninggal Dunia' && !cond.includes('Meninggal')) return false;
      }

      return true;
    }).sort((a, b) => {
      if (!sortConfig.key) return 0;
      const dir = sortConfig.direction === 'asc' ? 1 : -1;
      switch (sortConfig.key) {
        case 'korban':
          return dir * (a.korbanNama || '').localeCompare(b.korbanNama || '', 'id', { sensitivity: 'base' });
        case 'rumahSakit':
          return dir * (a.rumahSakit || '').localeCompare(b.rumahSakit || '', 'id', { sensitivity: 'base' });
        case 'tanggal': {
          const tA = new Date(a.waktuAktualKunjungan || a.tanggal || a.rawDate || 0).getTime();
          const tB = new Date(b.waktuAktualKunjungan || b.tanggal || b.rawDate || 0).getTime();
          return dir * (tA - tB);
        }
        case 'jenis':
          return dir * (a.jenisAktivitas || '').localeCompare(b.jenisAktivitas || '', 'id', { sensitivity: 'base' });
        case 'kondisi':
          return dir * (a.kondisiKorban || '').localeCompare(b.kondisiKorban || '', 'id', { sensitivity: 'base' });
        default:
          return 0;
      }
    });
  }, [allActivities, searchTerm, filterType, filterHospital, filterCondition, sortConfig]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, currentPage]);

  const renderConditionPill = (kondisi) => {
    if (kondisi === 'Sudah Pulang' || kondisi === 'Pulang' || kondisi === 'Selesai') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
          <span>Sudah Pulang</span>
        </span>
      );
    }
    if (typeof kondisi === 'string' && kondisi.startsWith('Dirujuk')) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
          <span>Dirujuk</span>
        </span>
      );
    }
    if (kondisi === 'Meninggal Dunia' || kondisi === 'Meninggal') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
          <span>Meninggal Dunia</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-[#145DA0] border border-blue-200/80 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[#145DA0]"></span>
        <span>{kondisi || 'Masih Dirawat'}</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* ── 1. PAGE HEADER ── */}
      <div>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">
          Riwayat Kunjungan
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Telusuri kunjungan yang telah selesai • Total {allActivities.length} kunjungan tercatat
        </p>
      </div>

      {/* ── 2. SUMMARY KPI STAT CARDS (IKON KIRI, ANGKA KANAN) ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-sky-50 text-[#145DA0] flex items-center justify-center border border-sky-100 shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-medium text-slate-500 block truncate">Total Kunjungan</span>
            <span className="text-2xl font-black tracking-tight text-slate-900 block leading-tight mt-0.5">
              {historyMetrics.total}
            </span>
            <span className="text-[11px] text-slate-400 block mt-0.5">Hanya kunjungan selesai</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-blue-50 text-[#145DA0] flex items-center justify-center border border-blue-100 shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-medium text-slate-500 block truncate">Kunjungan Pertama</span>
            <span className="text-2xl font-black tracking-tight text-slate-900 block leading-tight mt-0.5">
              {historyMetrics.firstVisits}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-100 shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-medium text-slate-500 block truncate">Pemantauan Berkala</span>
            <span className="text-2xl font-black tracking-tight text-slate-900 block leading-tight mt-0.5">
              {historyMetrics.monitoringVisits}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-100 shrink-0">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-medium text-slate-500 block truncate">Selesai</span>
            <span className="text-2xl font-black tracking-tight text-slate-900 block leading-tight mt-0.5">
              {historyMetrics.finishedPatients}
            </span>
          </div>
        </div>
      </div>

      {/* ── 3 & 4. FILTER BAR + TABEL UTAMA RIWAYAT KUNJUNGAN DALAM SATU KARTU ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
        {/* FILTER BAR */}
        <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Cari nama korban..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-[#145DA0] transition-colors"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap lg:flex-nowrap items-center gap-2">
            <select
              value={filterType}
              onChange={(e) => {
                setFilterType(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-[#145DA0] cursor-pointer"
            >
              <option value="ALL">Semua jenis kunjungan</option>
              <option value="Kunjungan Pertama">Kunjungan Pertama</option>
              <option value="Pemantauan">Pemantauan Berkala</option>
            </select>

            <select
              value={filterHospital}
              onChange={(e) => {
                setFilterHospital(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-[#145DA0] cursor-pointer max-w-[190px]"
            >
              <option value="ALL">Semua rumah sakit</option>
              {hospitals.map((rs) => (
                <option key={rs} value={rs}>{rs}</option>
              ))}
            </select>

            <select
              value={filterCondition}
              onChange={(e) => {
                setFilterCondition(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-[#145DA0] cursor-pointer"
            >
              <option value="ALL">Semua status</option>
              <option value="Masih Dirawat">Masih Dirawat</option>
              <option value="Selesai">Sudah Pulang</option>
              <option value="Dirujuk">Dirujuk</option>
              <option value="Meninggal Dunia">Meninggal Dunia</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setFilterType('ALL');
                setFilterHospital('ALL');
                setFilterCondition('ALL');
                setCurrentPage(1);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer shrink-0"
              title="Reset Filter"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* DESKTOP TABLE VIEW */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <th className="py-3 px-3 w-11 text-center">NO.</th>
                <SortableHeader label="KORBAN / ID BERKAS" sortKey="korban" currentSortKey={sortConfig.key} currentSortDirection={sortConfig.direction} onSort={handleSort} />
                <SortableHeader label="RUMAH SAKIT" sortKey="rumahSakit" currentSortKey={sortConfig.key} currentSortDirection={sortConfig.direction} onSort={handleSort} />
                <SortableHeader label="KUNJUNGAN TERAKHIR" sortKey="tanggal" currentSortKey={sortConfig.key} currentSortDirection={sortConfig.direction} onSort={handleSort} align="center" />
                <SortableHeader label="JENIS KUNJUNGAN" sortKey="jenis" currentSortKey={sortConfig.key} currentSortDirection={sortConfig.direction} onSort={handleSort} align="center" />
                <SortableHeader label="STATUS KORBAN" sortKey="kondisi" currentSortKey={sortConfig.key} currentSortDirection={sortConfig.direction} onSort={handleSort} align="center" />
                <th className="py-3 px-3 text-center">AKSI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-slate-400">
                    <History className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600">Tidak ada riwayat kunjungan yang sesuai dengan filter.</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Kunjungan yang telah Anda laksanakan akan otomatis tercatat di sini.</p>
                  </td>
                </tr>
              ) : (
                paginated.map((act, idx) => {
                  const number = String((currentPage - 1) * PAGE_SIZE + idx + 1).padStart(2, '0');
                  const isFirstVisit = act.jenisAktivitas === 'Kunjungan Pertama';
                  const shortTypeLabel =
                    act.jenisAktivitas === 'Aktivasi Pemantauan Kembali (Rawat Lanjutan)'
                      ? 'Rawat Lanjutan'
                      : act.jenisAktivitas || 'Kunjungan';

                  return (
                    <tr key={act.id || idx} className="hover:bg-slate-50/70 transition-colors">
                      {/* NO. */}
                      <td className="py-3 px-3 font-mono text-slate-400 text-center font-medium">
                        {number}
                      </td>

                      {/* KORBAN / ID BERKAS */}
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-blue-50 text-[#145DA0] font-bold text-[11px] flex items-center justify-center shrink-0 border border-blue-100">
                            {getOfficerInitials(act.korbanNama)}
                          </div>
                          <div className="min-w-0">
                            <Link
                              to={`/petugas/korban/${act.victimId}`}
                              className="font-bold text-slate-900 hover:text-[#145DA0] hover:underline block text-xs truncate max-w-[165px]"
                            >
                              {act.korbanNama}
                            </Link>
                            <span className="text-[10px] text-slate-400 font-mono font-normal block">
                              {act.nomorLaporan ? act.nomorLaporan : (act.nik ? `NIK: ${act.nik}` : `ID: ${act.victimId}`)}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* RUMAH SAKIT */}
                      <td className="py-3 px-3 text-slate-700 font-medium">
                        <div className="flex items-center gap-1.5 max-w-[200px]">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="leading-snug">{act.rumahSakit}</span>
                        </div>
                      </td>

                      {/* KUNJUNGAN TERAKHIR */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span className="font-semibold text-slate-800 block text-xs">
                          {formatDateShort(act.waktuAktualKunjungan || act.tanggal || act.rawDate)}
                        </span>
                        <span className="text-[10px] text-slate-400 font-medium block">
                          {formatTimeIndo(act.waktuAktualKunjungan || act.tanggal || act.rawDate)}
                        </span>
                      </td>

                      {/* JENIS KUNJUNGAN */}
                      <td className="py-3 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                              isFirstVisit
                                ? 'bg-sky-50 text-[#145DA0] border-sky-200/80'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${isFirstVisit ? 'bg-[#145DA0]' : 'bg-emerald-500'}`} />
                            <span>{shortTypeLabel}</span>
                          </span>
                          {act.metodePemantauan && (
                            <span className="text-[10px] text-slate-400 font-medium">
                              {act.metodePemantauan}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* STATUS KORBAN */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {renderConditionPill(act.kondisiKorban)}
                      </td>

                      {/* AKSI */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedVisitForDetail(act)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                          title="Lihat Bukti & Detail Kunjungan"
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-500" />
                          <span>Detail</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* MOBILE CARD VIEW (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {paginated.length === 0 ? (
            <div className="p-8 text-center text-slate-400">
              <p className="font-semibold text-slate-600 text-xs">Tidak ada riwayat kunjungan yang sesuai.</p>
            </div>
          ) : (
            paginated.map((act, idx) => {
              const number = String((currentPage - 1) * PAGE_SIZE + idx + 1).padStart(2, '0');
              const isFirstVisit = act.jenisAktivitas === 'Kunjungan Pertama';

              return (
                <div key={act.id || idx} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-blue-50 text-[#145DA0] font-bold text-xs flex items-center justify-center shrink-0 border border-blue-100">
                        <User className="w-4 h-4 text-[#145DA0]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-mono text-slate-400 font-bold">#{number}</span>
                          <Link
                            to={`/petugas/korban/${act.victimId}`}
                            className="font-bold text-slate-900 text-xs hover:text-[#145DA0] truncate block"
                          >
                            {act.korbanNama}
                          </Link>
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono block">
                          {act.nomorLaporan || (act.nik ? `NIK: ${act.nik}` : `ID: ${act.victimId}`)}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0">
                      {renderConditionPill(act.kondisiKorban)}
                    </div>
                  </div>

                  {/* Faskes, Waktu & Jenis */}
                  <div className="bg-slate-50 rounded-xl p-2.5 text-[11px] text-slate-600 space-y-1.5 border border-slate-100">
                    <div className="flex items-center gap-1.5 font-medium text-slate-800">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{act.rumahSakit}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        <span>{formatDateShort(act.waktuAktualKunjungan || act.tanggal || act.rawDate)}, {formatTimeIndo(act.waktuAktualKunjungan || act.tanggal || act.rawDate)}</span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          isFirstVisit
                            ? 'bg-blue-50 text-[#145DA0] border-blue-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {act.jenisAktivitas || 'Kunjungan'}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedVisitForDetail(act)}
                      className="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-slate-500" />
                      <span>Bukti Kunjungan</span>
                    </button>
                    <Link
                      to={`/petugas/korban/${act.victimId}`}
                      className="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center gap-1"
                    >
                      <span>Detail Korban</span>
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div className="p-3.5 border-t border-slate-200/90 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 bg-slate-50/50">
            <div>
              Menampilkan{' '}
              <span className="font-semibold text-slate-700">
                {(currentPage - 1) * PAGE_SIZE + 1}
              </span>{' '}
              sampai{' '}
              <span className="font-semibold text-slate-700">
                {Math.min(currentPage * PAGE_SIZE, filtered.length)}
              </span>{' '}
              dari <span className="font-semibold text-slate-700">{filtered.length}</span> kunjungan
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-white text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <span className="px-3 py-1 font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg">
                Halaman {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-white text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal Detail Kunjungan Read-Only */}
      {selectedVisitForDetail && (
        <ModalDetailKunjunganReadOnly
          isOpen={!!selectedVisitForDetail}
          onClose={() => setSelectedVisitForDetail(null)}
          activity={selectedVisitForDetail}
          victim={victims.find((v) => v.id === selectedVisitForDetail.victimId)}
        />
      )}
    </div>
  );
}
