import { useState, useEffect, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import OfficerAvatar from '../../components/OfficerAvatar';
import {
  Users,
  CheckCircle2,
  Clock,
  Search,
  ChevronRight,
  ChevronLeft,
  RotateCcw,
  Eye,
  MapPin,
  TrendingUp,
  FileText,
  Building2,
  BarChart3,
  Award,
  Activity,
  X,
  ShieldCheck,
  ExternalLink,
  User
} from 'lucide-react';
import {
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  LabelList,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';
import { storageService } from '../../services/storageService';
import {
  calculateFirstVisitSla,
  calculateMonitoringSla,
  evaluateOfficerKpi
} from '../../services/slaService';
import { isVictimFinished, isActualPhysicalVisit } from '../../utils/monitoringStatus';
import AuthenticatedImage from '../../components/common/AuthenticatedImage';
import SortableHeader from '../../components/common/SortableHeader';
import KabagReportPage from './KabagReportPage';
import { getReferralPerspectiveInfo } from '../../utils/referralUtils';
import { getRealVisitPhoto } from '../../utils/realPhotos';
import { formatDateIndo as formatDate, formatDateTimeIndo as formatDateTime, parseDateSafe } from '../../utils/dateUtils';

export default function KabagOfficerPerformance() {
  const [searchParams, setSearchParams] = useSearchParams();

  // ── TAB STATE ('ringkasan' | 'detail' | 'laporan') ──
  const activeTab = searchParams.get('tab') || 'ringkasan';
  const paramOfficerId = searchParams.get('officerId');

  const setTab = (newTab, extraParams = {}) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', newTab);
    Object.entries(extraParams).forEach(([k, v]) => {
      if (v) params.set(k, v);
      else params.delete(k);
    });
    setSearchParams(params);
  };

  // ── SHARED DATA ──
  const [victims, setVictims] = useState([]);
  const [officers, setOfficers] = useState([]);

  const filterValidOfficers = (list) => {
    return (list || []).filter((o) => Boolean((o.nama || '').trim()));
  };

  const loadData = () => {
    setVictims(storageService.getVictims());
    setOfficers(filterValidOfficers(storageService.getOfficers()));
  };

  useEffect(() => {
    storageService.syncWithBackend(true).catch(() => {});
    loadData();
    window.addEventListener('jr_victims_updated', loadData);
    window.addEventListener('jr_officers_updated', loadData);
    return () => {
      window.removeEventListener('jr_victims_updated', loadData);
      window.removeEventListener('jr_officers_updated', loadData);
    };
  }, []);

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 1: RINGKASAN KINERJA (KPI, SLA, RANKING, GRAFIK PERBANDINGAN)
  // ══════════════════════════════════════════════════════════════════════════
  const currentYearNum = new Date().getFullYear();
  const currentMonthNum = new Date().getMonth();

  const [periodFilter, setPeriodFilter] = useState('THIS_YEAR');
  const [selectedYear] = useState(() => String(currentYearNum));
  const [officerSearch, setOfficerSearch] = useState('');
  const [sortField] = useState('ketepatan');
  const [sortDirection] = useState('desc');
  const [rankingPage, setRankingPage] = useState(1);
  const rankingPageSize = 5;

  const periodFilteredVictims = useMemo(() => {
    if (periodFilter === 'ALL') return victims;

    return victims.filter((v) => {
      const datesToCheck = [
        v.tanggalInformasiDiterima,
        v.tanggalKecelakaan,
        ...(v.riwayatAktivitas || []).map((a) => a.tanggalKunjungan || a.tanggal || a.waktuSelesai)
      ].filter(Boolean);

      if (datesToCheck.length === 0) return true;

      return datesToCheck.some((dateStr) => {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return false;
        const y = String(d.getFullYear());
        const m = d.getMonth();

        if (periodFilter === 'THIS_YEAR') return y === selectedYear;
        if (periodFilter === 'THIS_MONTH') {
          const now = new Date();
          return y === selectedYear && m === now.getMonth();
        }
        if (periodFilter === 'LAST_MONTH') {
          const now = new Date();
          const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          return d.getFullYear() === lastMonthDate.getFullYear() && m === lastMonthDate.getMonth();
        }
        return true;
      });
    });
  }, [victims, periodFilter, selectedYear]);

  // Evaluasi kinerja tiap petugas
  const evaluatedOfficers = useMemo(() => {
    return officers.map((officer) => {
      const assignedVictims = periodFilteredVictims.filter((v) => {
        const isCurrent =
          String(v.petugasId) === String(officer.id) ||
          v.namaPetugas === officer.nama ||
          v.petugasNama === officer.nama ||
          (Array.isArray(officer.plottingRs) &&
            officer.plottingRs.some((rs) =>
              (v.rumahSakit || '').toLowerCase().includes(rs.toLowerCase())
            ));

        const isOrigin =
          (v.petugasAsalId && String(v.petugasAsalId) === String(officer.id)) ||
          (v.petugasAsalNama && v.petugasAsalNama.toLowerCase() === (officer.nama || '').toLowerCase()) ||
          (Array.isArray(officer.plottingRs) && v.rumahSakitAsal &&
            officer.plottingRs.some((rs) =>
              (v.rumahSakitAsal || '').toLowerCase().includes(rs.toLowerCase())
            ));

        const hasOfficerVisit = Array.isArray(v.riwayatAktivitas) && v.riwayatAktivitas.some(
          (a) => (a.petugasId && String(a.petugasId) === String(officer.id)) ||
                 (a.petugasNama && a.petugasNama.toLowerCase() === (officer.nama || '').toLowerCase())
        );

        return isCurrent || isOrigin || hasOfficerVisit;
      });

      const kpi = evaluateOfficerKpi(assignedVictims, new Date(), 95, 30, officer);

      return {
        ...officer,
        jumlahKorbanDitangani: assignedVictims.length,
        totalAktivitas: kpi.totalKunjungan,
        tepatWaktu: kpi.kunjunganTepat,
        terlambat: kpi.kunjunganTerlambat,
        isZeroCase: kpi.isZeroCase,
        persentaseKetepatan: kpi.slaKunjungan,
        persentaseSlaPasien: kpi.slaPasien,
        skorAkhir: kpi.skorAkhir,
        skorAkhirLabel: kpi.skorAkhir !== null ? `${kpi.skorAkhir} Poin` : 'N/A'
      };
    });
  }, [officers, periodFilteredVictims]);

  // Ringkasan KPI Tab 1
  const tab1Summary = useMemo(() => {
    const totalKorban = periodFilteredVictims.length;
    let totalKunjungan = 0;
    let totalTepat = 0;
    let totalTerlambat = 0;

    evaluatedOfficers.forEach((o) => {
      totalKunjungan += o.totalAktivitas;
      totalTepat += o.tepatWaktu;
      totalTerlambat += o.terlambat;
    });

    const validPctList = evaluatedOfficers
      .map((o) => o.persentaseKetepatan)
      .filter((p) => p !== null && !isNaN(p));
    const avgSla = validPctList.length > 0
      ? Math.round(validPctList.reduce((acc, curr) => acc + curr, 0) / validPctList.length)
      : null;

    return { totalKorban, totalKunjungan, totalTepat, totalTerlambat, avgSla };
  }, [periodFilteredVictims, evaluatedOfficers]);

  // Ranking & Sorting Tab 1
  const rankedOfficers = useMemo(() => {
    let list = [...evaluatedOfficers];

    if (officerSearch.trim()) {
      const q = officerSearch.toLowerCase();
      list = list.filter((o) =>
        (o.nama || '').toLowerCase().includes(q) ||
        (o.nip || '').toLowerCase().includes(q) ||
        (o.wilayah || '').toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => {
      let valA, valB;
      if (sortField === 'nama') {
        valA = a.nama.toLowerCase();
        valB = b.nama.toLowerCase();
        return sortDirection === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (sortField === 'korban') {
        valA = a.jumlahKorbanDitangani;
        valB = b.jumlahKorbanDitangani;
      } else if (sortField === 'terlambat') {
        valA = a.terlambat;
        valB = b.terlambat;
      } else {
        // 'ketepatan' (Prioritaskan kepatuhan SLA, minim keterlambatan, dan ketepatan kunjungan)
        valA = a.persentaseKetepatan === null ? -1 : a.persentaseKetepatan;
        valB = b.persentaseKetepatan === null ? -1 : b.persentaseKetepatan;
        if (valA === valB) {
          if (a.terlambat !== b.terlambat) {
            return sortDirection === 'asc' ? b.terlambat - a.terlambat : a.terlambat - b.terlambat;
          }
          return sortDirection === 'asc' ? a.tepatWaktu - b.tepatWaktu : b.tepatWaktu - a.tepatWaktu;
        }
      }
      return sortDirection === 'asc' ? valA - valB : valB - valA;
    });

    return list;
  }, [evaluatedOfficers, officerSearch, sortField, sortDirection]);

  // Pagination Tab 1
  const paginatedRanking = useMemo(() => {
    const start = (rankingPage - 1) * rankingPageSize;
    return rankedOfficers.slice(start, start + rankingPageSize);
  }, [rankedOfficers, rankingPage]);
  const totalRankingPages = Math.ceil(rankedOfficers.length / rankingPageSize) || 1;

  // Data Perbandingan Grafik Tab 1
  const comparisonChartData = useMemo(() => {
    return evaluatedOfficers.map((o) => ({
      id: o.id,
      nama: o.nama.split(' ')[0],
      fullName: o.nama,
      korban: o.jumlahKorbanDitangani,
      tepat: o.tepatWaktu,
      terlambat: o.terlambat,
      sla: o.persentaseKetepatan || 0
    }));
  }, [evaluatedOfficers]);

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 2: DETAIL KINERJA (PILIH PETUGAS, 4 CARDS, GRAFIK BULANAN, TABEL KORBAN UNIK, MODAL)
  // ══════════════════════════════════════════════════════════════════════════
  const [selectedDetailOfficerId, setSelectedDetailOfficerId] = useState(() => {
    return paramOfficerId || (officers[0]?.id || '');
  });
  const [detailSortConfig, setDetailSortConfig] = useState({ key: null, direction: 'asc' });

  const handleDetailSort = (key) => {
    setDetailSortConfig((prev) => {
      if (prev.key === key) {
        if (prev.direction === 'asc') return { key, direction: 'desc' };
        return { key: null, direction: 'asc' };
      }
      return { key, direction: 'asc' };
    });
  };

  // Sinkronkan jika paramOfficerId berubah di URL
  useEffect(() => {
    if (paramOfficerId) {
      setSelectedDetailOfficerId(paramOfficerId);
    } else if (!selectedDetailOfficerId && officers.length > 0) {
      setSelectedDetailOfficerId(officers[0].id);
    }
  }, [paramOfficerId, officers]);

  const activeOfficer = useMemo(() => {
    return officers.find((o) => String(o.id) === String(selectedDetailOfficerId)) || officers[0] || null;
  }, [officers, selectedDetailOfficerId]);

  // Filter Korban milik Petugas Aktif
  const activeOfficerVictims = useMemo(() => {
    if (!activeOfficer) return [];
    return periodFilteredVictims.filter((v) => {
      const isCurrent =
        String(v.petugasId) === String(activeOfficer.id) ||
        v.namaPetugas === activeOfficer.nama ||
        v.petugasNama === activeOfficer.nama ||
        (Array.isArray(activeOfficer.plottingRs) &&
          activeOfficer.plottingRs.some((rs) =>
            (v.rumahSakit || '').toLowerCase().includes(rs.toLowerCase())
          ));

      const isOrigin =
        (v.petugasAsalId && String(v.petugasAsalId) === String(activeOfficer.id)) ||
        (v.petugasAsalNama && v.petugasAsalNama.toLowerCase() === (activeOfficer.nama || '').toLowerCase()) ||
        (Array.isArray(activeOfficer.plottingRs) && v.rumahSakitAsal &&
          activeOfficer.plottingRs.some((rs) =>
            (v.rumahSakitAsal || '').toLowerCase().includes(rs.toLowerCase())
          ));

      const hasOfficerVisit = Array.isArray(v.riwayatAktivitas) && v.riwayatAktivitas.some(
        (a) => (a.petugasId && String(a.petugasId) === String(activeOfficer.id)) ||
               (a.petugasNama && a.petugasNama.toLowerCase() === (activeOfficer.nama || '').toLowerCase())
      );

      return isCurrent || isOrigin || hasOfficerVisit;
    });
  }, [activeOfficer, periodFilteredVictims]);

  // 4 Cards KPI Petugas Aktif (Sinkron 100% dengan Tab 1 & Dashboard)
  const activeOfficerMetrics = useMemo(() => {
    if (!activeOfficer) return { totalKunjungan: 0, kunjunganTepat: 0, kunjunganTerlambat: 0, kepatuhanSla: null };
    const found = evaluatedOfficers.find((o) => String(o.id) === String(activeOfficer.id));
    if (found) {
      return {
        totalKunjungan: found.totalAktivitas,
        kunjunganTepat: found.tepatWaktu,
        kunjunganTerlambat: found.terlambat,
        kepatuhanSla: found.persentaseKetepatan
      };
    }
    const kpi = evaluateOfficerKpi(activeOfficerVictims, new Date(), 95, 30, activeOfficer);
    return {
      totalKunjungan: kpi.totalKunjungan,
      kunjunganTepat: kpi.kunjunganTepat,
      kunjunganTerlambat: kpi.kunjunganTerlambat,
      kepatuhanSla: kpi.slaKunjungan
    };
  }, [activeOfficer, evaluatedOfficers, activeOfficerVictims]);

  // Grafik Kunjungan Bulanan Petugas Aktif
  const activeOfficerChartData = useMemo(() => {
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
    ];
    const data = months.map((m) => ({ bulan: m, tepat: 0, terlambat: 0 }));

    const officerIdStr = activeOfficer ? String(activeOfficer.id || activeOfficer.backendOfficerId || activeOfficer.backendId || '') : '';
    const officerNameLow = activeOfficer ? (activeOfficer.nama || '').toLowerCase().trim() : '';
    const officerPlots = activeOfficer && Array.isArray(activeOfficer.plottingRs)
      ? activeOfficer.plottingRs.map((r) => (r || '').toLowerCase().trim())
      : [];

    const isVisitByActiveOfficer = (visit, defaultHospital) => {
      if (!activeOfficer) return true;
      if (visit.petugasId && String(visit.petugasId) === officerIdStr) return true;
      if (visit.petugasNama && visit.petugasNama.toLowerCase().trim() === officerNameLow) return true;
      const vHosp = (visit.rumahSakit || defaultHospital || '').toLowerCase().trim();
      if (vHosp && officerPlots.some((p) => p === vHosp || (vHosp.length >= 4 && (p.includes(vHosp) || vHosp.includes(p))))) {
        return true;
      }
      return false;
    };

    const seenKeys = new Set();

    activeOfficerVictims.forEach((v) => {
      const allVisits = [
        ...(v.kunjunganPertama ? [v.kunjunganPertama] : []),
        ...(v.riwayatAktivitas || [])
      ];

      allVisits.forEach((visit, idx) => {
        if (!isActualPhysicalVisit(visit) || visit?.isReactivationLog) return;
        if (!isVisitByActiveOfficer(visit, v.rumahSakit)) return;

        const visitDateStr = visit.waktuAktualKunjungan || visit.tanggalKunjungan || visit.tanggal || visit.waktuSelesai || visit.waktuInput;
        const d = parseDateSafe(visitDateStr);
        if (!d || String(d.getFullYear()) !== String(selectedYear)) return;

        const dedupKey = visit.id
          ? `${v.id}-id-${visit.id}`
          : `${v.id}-k-${visit.kunjunganKe || ''}-${d.getTime()}-${idx === 0 ? 'kp' : 'act'}`;
        if (seenKeys.has(dedupKey)) return;
        seenKeys.add(dedupKey);

        const monthIdx = d.getMonth();
        if (monthIdx >= 0 && monthIdx < 12) {
          const wasLate = visit.terlambat || visit.wasLate;
          if (wasLate) data[monthIdx].terlambat += 1;
          else data[monthIdx].tepat += 1;
        }
      });

      // Sertakan tugas aktif yang sedang melewati batas waktu SLA 72 jam pada tahun terpilih agar sinkron dengan Donut & KPI
      const isCurrentHolder = activeOfficer ? storageService.getOfficerVictimRole(activeOfficer, v) === 'CURRENT_HOLDER' : true;
      if (isCurrentHolder && !isVictimFinished(v)) {
        const hasFirstDone = Boolean(v.kunjunganPertama && v.kunjunganPertama.statusKunjungan !== 'Menunggu');
        const fSla = calculateFirstVisitSla(v.tanggalInformasiDiterima, hasFirstDone ? v.kunjunganPertama : null);
        const mSla = hasFirstDone ? calculateMonitoringSla(v) : null;
        const isPendingOverdue =
          (!hasFirstDone && fSla.isOverdue) ||
          (hasFirstDone && mSla?.isOverdue) ||
          Boolean(v.isOverdue) ||
          Boolean(v.activePendingVisit?.isOverdue3Days);
        if (isPendingOverdue) {
          const refDate = parseDateSafe(
            v.activePendingVisit?.jadwalKunjungan ||
            v.jadwalPemantauanBerikutnya ||
            v.tanggalInformasiDiterima
          ) || new Date();
          if (String(refDate.getFullYear()) === String(selectedYear)) {
            const mIdx = refDate.getMonth();
            if (mIdx >= 0 && mIdx < 12) {
              data[mIdx].terlambat += 1;
            }
          }
        }
      }
    });

    return data;
  }, [activeOfficerVictims, activeOfficer, selectedYear]);

  // Tabel Korban Unik Tab 2:
  // Kolom: Nama Korban | RS | Tgl Kecelakaan | Tgl Masuk RS | Total Kunjungan | SLA | Status | Aksi
  const [detailVictimSearch, setDetailVictimSearch] = useState('');
  const [detailSlaFilter, setDetailSlaFilter] = useState('ALL');
  const [detailConditionFilter] = useState('ALL');
  const [selectedVisitModalData, setSelectedVisitModalData] = useState(null);
  const [activeVisitModalTab, setActiveVisitModalTab] = useState(0);

  const uniqueVictimRows = useMemo(() => {
    const officerIdStr = activeOfficer ? String(activeOfficer.id || activeOfficer.backendOfficerId || activeOfficer.backendId || '') : '';
    const officerNameLow = activeOfficer ? (activeOfficer.nama || '').toLowerCase().trim() : '';
    const officerPlots = activeOfficer && Array.isArray(activeOfficer.plottingRs)
      ? activeOfficer.plottingRs.map((r) => (r || '').toLowerCase().trim())
      : [];

    const isVisitByActiveOfficer = (visit, defaultHospital) => {
      if (!activeOfficer) return true;
      if (visit.petugasId && String(visit.petugasId) === officerIdStr) return true;
      if (visit.petugasNama && visit.petugasNama.toLowerCase().trim() === officerNameLow) return true;
      const vHosp = (visit.rumahSakit || defaultHospital || '').toLowerCase().trim();
      if (vHosp && officerPlots.some((p) => p === vHosp || (vHosp.length >= 4 && (p.includes(vHosp) || vHosp.includes(p))))) {
        return true;
      }
      return false;
    };

    const buildChecklistItems = (vis) => {
      if (!vis) return [];
      if (Array.isArray(vis.checklist) && vis.checklist.length > 0) {
        return vis.checklist.map((c) =>
          typeof c === 'string'
            ? { item: c, checked: true }
            : { item: c?.item || c?.label || String(c || ''), checked: Boolean(c?.checked ?? c?.done ?? true) }
        );
      }
      if (Array.isArray(vis.checklistTindakan) && vis.checklistTindakan.length > 0) {
        return vis.checklistTindakan.map((c) => ({ item: String(c), checked: true }));
      }
      const items = [];
      if (typeof vis.cek_komunikasi_keluarga === 'boolean') {
        items.push({ item: 'Komunikasi dengan keluarga / pendamping korban', checked: vis.cek_komunikasi_keluarga });
      }
      if (typeof vis.cek_edukasi_santunan === 'boolean') {
        items.push({ item: 'Edukasi hak santunan Jasa Raharja', checked: vis.cek_edukasi_santunan });
      }
      if (typeof vis.cek_arahan_lp === 'boolean') {
        items.push({ item: 'Arahan pengurusan Laporan Polisi (LP)', checked: vis.cek_arahan_lp });
      }
      return items;
    };

    // Hanya tampilkan korban yang saat ini menjadi tanggung jawab aktif petugas ini (bukan yang sudah dirujuk keluar ke RS lain)
    const currentHandledVictims = activeOfficerVictims.filter((v) => {
      if (!activeOfficer) return true;
      const role = storageService.getOfficerVictimRole(activeOfficer, v);
      return role === 'CURRENT_HOLDER';
    });

    return currentHandledVictims.map((v) => {
      const visitsList = [];
      const seenVisitIds = new Set();

      if (v.kunjunganPertama && v.kunjunganPertama.statusKunjungan !== 'Menunggu' && isVisitByActiveOfficer(v.kunjunganPertama, v.rumahSakitAsal || v.rumahSakit)) {
        const fSla = calculateFirstVisitSla(v.tanggalInformasiDiterima, v.kunjunganPertama);
        const deadlineDate = v.tanggalInformasiDiterima
          ? new Date(new Date(v.tanggalInformasiDiterima).getTime() + 72 * 60 * 60 * 1000)
          : null;

        if (v.kunjunganPertama.id) seenVisitIds.add(String(v.kunjunganPertama.id));
        visitsList.push({
          ke: 1,
          label: 'Kunjungan Pertama (Awal)',
          infoReceivedDate: v.tanggalInformasiDiterima,
          scheduledDeadline: deadlineDate ? deadlineDate.toISOString() : null,
          actualDate: v.kunjunganPertama.tanggalKunjungan || v.kunjunganPertama.tanggal || v.kunjunganPertama.waktuInput,
          hasilKunjungan: v.kunjunganPertama.catatan || v.kunjunganPertama.hasilKunjungan || 'Pasien telah dikunjungi di ruang perawatan',
          kondisiKorban: v.kunjunganPertama.kondisiKorban || v.kondisiTerakhir || 'Masih Dirawat',
          checklist: buildChecklistItems(v.kunjunganPertama),
          catatanTindakLanjut: v.kunjunganPertama.catatanTindakLanjut || 'Lakukan pemantauan berkala maksimal 3 hari kemudian.',
          fotoDokumentasi: v.kunjunganPertama.fotoUrl || v.kunjunganPertama.foto || v.kunjunganPertama.fotoKunjungan || null,
          koordinat: v.kunjunganPertama.koordinat || v.kunjunganPertama.gps || (v.kunjunganPertama.latitude && v.kunjunganPertama.longitude ? { lat: v.kunjunganPertama.latitude, lng: v.kunjunganPertama.longitude, address: v.rumahSakit } : null),
          isLate: Boolean(fSla.wasLate),
          slaStatus: fSla.wasLate ? 'Terlambat' : 'Tepat Waktu'
        });
      }

      const riwayat = (v.riwayatAktivitas || []).filter((a) => {
        if (!a || a.statusKunjungan === 'Menunggu') return false;
        if (a.id && seenVisitIds.has(String(a.id))) return false;
        if (typeof a.jenisAktivitas === 'string' && a.jenisAktivitas.startsWith('Aktivasi')) return false;
        // Jika kunjungan pertama sudah masuk dari v.kunjunganPertama, hindari duplikasi
        if (visitsList.length > 0 && a.jenisAktivitas === 'Kunjungan Pertama') return false;
        return isVisitByActiveOfficer(a, v.rumahSakit);
      });

      riwayat.forEach((a, idx) => {
        const prevVisit = idx === 0 ? v.kunjunganPertama : riwayat[idx - 1];
        const prevDate = prevVisit?.tanggalKunjungan || prevVisit?.tanggal || prevVisit?.waktuInput;
        const scheduledDeadline = prevDate
          ? new Date(new Date(prevDate).getTime() + 72 * 60 * 60 * 1000).toISOString()
          : null;

        const visitNumber = visitsList.length + 1;
        visitsList.push({
          ke: visitNumber,
          label: a.jenisAktivitas || `Kunjungan Lanjutan Ke-${visitNumber}`,
          infoReceivedDate: v.tanggalInformasiDiterima,
          scheduledDeadline,
          actualDate: a.tanggalKunjungan || a.tanggal || a.waktuSelesai || a.waktuInput,
          hasilKunjungan: a.catatan || a.keterangan || 'Pemantauan perkembangan medis dan pembiayaan',
          kondisiKorban: a.kondisiKorban || a.kondisi || v.kondisiTerakhir || 'Masih Dirawat',
          checklist: buildChecklistItems(a),
          catatanTindakLanjut: a.catatanTindakLanjut || a.tindakLanjut || 'Monitoring rutin sesuai jadwal.',
          fotoDokumentasi: a.fotoUrl || a.foto || a.fotoDokumentasi || null,
          koordinat: a.koordinat || a.gps || (a.latitude && a.longitude ? { lat: a.latitude, lng: a.longitude, address: v.rumahSakit } : null),
          isLate: Boolean(a.terlambat || a.wasLate),
          slaStatus: (a.terlambat || a.wasLate) ? 'Terlambat' : 'Tepat Waktu'
        });
      });

      const totalKunjungan = visitsList.length;
      const completedLateCount = visitsList.filter((vis) => vis.isLate).length;
      const isCurrentHolder = activeOfficer ? storageService.getOfficerVictimRole(activeOfficer, v) === 'CURRENT_HOLDER' : true;
      let isPendingOverdue = false;
      if (isCurrentHolder && !isVictimFinished(v)) {
        const hasFirstDone = Boolean(v.kunjunganPertama && v.kunjunganPertama.statusKunjungan !== 'Menunggu');
        const fSla = calculateFirstVisitSla(v.tanggalInformasiDiterima, hasFirstDone ? v.kunjunganPertama : null);
        const mSla = hasFirstDone ? calculateMonitoringSla(v) : null;
        isPendingOverdue =
          (!hasFirstDone && fSla.isOverdue) ||
          (hasFirstDone && mSla?.isOverdue) ||
          Boolean(v.isOverdue) ||
          Boolean(v.activePendingVisit?.isOverdue3Days);
      }
      const terlambatCount = completedLateCount + (isPendingOverdue ? 1 : 0);
      const tepatCount = Math.max(0, totalKunjungan - completedLateCount);
      const hasLate = terlambatCount > 0;

      let slaSummary = 'Tepat Waktu';
      let slaBadgeColor = 'text-emerald-700 bg-emerald-50 border-emerald-200';
      if (hasLate) {
        slaSummary = isPendingOverdue && completedLateCount === 0
          ? 'Terlambat (Lewat SLA)'
          : `Terlambat (${terlambatCount}x)`;
        slaBadgeColor = 'text-orange-700 bg-orange-50 border-orange-200 font-bold';
      } else if (totalKunjungan === 0) {
        if (isVictimFinished(v)) {
          slaSummary = 'Selesai';
          slaBadgeColor = 'text-emerald-700 bg-emerald-50 border-emerald-200';
        } else {
          slaSummary = 'Belum Ada Kunjungan';
          slaBadgeColor = 'text-blue-700 bg-blue-50 border-blue-200';
        }
      }

      const refInfo = getReferralPerspectiveInfo(v, null, activeOfficer);

      return {
        victimId: v.id,
        namaKorban: v.nama,
        rumahSakit: v.rumahSakit || refInfo.displayHospital,
        referralBadge: refInfo.isReferred ? refInfo.badgeLabel : null,
        referralColorClass: refInfo.badgeColorClass,
        tanggalKecelakaan: v.tanggalKecelakaan || v.tanggalKejadian || null,
        tanggalMasukRs: v.tanggalMasukRs || v.tanggalInformasiDiterima || null,
        totalKunjungan,
        tepatCount,
        terlambatCount,
        slaSummary,
        slaBadgeColor,
        kondisiTerakhir: v.kondisiTerakhir || 'Masih Dirawat',
        rawVictim: v,
        visitsList
      };
    });
  }, [activeOfficerVictims, activeOfficer]);

  const filteredUniqueVictimRows = useMemo(() => {
    const filtered = uniqueVictimRows.filter((row) => {
      if (detailVictimSearch.trim()) {
        const q = detailVictimSearch.toLowerCase();
        const matchName = row.namaKorban.toLowerCase().includes(q);
        const matchRs = row.rumahSakit.toLowerCase().includes(q);
        if (!matchName && !matchRs) return false;
      }
      if (detailSlaFilter === 'TEPAT' && (row.terlambatCount > 0 || row.totalKunjungan === 0)) return false;
      if (detailSlaFilter === 'TERLAMBAT' && row.terlambatCount === 0) return false;
      if (detailSlaFilter === 'MENUNGGU' && row.totalKunjungan > 0) return false;

      if (detailConditionFilter !== 'ALL') {
        const k = row.kondisiTerakhir.toLowerCase();
        if (detailConditionFilter === 'Dirawat' && !k.includes('dirawat') && !k.includes('rawat')) return false;
        if (detailConditionFilter === 'Pulang' && !k.includes('pulang')) return false;
        if (detailConditionFilter === 'Meninggal' && !k.includes('meninggal')) return false;
      }
      return true;
    });

    const isDoneRow = (row) => {
      const k = String(row.kondisiTerakhir || '').toLowerCase();
      return k.includes('pulang') || k.includes('meninggal') || k.includes('selesai') || k.includes('tidak bersedia') || k.startsWith('dirujuk ke');
    };
    const getSlaPriority = (row) => {
      const done = isDoneRow(row);
      const isLate = (row.terlambatCount || 0) > 0 || String(row.slaSummary || '').toLowerCase().includes('terlambat');
      if (!done && isLate) return 1;
      if (!done && (row.totalKunjungan || 0) > 0) return 2;
      if (!done) return 3;
      if (done && isLate) return 4;
      return 5;
    };

    if (!detailSortConfig.key) {
      return [...filtered].sort((a, b) => getSlaPriority(a) - getSlaPriority(b));
    }

    const dir = detailSortConfig.direction === 'asc' ? 1 : -1;
    const toTime = (val) => {
      const d = parseDateSafe(val);
      return d ? d.getTime() : 0;
    };

    return [...filtered].sort((a, b) => {
      switch (detailSortConfig.key) {
        case 'namaKorban':
          return dir * (a.namaKorban || '').trim().localeCompare((b.namaKorban || '').trim(), 'id', { sensitivity: 'base', numeric: true });
        case 'rumahSakit':
          return dir * (a.rumahSakit || '').trim().localeCompare((b.rumahSakit || '').trim(), 'id', { sensitivity: 'base', numeric: true });
        case 'tanggalKecelakaan':
          return dir * (toTime(a.tanggalKecelakaan) - toTime(b.tanggalKecelakaan));
        case 'tanggalMasukRs':
          return dir * (toTime(a.tanggalMasukRs) - toTime(b.tanggalMasukRs));
        case 'totalKunjungan':
          return dir * ((a.totalKunjungan || 0) - (b.totalKunjungan || 0));
        case 'slaSummary':
          return dir * (getSlaPriority(a) - getSlaPriority(b));
        case 'kondisiTerakhir':
          return dir * (a.kondisiTerakhir || '').trim().localeCompare((b.kondisiTerakhir || '').trim(), 'id', { sensitivity: 'base', numeric: true });
        default:
          return 0;
      }
    });
  }, [uniqueVictimRows, detailVictimSearch, detailSlaFilter, detailConditionFilter, detailSortConfig]);

  return (
    <div className="space-y-6 pb-16">
      {/* ── HEADER UTAMA HALAMAN ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-4 print:hidden">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            Kinerja Petugas
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Evaluasi kepatuhan SLA maksimal 3 hari, analisis ranking petugas, rekam riwayat kunjungan korban, dan rekapitulasi laporan resmi.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 shadow-2xs transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {/* ── NAVIGASI 3 TAB UTAMA ── */}
      <div className="grid grid-cols-3 sm:flex items-center gap-1.5 sm:gap-2 border-b border-slate-200 pb-2 print:hidden">
        <button
          type="button"
          onClick={() => setTab('ringkasan')}
          className={`flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 px-2 sm:px-4 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer text-center ${
            activeTab === 'ringkasan'
              ? 'bg-[#145DA0] text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>Ringkasan Kinerja</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('detail')}
          className={`flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 px-2 sm:px-4 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer text-center ${
            activeTab === 'detail'
              ? 'bg-[#145DA0] text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>Detail Kinerja</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('laporan')}
          className={`flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 px-2 sm:px-4 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer text-center ${
            activeTab === 'laporan'
              ? 'bg-[#145DA0] text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>Laporan</span>
        </button>
      </div>

      {/* ════════════════════════════════════════════════════════════════════
          KONTEN TAB 1: RINGKASAN KINERJA
         ════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'ringkasan' && (
        <div className="space-y-6">
          {/* 4 Card KPI Ringkasan */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Rata-rata Kepatuhan SLA
                </span>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  tab1Summary.avgSla >= 90
                    ? 'bg-emerald-50 text-emerald-600 border-emerald-100'
                    : 'bg-amber-50 text-amber-600 border-amber-100'
                }`}>
                  <ShieldCheck className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className={`text-3xl font-black font-mono tracking-tight ${
                  tab1Summary.avgSla === null
                    ? 'text-slate-400'
                    : tab1Summary.avgSla >= 90
                      ? 'text-emerald-600'
                      : 'text-amber-600'
                }`}>
                  {tab1Summary.avgSla === null ? 'N/A' : `${tab1Summary.avgSla}%`}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">Target kepatuhan SLA &ge; 95%</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Beban Kerja Korban
                </span>
                <div className="w-9 h-9 rounded-xl bg-sky-50 text-[#145DA0] border border-sky-100 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-black font-mono tracking-tight text-slate-900">
                  {tab1Summary.totalKorban}
                </span>
                <span className="text-[11px] text-slate-500 font-medium">kasus</span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">Total korban terdistribusi</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Kunjungan Tepat Waktu
                </span>
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className="text-3xl font-black font-mono tracking-tight text-emerald-600">
                  {tab1Summary.totalTepat}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">&le; 3 hari kalender</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Kunjungan Terlambat
                </span>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  tab1Summary.totalTerlambat > 0
                    ? 'bg-rose-50 text-rose-600 border-rose-100'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}>
                  <Clock className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className={`text-3xl font-black font-mono tracking-tight ${
                  tab1Summary.totalTerlambat > 0 ? 'text-rose-600' : 'text-slate-900'
                }`}>
                  {tab1Summary.totalTerlambat}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">&gt; 3 hari kalender</span>
            </div>
          </div>

          {/* Grafik Perbandingan Kinerja Petugas */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#145DA0]" />
                  <span>Perbandingan Kinerja Petugas</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Jumlah kunjungan tepat waktu vs terlambat untuk seluruh petugas lapangan ({selectedYear})
                </p>
              </div>
              <span className="text-[11px] font-semibold text-slate-500 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 self-start sm:self-auto">
                Standar SLA: Maksimal 3 Hari (72 Jam)
              </span>
            </div>

            <div className="h-[230px] w-full pt-2">
              <ResponsiveContainer width="100%" height={220} minHeight={200} minWidth={0}>
                <BarChart
                  data={comparisonChartData}
                  margin={{ top: 10, right: 15, left: -20, bottom: 0 }}
                  barGap={4}
                  onClick={(state) => {
                    const clicked = state?.activePayload?.[0]?.payload;
                    if (clicked?.id) {
                      setSelectedDetailOfficerId(clicked.id);
                      setTab('detail', { officerId: clicked.id });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                  <XAxis
                    dataKey="nama"
                    interval={0}
                    tick={{ fontSize: typeof window !== 'undefined' && window.innerWidth < 640 ? 10 : 11, fill: '#64748B' }}
                    tickFormatter={(val) => (typeof window !== 'undefined' && window.innerWidth < 640 ? String(val || '').split(' ')[0] : val)}
                    axisLine={{ stroke: '#CBD5E1' }}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={{ stroke: '#CBD5E1' }} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        const d = payload[0].payload;
                        return (
                          <div className="bg-slate-900 text-white p-2.5 rounded-xl text-xs space-y-1">
                            <p className="font-bold border-b border-slate-700 pb-1">{d.fullName}</p>
                            <div className="flex justify-between gap-4 text-emerald-400">
                              <span>Tepat Waktu:</span>
                              <strong>{d.tepat}</strong>
                            </div>
                            <div className="flex justify-between gap-4 text-rose-400">
                              <span>Terlambat:</span>
                              <strong>{d.terlambat}</strong>
                            </div>
                            <div className="flex justify-between gap-4 text-slate-200 pt-1 border-t border-slate-800">
                              <span>Kepatuhan SLA:</span>
                              <strong>{d.sla}%</strong>
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Legend verticalAlign="top" align="right" iconSize={8} wrapperStyle={{ fontSize: '11px', paddingBottom: '10px' }} />
                  <Bar dataKey="tepat" name="Tepat Waktu" fill="#3B82F6" radius={[4, 4, 0, 0]} barSize={16} />
                  <Bar dataKey="terlambat" name="Terlambat" fill="#EA580C" radius={[4, 4, 0, 0]} barSize={16} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Tabel Ranking Kinerja Petugas */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Ranking Kinerja Petugas Lapangan
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Diurutkan berdasarkan kepatuhan SLA interval maksimal 3 hari, ketepatan waktu kunjungan, dan kelengkapan laporan ({selectedYear}). Jumlah korban adalah informasi beban kerja, bukan target capaian atau penentu ranking.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={officerSearch}
                    onChange={(e) => {
                      setOfficerSearch(e.target.value);
                      setRankingPage(1);
                    }}
                    placeholder="Cari nama petugas..."
                    className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#145DA0]"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200/90 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                    <th className="py-3.5 px-4 w-12 text-center">RANK</th>
                    <th className="py-3.5 px-4">PETUGAS</th>
                    <th className="py-3.5 px-4">WILAYAH &amp; NIP</th>
                    <th className="py-3.5 px-4 text-center" title="Informasi beban kerja kasus aktif/terdistribusi, bukan target kuota">BEBAN KORBAN</th>
                    <th className="py-3.5 px-4 text-center">TEPAT WAKTU</th>
                    <th className="py-3.5 px-4 text-center">TERLAMBAT</th>
                    <th className="py-3.5 px-4 text-center">KEPATUHAN SLA</th>
                    <th className="py-3.5 px-4 text-right">AKSI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRanking.map((officer, idx) => {
                    const rankNum = (rankingPage - 1) * rankingPageSize + idx + 1;
                    return (
                      <tr key={officer.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-400">
                          #{rankNum}
                        </td>
                        <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                          {officer.nama}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                          {officer.wilayah || '—'} • NIP: <span className="font-mono">{officer.nip || '—'}</span>
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono font-semibold text-slate-800">
                          {officer.jumlahKorbanDitangani}
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono font-bold text-emerald-600">
                          {officer.tepatWaktu}
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono font-bold text-rose-600">
                          {officer.terlambat}
                        </td>
                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                          <span className={`inline-flex px-2.5 py-1 rounded-full font-mono font-bold text-xs ${
                            officer.persentaseKetepatan === null
                              ? 'bg-slate-100 text-slate-500'
                              : officer.persentaseKetepatan >= 90
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : officer.persentaseKetepatan >= 80
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}>
                            {officer.persentaseKetepatan === null ? 'N/A' : `${officer.persentaseKetepatan}% SLA`}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDetailOfficerId(officer.id);
                              setTab('detail', { officerId: officer.id });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-[#145DA0] bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer"
                          >
                            <span>Lihat Detail Kinerja</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Ranking */}
            <div className="p-4 border-t border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
              <span className="text-slate-500 text-[11px]">
                Menampilkan <strong>{paginatedRanking.length}</strong> dari <strong>{rankedOfficers.length}</strong> petugas
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={rankingPage <= 1}
                  onClick={() => setRankingPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 text-slate-600" />
                </button>
                <span className="px-3 font-mono font-bold text-slate-700">{rankingPage} / {totalRankingPages}</span>
                <button
                  type="button"
                  disabled={rankingPage >= totalRankingPages}
                  onClick={() => setRankingPage((p) => Math.min(totalRankingPages, p + 1))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 text-slate-600" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          KONTEN TAB 2: DETAIL KINERJA
         ════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'detail' && (
        <div className="space-y-6">
          {/* Selector Petugas & Info */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Pilih Petugas yang Ditinjau:
                </label>
                <select
                  value={selectedDetailOfficerId}
                  onChange={(e) => {
                    setSelectedDetailOfficerId(e.target.value);
                    setTab('detail', { officerId: e.target.value });
                  }}
                  className="bg-slate-50 border border-slate-200 text-slate-900 text-sm font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-[#145DA0] cursor-pointer"
                >
                  {officers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.nama} ({o.wilayah || 'Wilayah —'})
                    </option>
                  ))}
                </select>
              </div>

              {activeOfficer && (
                <div className="flex items-center gap-3 bg-blue-50/60 p-3 rounded-xl border border-blue-100 text-xs">
                  <OfficerAvatar officer={activeOfficer} sizeClass="w-10 h-10" textClass="text-xs" />
                  <div>
                    <strong className="text-slate-900 block">{activeOfficer.nama}</strong>
                    <span className="text-slate-500 block text-[11px]">
                      NIP: <span className="font-mono">{activeOfficer.nip || '—'}</span> • Wilayah: {activeOfficer.wilayah || '—'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 4 Card Ringkasan Kinerja Petugas */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Total Kunjungan
                </span>
                <div className="w-9 h-9 rounded-xl bg-sky-50 text-[#145DA0] border border-sky-100 flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className="text-3xl font-black font-mono tracking-tight text-slate-900">
                  {activeOfficerMetrics.totalKunjungan}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">Total kunjungan terlaksana</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Kepatuhan SLA
                </span>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  activeOfficerMetrics.kepatuhanSla >= 90
                    ? 'bg-emerald-50 text-emerald-600 border-emerald-100'
                    : 'bg-amber-50 text-amber-600 border-amber-100'
                }`}>
                  <ShieldCheck className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className={`text-3xl font-black font-mono tracking-tight ${
                  activeOfficerMetrics.kepatuhanSla === null
                    ? 'text-slate-400'
                    : activeOfficerMetrics.kepatuhanSla >= 90
                      ? 'text-emerald-600'
                      : 'text-amber-600'
                }`}>
                  {activeOfficerMetrics.kepatuhanSla === null ? 'N/A' : `${activeOfficerMetrics.kepatuhanSla}%`}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">Persentase tepat waktu</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Kunjungan Tepat Waktu
                </span>
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className="text-3xl font-black font-mono tracking-tight text-emerald-600">
                  {activeOfficerMetrics.kunjunganTepat}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">&le; 3 hari kalender</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Kunjungan Terlambat
                </span>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  activeOfficerMetrics.kunjunganTerlambat > 0
                    ? 'bg-orange-50 text-orange-600 border-orange-100'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}>
                  <Clock className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2">
                <span className={`text-3xl font-black font-mono tracking-tight ${
                  activeOfficerMetrics.kunjunganTerlambat > 0 ? 'text-orange-600' : 'text-slate-900'
                }`}>
                  {activeOfficerMetrics.kunjunganTerlambat}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">&gt; 3 hari kalender</span>
            </div>
          </div>

          {/* Grafik Tren Kunjungan Bulanan + Proporsi Kepatuhan SLA (100% Data Aktual) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Kiri: Tren Kunjungan Bulanan */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-5 space-y-3 flex flex-col justify-between">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#145DA0]" />
                    <span>Tren Kunjungan Bulanan</span>
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Perbandingan kunjungan tepat waktu dan terlambat {activeOfficer?.nama} ({selectedYear})
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-slate-500 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 self-start sm:self-auto">
                  SLA ≤ 3 Hari
                </span>
              </div>

              <div className="h-[220px] w-full pt-2">
                <ResponsiveContainer width="100%" height={210} minHeight={200} minWidth={0}>
                  <BarChart data={activeOfficerChartData} margin={{ top: 18, right: 12, left: -20, bottom: 0 }} barGap={4}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                    <XAxis
                      dataKey="bulan"
                      interval={typeof window !== 'undefined' && window.innerWidth < 640 ? 1 : 0}
                      tick={{ fontSize: typeof window !== 'undefined' && window.innerWidth < 640 ? 10 : 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#CBD5E1' }}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={{ stroke: '#CBD5E1' }} />
                    <Tooltip />
                    <Legend verticalAlign="top" align="right" iconSize={8} wrapperStyle={{ fontSize: '11px', paddingBottom: '10px' }} />
                    <Bar dataKey="tepat" name="Tepat Waktu" fill="#3B82F6" radius={[4, 4, 0, 0]} barSize={14}>
                      <LabelList dataKey="tepat" position="top" style={{ fill: '#1E293B', fontSize: 10, fontWeight: 700 }} />
                    </Bar>
                    <Bar dataKey="terlambat" name="Terlambat" fill="#EA580C" radius={[4, 4, 0, 0]} barSize={14}>
                      <LabelList dataKey="terlambat" position="top" style={{ fill: '#EA580C', fontSize: 10, fontWeight: 700 }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Kanan: Proporsi Kepatuhan SLA (Donut Chart Data Aktual) */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-5 flex flex-col justify-between">
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-sm font-bold text-slate-900">Proporsi Kepatuhan SLA</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Total {activeOfficerMetrics.totalKunjungan} kunjungan tercatat pada periode {selectedYear}
                </p>
              </div>

              {(() => {
                const tepat = activeOfficerMetrics.kunjunganTepat || 0;
                const terlambat = activeOfficerMetrics.kunjunganTerlambat || 0;
                const total = tepat + terlambat;
                const pct = total > 0 ? Math.round((tepat / total) * 100) : null;
                const donutData = total > 0
                  ? [
                      { name: 'Tepat Waktu', value: tepat, color: '#3B82F6' },
                      { name: 'Terlambat', value: terlambat, color: '#EA580C' }
                    ]
                  : [{ name: 'Belum Ada Data', value: 1, color: '#E2E8F0' }];

                return (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 py-3 my-auto">
                    <div className="relative w-[160px] h-[160px] shrink-0">
                      <ResponsiveContainer width="100%" height={160} minHeight={160} minWidth={0}>
                        <PieChart>
                          <Pie
                            data={donutData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={50}
                            outerRadius={70}
                            startAngle={90}
                            endAngle={-270}
                            stroke="none"
                          >
                            {donutData.map((entry, idx) => (
                              <Cell key={idx} fill={entry.color} />
                            ))}
                          </Pie>
                          {total > 0 && (
                            <Tooltip
                              formatter={(val, name) => [`${val} kunjungan`, name]}
                              contentStyle={{ fontSize: '11px', borderRadius: '10px' }}
                            />
                          )}
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-xl font-black text-slate-900 font-mono">
                          {pct !== null ? `${pct}%` : '—'}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-500">Tepat Waktu</span>
                      </div>
                    </div>

                    <div className="flex-1 w-full space-y-2.5 text-xs">
                      <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50/80 border border-slate-100">
                        <span className="flex items-center gap-2 font-semibold text-slate-700">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6] shrink-0" />
                          <span>Tepat Waktu</span>
                        </span>
                        <span className="font-black font-mono text-slate-900">{tepat}</span>
                      </div>
                      <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-orange-50/50 border border-orange-100">
                        <span className="flex items-center gap-2 font-semibold text-slate-700">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#EA580C] shrink-0" />
                          <span>Terlambat</span>
                        </span>
                        <span className="font-black font-mono text-orange-600">{terlambat}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Tabel Korban Unik: Nama Korban | RS | Tgl Kecelakaan | Tgl Masuk RS | Total Kunjungan | SLA | Status | Aksi */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Daftar Korban yang Ditangani {activeOfficer?.nama}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Setiap korban ditampilkan satu kali dengan rekapitulasi total kunjungan dan status kepatuhan SLA 3 hari.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={detailVictimSearch}
                    onChange={(e) => setDetailVictimSearch(e.target.value)}
                    placeholder="Cari korban / RS..."
                    className="w-full sm:w-auto pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:outline-none"
                  />
                </div>

                <select
                  value={detailSlaFilter}
                  onChange={(e) => setDetailSlaFilter(e.target.value)}
                  className="w-full sm:w-auto bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <option value="ALL">Semua SLA</option>
                  <option value="TEPAT">Tepat Waktu</option>
                  <option value="TERLAMBAT">Pernah Terlambat</option>
                  <option value="MENUNGGU">Menunggu</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200">
                    <SortableHeader
                      label="Nama Korban"
                      sortKey="namaKorban"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                    />
                    <SortableHeader
                      label="RS Saat Ini"
                      sortKey="rumahSakit"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                    />
                    <SortableHeader
                      label="Tgl Kecelakaan"
                      sortKey="tanggalKecelakaan"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                    />
                    <SortableHeader
                      label="Tgl Masuk RS"
                      sortKey="tanggalMasukRs"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                    />
                    <SortableHeader
                      label="Total Kunjungan"
                      sortKey="totalKunjungan"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                      align="center"
                      className="text-center"
                    />
                    <SortableHeader
                      label="SLA"
                      sortKey="slaSummary"
                      currentSortKey={detailSortConfig.key}
                      currentSortDirection={detailSortConfig.direction}
                      onSort={handleDetailSort}
                      align="center"
                      className="text-center"
                    />
                    <th className="py-3 px-4 font-bold text-slate-700 uppercase tracking-wider text-[11px] text-right">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUniqueVictimRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        Tidak ada riwayat korban untuk petugas ini.
                      </td>
                    </tr>
                  ) : (
                    filteredUniqueVictimRows.map((row) => (
                      <tr key={row.victimId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                          {row.namaKorban}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                          <span className="block">{row.rumahSakit}</span>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                          {formatDate(row.tanggalKecelakaan)}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                          {formatDate(row.tanggalMasukRs)}
                        </td>
                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                          <span className="font-mono font-bold text-xs bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                            {row.totalKunjungan}x Kunjungan
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] border ${row.slaBadgeColor}`}>
                            {row.slaSummary}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <Link
                            to={`/kabag/korban/${row.victimId}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-[#145DA0] bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Lihat</span>
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          KONTEN TAB 3: LAPORAN
         ════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'laporan' && (
        <KabagReportPage embedded={true} />
      )}


      {/* ════════════════════════════════════════════════════════════════════
          MODAL INTERAKTIF DETAIL KUNJUNGAN (8 POIN AUDIT & KOORDINAT GPS)
         ════════════════════════════════════════════════════════════════════ */}
      {selectedVisitModalData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl my-8 overflow-hidden animate-scale-in">
            {/* Modal Header */}
            <div className="p-5 bg-gradient-to-r from-[#145DA0] to-[#0A3981] text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200">
                  Audit Kunjungan Pemantauan Korban
                </span>
                <h3 className="text-lg font-black tracking-tight mt-0.5">
                  {selectedVisitModalData.namaKorban}
                </h3>
                <p className="text-xs text-blue-100 flex items-center gap-1 mt-0.5">
                  <Building2 className="w-3.5 h-3.5 text-blue-200" />
                  <span>{selectedVisitModalData.rumahSakit}</span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedVisitModalData(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Visit Tabs */}
            {selectedVisitModalData.visitsList.length > 0 && (
              <div className="flex items-center gap-2 px-5 pt-4 border-b border-slate-100 overflow-x-auto bg-slate-50/50">
                {selectedVisitModalData.visitsList.map((vis, idx) => (
                  <button
                    key={vis.ke}
                    type="button"
                    onClick={() => setActiveVisitModalTab(idx)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-t-xl transition-all border-b-2 cursor-pointer ${
                      activeVisitModalTab === idx
                        ? 'border-[#145DA0] text-[#145DA0] bg-white shadow-2xs'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <span>{vis.label}</span>
                    <span className={`ml-1.5 text-[9px] px-1.5 py-0.5 rounded-full ${
                      vis.isLate ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                    }`}>
                      {vis.slaStatus}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Modal Body */}
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-5">
              {(() => {
                const curVisit = selectedVisitModalData.visitsList[activeVisitModalTab] || selectedVisitModalData.visitsList[0];
                if (!curVisit) {
                  return (
                    <div className="py-12 text-center text-slate-400">
                      Belum ada data kunjungan yang tercatat untuk korban ini.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    {/* 3 Tanggal Utama Evaluasi SLA */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                          1. Tanggal Info Diterima
                        </span>
                        <strong className="text-xs font-bold text-slate-800 block mt-1">
                          {formatDateTime(curVisit.infoReceivedDate)}
                        </strong>
                      </div>

                      <div className="bg-blue-50/60 rounded-xl p-3 border border-blue-200/80">
                        <span className="text-[10px] font-bold text-[#145DA0] uppercase tracking-wider block">
                          2. Batas Kunjungan Seharusnya
                        </span>
                        <strong className="text-xs font-bold text-slate-900 block mt-1">
                          {curVisit.scheduledDeadline ? formatDateTime(curVisit.scheduledDeadline) : 'Standar 3 Hari'}
                        </strong>
                        <span className="text-[9px] text-blue-700 block mt-0.5">Maksimal 3 Hari (72 Jam)</span>
                      </div>

                      <div className={`rounded-xl p-3 border ${
                        curVisit.isLate
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}>
                        <span className="text-[10px] font-bold uppercase tracking-wider block opacity-75">
                          3. Tanggal Kunjungan Aktual
                        </span>
                        <strong className="text-xs font-bold block mt-1">
                          {formatDateTime(curVisit.actualDate)}
                        </strong>
                        <span className="text-[9px] font-bold block mt-0.5">
                          Status: {curVisit.slaStatus}
                        </span>
                      </div>
                    </div>

                    {/* Hasil Kunjungan & Kondisi Terakhir */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-2xs space-y-1">
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                          4. Hasil Kunjungan
                        </span>
                        <p className="text-xs text-slate-800 leading-relaxed font-medium">
                          {curVisit.hasilKunjungan}
                        </p>
                      </div>

                      <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-2xs space-y-1">
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                          5. Kondisi Terakhir Korban
                        </span>
                        <span className="inline-flex px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-[#145DA0] border border-blue-200 mt-1">
                          {curVisit.kondisiKorban}
                        </span>
                      </div>
                    </div>

                    {/* Checklist Kunjungan */}
                    <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-2xs space-y-2">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        6. Hasil Checklist Kunjungan
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {curVisit.checklist.map((c, i) => (
                          <div key={i} className="flex items-center gap-2 text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>{c.item || c}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Catatan Tindak Lanjut */}
                    <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-2xs space-y-1">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        7. Catatan Tindak Lanjut
                      </span>
                      <p className="text-xs text-slate-800 leading-relaxed font-medium">
                        {curVisit.catatanTindakLanjut}
                      </p>
                    </div>

                    {/* 8. Dokumentasi Foto & Koordinat Lokasi GPS */}
                    <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-2xs space-y-3">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        8. Dokumentasi Foto &amp; Titik Koordinat Lokasi
                      </span>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                        {/* Foto */}
                        <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 text-center">
                          <AuthenticatedImage
                            src={curVisit.fotoDokumentasi || curVisit.fotoUrl || getRealVisitPhoto(curVisit.id || curVisit.visitId)}
                            alt="Dokumentasi Kunjungan"
                            className="w-full h-44 object-cover rounded-lg border border-slate-200 shadow-2xs"
                          />
                        </div>

                        {/* GPS Coordinates */}
                        <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80 space-y-2 text-xs">
                          <div className="flex items-center gap-2 text-slate-700">
                            <MapPin className="w-4 h-4 text-[#145DA0] shrink-0" />
                            <strong className="text-slate-900">Titik Koordinat GPS Terverifikasi</strong>
                          </div>

                          {curVisit.koordinat?.lat && curVisit.koordinat?.lng ? (
                            <>
                              <div className="bg-white p-2.5 rounded-lg border border-slate-200 space-y-1 font-mono text-[11px] text-slate-600">
                                <div>Latitude: <strong className="text-slate-800">{curVisit.koordinat.lat}</strong></div>
                                <div>Longitude: <strong className="text-slate-800">{curVisit.koordinat.lng}</strong></div>
                                <div className="font-sans text-[10px] text-slate-500 pt-1 border-t border-slate-100">
                                  Lokasi: {curVisit.koordinat?.address || selectedVisitModalData.rumahSakit}
                                </div>
                              </div>

                              <a
                                href={`https://www.google.com/maps?q=${curVisit.koordinat.lat},${curVisit.koordinat.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-xl text-xs font-bold bg-[#145DA0] text-white hover:bg-[#0A3981] transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Buka di Google Maps</span>
                              </a>
                            </>
                          ) : (
                            <p className="text-xs text-slate-500 bg-white p-2.5 rounded-lg border border-slate-200">
                              Koordinat GPS belum tersedia.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedVisitModalData(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer"
              >
                Tutup Rincian
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { KabagOfficerPerformance };
