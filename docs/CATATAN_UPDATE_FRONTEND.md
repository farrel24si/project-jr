# Catatan Update Frontend (SIMKOR-LAKA Jasa Raharja)

**Tanggal**: 5 Desember 2026 (Diperbarui & Terintegrasi Backend)
**Cakupan**: Frontend (`frontend/src/`) serta integrasi penuh dengan Backend MySQL (`backend/`) untuk autentikasi JWT `admin_pelayanan`, CRUD master data, dan persistensi edit korban (`PATCH /api/cases/:id`).

---

## 1. Peran & Halaman Baru: Bagian Pelayanan (`admin_pelayanan`)

- **Akun & Autentikasi MySQL JWT**:
  - Role `admin_pelayanan` kini resmi terdaftar pada tabel `users` MySQL (`ENUM('kabag','admin_pelayanan','petugas')`) dan diautentikasi memakai token JWT asli (`backend/scripts/seed-pelayanan.js` untuk provisioning akun).
  - Token lokal `local-pelayanan-token` dan sandi hardcode di frontend telah dihapus seluruhnya demi keamanan (`frontend/src/context/AuthContext.jsx`, `frontend/src/services/api.js`).
  - Mendukung pembaruan nomor HP (khusus akun petugas tertaut) dan kata sandi via `PUT /api/users/:id` melalui menu **Akun Saya** (`frontend/src/pages/kabag/KabagProfilePage.jsx`).
- **Routing & Navigasi**:
  - Rute khusus `/pelayanan`, `/pelayanan/korban`, `/pelayanan/petugas`, dan `/pelayanan/profil` dengan menu sidebar **Dashboard**, **Daftar Korban**, **Data Petugas**, dan **Akun Saya** (`frontend/src/App.jsx`, `frontend/src/components/layout/Sidebar.jsx`).
  - Rute `/pelayanan/kinerja` dan `/pelayanan/kinerja-petugas/:id` dialihkan ke `/pelayanan/korban` agar akun Pelayanan tidak diarahkan ke halaman evaluasi SLA.
  - Ikon dan dropdown notifikasi di `Navbar.jsx` disembunyikan untuk akun Pelayanan.

---

## 2. Dashboard Pelayanan & Kabag (`frontend/src/pages/kabag/KabagDashboard.jsx`)

- **Dashboard Pelayanan (`isPelayanan`)**:
  - Menampilkan 4 kartu ringkasan jumlah korban (**Total Korban**, **Masih Dirawat**, **Selesai / Pulang**, **Total Petugas**) tanpa kartu/tabel/grafik SLA.
  - Menambahkan grafik gelombang (**AreaChart** `type="monotone"`) untuk **Grafik Total Korban per Bulan** menggunakan `parseDateSafe` berdasarkan `periodFilteredVictims`.
  - Menambahkan tabel rekap **Jumlah Korban per Rumah Sakit**.
- **Dashboard Kabag**:
  - Menambahkan indikator segitiga tren (`▲` hijau saat naik / `>= 95%`, `▼` merah saat turun) pada kartu **Kepatuhan SLA** dan kolom **SLA (%)** di tabel **Ranking Kinerja Petugas**.
- **Sinkronisasi Data**:
  - Filter periode default dashboard diset ke `ALL` dan parsing tanggal diseragamkan memakai `parseDateSafe` agar angka **Total Korban** sinkron dengan halaman Daftar Korban dan Data Petugas.

---

## 3. Daftar Korban Pelayanan & Kabag (`frontend/src/pages/kabag/KabagVictimList.jsx`)

- **Tata Letak Filter**:
  - Kolom pencarian (`Pencarian Korban`) dan tombol **Reset Filter** ditempatkan di baris paling atas, diikuti filter dropdown di baris bawahnya.
- **Khusus Halaman Pelayanan**:
  - Menambahkan filter rentang tanggal (**Dari Tanggal** – **Sampai Tanggal**) dengan format input Indonesia `hh/bb/tttt` (`DD/MM/YYYY`) via komponen `DateInputIndo`.
  - Menghapus opsi **Urutkan / Urutan Prioritas SLA**, badge SLA, kolom **Status Pemantauan**, dan kolom **Aksi (`Detail`)**.
  - Klik nama petugas langsung memfilter daftar korban petugas tersebut (`officerFilter`), bukan membuka halaman Kinerja Petugas.
  - Tombol **Download Excel** mengekspor data sesuai seluruh filter aktif (termasuk rentang tanggal) dan dikelompokkan **per Rumah Sakit** melalui `exportVictimsExcelByHospital` (`frontend/src/services/excelReportService.js`).

---

## 4. Data Petugas & Direktori Rumah Sakit (`frontend/src/pages/kabag/KabagOfficerDirectory.jsx`)

- **Pemisahan Hak Akses**:
  - **Kabag**: Bersifat **read-only** (hanya dapat melihat data petugas dan rumah sakit).
  - **Pelayanan**: Memiliki tombol **Tambah Petugas**, **Tambah RS / Tambah Rumah Sakit**, edit/hapus petugas, serta atur/lepas penugasan rumah sakit.
- **Tampilan & Urutan Kolom**:
  - Tab **Kartu Profil** dihapus.
  - Pada akun Pelayanan, kolom `STATUS` disembunyikan sehingga susunan tabel menjadi `NO | NAMA PETUGAS | WILAYAH TUGAS | RUMAH SAKIT DITANGANI | TOTAL KORBAN | AKSI`, dengan `whitespace-nowrap` agar header dan wilayah tidak turun baris.
  - Klik nama petugas atau tombol **Daftar Korban** mengarah langsung ke `/pelayanan/korban?officerId=...`.
- **Master Rumah Sakit & Petugas dari MySQL**:
  - Daftar rumah sakit (`GET /api/hospitals`) dan penambahan RS/petugas baru kini dimuat dan disimpan langsung ke database MySQL (array statis `INITIAL_HOSPITALS` & `localPassword` dihapus; 69 RS aktif Provinsi Riau disinkronkan via `backend/scripts/import-hospitals-riau.js`).
  - Fitur **Edit Korban** (`PetugasVictimDetail.jsx`) kini tersimpan permanen ke MySQL via `PATCH /api/cases/:id`.
- **Sinkronisasi Jumlah Korban**:
  - `officerWorkloads` diseragamkan memakai `storageService.isOfficerAssignedToVictim(off, v, officers)` untuk Kabag dan Pelayanan, serta kartu ke-4 menampilkan **Total Korban** (`victims.length`).

---

## 5. Kinerja Petugas Kabag (`KabagOfficerPerformance.jsx` & `KabagOfficerDetail.jsx`)

- Menghapus kolom **Status** pada tabel daftar korban yang ditangani petugas di halaman detail kinerja petugas Kabag (`frontend/src/pages/kabag/KabagOfficerPerformance.jsx`, `frontend/src/pages/kabag/KabagOfficerDetail.jsx`).

---

## 6. Portal Petugas, Filter, Pengurutan, & Detail Kunjungan

- **Filter Dropdown & RS Tanggung Jawab** (`PetugasVictimList.jsx`, `PetugasMonitoringList.jsx`, `PetugasHistoryPage.jsx`):
  - Memperbaiki filter `Kondisi Korban` dan `Batas Waktu Kunjungan` (`SLA`) agar bekerja akurat, serta membatasi opsi dropdown **Rumah Sakit** hanya pada rumah sakit tanggung jawab (`plottingRs` / `hospitals`) milik petugas terkait.
  - Daftar korban petugas (`getOfficerVictimsForPortal` di `storageService.js`) hanya memuat korban aktif tanggung jawab saat ini (`CURRENT_HOLDER`) dan korban yang dirujuk (`ORIGIN_OFFICER` rujukan).
  - Ekspor Excel petugas (`exportVictimsExcelByHospital` di `excelReportService.js`) hanya menyertakan sheet rumah sakit yang menjadi tanggung jawab petugas.
- **Pengurutan Prioritas SLA** (`slaService.js`, `PetugasDashboard.jsx`, `PetugasMonitoringList.jsx`, `PetugasVictimList.jsx`):
  - Menghapus `victim.statusTindakLanjut === 'Sudah Selesai'` dari pengecekan `isDone` di `getVictimSlaUrgencyTier`, sehingga urutan default konsisten: **Terlambat** → **Mendekati Tenggat** → **Dalam Pemantauan** → **Belum Dipantau** → **Selesai / Dirujuk**.
- **Detail Riwayat Kunjungan Pasien** (`frontend/src/components/petugas/ModalDetailKunjunganReadOnly.jsx`):
  - Menampilkan metode pemantauan (**Kunjungan Langsung** / **Konfirmasi Telepon**), menyusun data pasien secara vertikal di kolom kiri (`Nama Korban`, `Tgl Kecelakaan`, `Rumah Sakit`, `Tanggal Masuk Rumah Sakit`, `Waktu Kunjungan`, `Ketepatan SLA`, `Tindakan`, `Catatan`), menghapus kartu `Status Tindak Lanjut`, dan menempatkan foto dokumentasi di kolom kanan.
