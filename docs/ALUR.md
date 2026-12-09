# Alur Kerja & Catatan Pembaruan Web (Frontend)
**Sistem Monitoring Kunjungan Korban & Kinerja Petugas Lapangan**  
**PT Jasa Raharja Kantor Wilayah Riau**

Dokumen ini menjelaskan alur kerja aplikasi web sisi frontend secara menyeluruh sesuai pembaruan terbaru, mulai dari penerimaan data korban, 5 status pemantauan resmi, konsep **Episode Perawatan**, alur rujukan vs berobat ulang tanpa rujukan, pengecekan NIK anti-duplikasi, hingga tampilan laporan Kabag.

---

## 1. Struktur 5 Status Pemantauan Resmi

Status pemantauan korban dievaluasi secara konsisten di halaman Petugas, Dashboard Kabag, Detail Korban, dan Laporan berdasarkan 5 kategori berikut (`frontend/src/utils/monitoringStatus.js`, `MonitoringStatusBadge.jsx`):

1. **`Belum Dipantau`**
   - Korban baru masuk ke sistem (dari WhatsApp Bot atau input form) dan belum memiliki kunjungan fisik aktual dari petugas.
   - Korban tetap muncul di daftar pemantauan petugas.
2. **`Dalam Pemantauan`**
   - Petugas sudah melakukan minimal 1 kunjungan fisik aktual dan korban masih menjalani perawatan.
   - Setelah kunjungan pertama dilakukan dan korban masih dirawat, status menjadi `Dalam Pemantauan` (bukan `Selesai`).
   - Status ini tetap terpisah dari indikator keterlambatan SLA (`Terlambat` / `Mendekati Tenggat` / `Tepat Waktu` pada `SlaBadge`).
3. **`Selesai Pulang`**
   - Korban telah diperbolehkan pulang oleh rumah sakit dan tidak memerlukan pemantauan lanjutan.
   - Menyimpan tanggal pulang dari rumah sakit (`tanggalPulang`) serta tetap menyimpan seluruh riwayat kunjungan.
   - Dapat diaktifkan kembali apabila korban kembali berobat dengan membuat Episode Perawatan baru.
4. **`Selesai MD`**
   - Korban dinyatakan meninggal dunia, lengkap dengan pencatatan tanggal dan jam meninggal dunia (WIB).
   - Pemantauan dihentikan permanen dan seluruh riwayat sebelumnya tetap tersimpan.
5. **`Selesai Tidak Bersedia`**
   - Korban atau keluarga menyatakan tidak bersedia menggunakan jaminan Jasa Raharja.
   - Menyimpan tanggal penolakan dan keterangan hasil konfirmasi, lalu korban keluar dari daftar pemantauan aktif.

> **Ketentuan KPI & SLA (`slaService.js`):** Perhitungan KPI dan SLA hanya menghitung kunjungan fisik aktual (`isActualPhysicalVisit`), bukan perubahan status atau log aktivasi ulang pemantauan.

---

## 2. Alur Episode Perawatan & Riwayat Korban

Satu identitas korban (berdasarkan NIK) dapat memiliki lebih dari satu **Episode Perawatan** tanpa membuat data korban duplikat (`frontend/src/services/careHistoryService.js`, `RiwayatPerawatanTimeline.jsx`):

### A. Alur Perawatan Normal & Kunjungan
- Saat korban pertama kali masuk rumah sakit, sistem membentuk **Episode Perawatan 1** dengan status awal `Belum Dipantau` (`0 Kunjungan`).
- Petugas mencatat kunjungan mulai dari **Kunjungan ke-1**, **Kunjungan ke-2**, dst. dalam episode yang sama.

### B. Alur Rujukan Antar Rumah Sakit
- Jika korban dirujuk ke rumah sakit lain, petugas RS asal memilih kondisi **Dirujuk** dan memilih rumah sakit tujuan.
- Rujukan mengakhiri episode di rumah sakit asal sebagai **`Selesai (Dirujuk)`** (*read-only*) dan memulai **Episode Perawatan baru** di rumah sakit tujuan dengan nomor kunjungan **dimulai kembali dari ke-1**:
  - Seluruh riwayat kunjungan di RS asal (nama RS asal, nama petugas asal, tanggal, jam, hasil pemantauan, dan keterangan rujukan) tetap tersimpan rapi dan dapat dilihat oleh petugas RS tujuan maupun Kabag.
  - Penugasan aktif berpindah ke petugas RS tujuan (dan dapat di-*override* oleh Kabag atau Bagian Pelayanan melalui panel Detail Korban).

### C. Alur Korban Pulang & Kembali Berobat (RS Sama atau RS Berbeda)
- Jika korban berstatus `Selesai Pulang` kemudian kembali berobat (baik di rumah sakit yang sama maupun rumah sakit berbeda **tanpa proses rujukan**):
  - Data tetap berada pada **satu identitas korban yang sama** berdasarkan NIK.
  - Sistem membentuk **Episode Perawatan baru** (Episode 2, dst.) dengan penugasan petugas mengikuti rumah sakit episode terbaru.
  - Status episode baru dimulai dari **`Belum Dipantau`** (`0 Kunjungan`), dan kunjungan pada episode baru dimulai kembali dari **Kunjungan ke-1**.
  - Episode baru **tidak** ditandai sebagai rujukan (`isNonReferralReadmission` pada `referralUtils.js`) apabila memang bukan rujukan resmi, serta tidak mengubah status episode sebelumnya menjadi `Dirujuk`.

### D. Tampilan Riwayat Penanganan (Timeline & Tabel Kunjungan)
- **Episode terbaru** selalu ditampilkan di posisi paling atas (terbuka otomatis), sedangkan **episode sebelumnya** berada di bawahnya secara kronologis dan dapat dibuka/tutup (*collapsible*).
- Baik mode **Timeline (Bead Line)** maupun **Tabel Kunjungan** menggunakan sumber data episode yang sama (`groupCareEpisodes`):
  - Pada mode **Tabel Kunjungan**, setiap episode memiliki baris header dengan tombol panah lipat di kolom **NO.** untuk membuka atau menutup daftar kunjungan episode tersebut.
  - Setiap episode menampilkan nomor episode, tanggal mulai & selesai, status episode, rumah sakit, petugas penanggung jawab, daftar kunjungan beserta nomor urut per episode, riwayat rujukan (jika ada), dan keterangan penutupan episode.

---


## 3. Alur Tambah Korban & Pengecekan NIK Anti-Duplikasi

Pada modal **Tambah Korban** (`frontend/src/components/petugas/FormInputKorbanModal.jsx`):
1. Petugas dapat mencari / mengecek NIK (16 digit) ke database melalui tombol **Cek NIK** maupun otomatis saat mengetik.
2. **Jika NIK belum terdaftar:** petugas melanjutkan pengisian form dan menyimpan sebagai data korban baru.
3. **Jika NIK sudah terdaftar:**
   - Sistem menampilkan pemberitahuan bahwa korban sudah terdaftar dan **mengisi otomatis** (*auto-fill*) identitas korban sebelumnya (Nama, Usia, No. Telepon, Alamat, TKP, Tanggal Kecelakaan).
   - Petugas tetap dapat mengisi form (RS saat ini, tanggal masuk, kunjungan awal) tanpa diblokir.
   - Saat klik **Simpan**, dilakukan pengecekan ulang NIK sebelum penyimpanan; sistem **tidak** membuat data korban baru, melainkan menggabungkannya ke identitas korban yang sudah ada sebagai **Episode Perawatan baru** (atau melanjutkan pemantauan).

---

## 4. Ringkasan Pembaruan UI & Laporan Terbaru

1. **Navbar & Notifikasi Real-Time (`Navbar.jsx`):**
   - Lonceng notifikasi aktif untuk korban baru (`Belum Dipantau`), pasien mendekati tenggat / terlambat SLA, serta rujukan masuk.
   - Pill tanggal dan jam **WIB** real-time terintegrasi langsung di navbar.
2. **Identitas & Halaman Profil (`index.html`, `Sidebar.jsx`, `KabagProfilePage.jsx`, `PetugasProfilePage.jsx`):**
   - Open Graph & favicon memakai logo bulat resmi SIMKOR-LAKA berlatar putih (`/img/logo-SIMKOR-Laka-bulat.png`).
   - Halaman profil menggunakan judul bersih **Akun Saya** tanpa ikon/emoji berlebihan.
3. **Detail Korban Lebih Ringkas (`PetugasVictimDetail.jsx`, `VictimDetailDrawer.jsx`):**
   - Menghilangkan baris *Sumber Informasi* dan *Jenis Kelamin* (menampilkan *Usia*) agar kartu informasi lebih bersih.
   - Pada korban `Selesai Pulang`, tersedia tombol **Aktifkan Pemantauan Kembali** / **Kembali Berobat (Buat Episode Baru)** untuk memulai episode baru.
4. **Cetak Laporan Kabag Ukuran A4 (`KabagReportPage.jsx`, `tailwind.css`, `MainLayout.jsx`, `KabagOfficerPerformance.jsx`):**
   - Toolbar aksi berfokus pada tombol **Cetak** (tanpa unduh PDF terpisah).
   - Menambahkan grafik batang perbandingan kinerja petugas (Tepat Waktu vs Terlambat) beserta label angka di atas batang.
   - Tata letak cetak disesuaikan ukuran **A4 Portrait** (`@page { size: A4 portrait; margin: 12mm; }`), menyembunyikan sidebar/navbar/header tab (`print:hidden`), menghilangkan scrollbar saat pratinjau cetak, dan menjaga tabel serta grafik tidak terpotong ke samping.
