# Simulasi Skenario Sistem Monitoring Kinerja Petugas Jasa Raharja

Dokumen ini menggambarkan simulasi alur sistem **end-to-end** (mulai dari pesan WhatsApp, proses di Backend & Database MySQL, pengiriman notifikasi WA, hingga tampilan di Dashboard Web Petugas & Kabag) sesuai implementasi aktual pada `ProjectReal`.

---

## 0. Profil Aktor & Data Awal Simulasi

Agar alur mudah diikuti, seluruh skenario di bawah menggunakan profil data contoh berikut:

| Peran / Entitas | Detail Data Simulasi |
| :--- | :--- |
| **Grup WA RS 1** | Nama Grup: `Grup Laka Syafira` → otomatis terdeteksi sebagai **`RS SYAFIRA - PEKANBARU`** (radius 200m) |
| **Grup WA RS 2** | Nama Grup: `JR - AB Panam` → otomatis terdeteksi sebagai **`RS AWAL BROS PANAM - PEKANBARU`** |
| **Grup WA RS 3** | Nama Grup: `JR - RSUD Arifin Achmad` → otomatis terdeteksi sebagai **`RSUD ARIFIN ACHMAD - PEKANBARU`** |
| **Petugas 1 (Kak Siti)** | Plotting: `RS SYAFIRA - PEKANBARU`, No. WA: `0812-1111-2222` (`6281211112222@s.whatsapp.net`) |
| **Petugas 2 (Pak Ipul)** | Plotting: `RSUD ARIFIN ACHMAD - PEKANBARU`, No. WA: `0813-3333-4444` (`6281333334444@s.whatsapp.net`) |
| **Kabag Operasional** | Akun Web: `kabag@jasaraharja.co.id` (memantau seluruh RS, SLA, GL, dan override rujukan) |

---

## Diagram Alur Utama Sistem

```mermaid
flowchart TD
    A["Pihak RS Kirim #LAPORLAKA di Grup WA RS"] --> B{"Validasi Format & Nama RS Grup"}
    B -- "Tidak Valid / RS Ambigu" --> C["Bot Balas Pesan Koreksi / Daftar RS"]
    B -- "Valid" --> D{"Cek Jenis Laka"}
    D -- "Tunggal" --> E["Status: Diarsipkan (Tanpa Petugas, Tanpa Visit, Tanpa DM WA)"]
    D -- "Tidak Tunggal / Belum Diketahui" --> F["Buat Kasus + Pilih Petugas Plotting RS Beban Terendah"]
    F --> G["Buat Jadwal Kunjungan ke-1 (Menunggu, Batas +72 Jam)"]
    G --> H["Bot Balas Tiket di Grup RS & Kirim DM WA Tugas Baru ke Petugas"]
    H --> I{"Scheduler Cek Tiap 15 Menit"}
    I -- "Sisa <= 24j / 12j / 3j" --> J["Kirim DM WA Pengingat SLA ke Petugas"]
    G --> K["Petugas Kunjungan Fisik & Submit Form (GPS + Foto Watermark)"]
    K --> L{"Kondisi Terbaru Korban"}
    L -- "Rawat Inap / Luka Berat / Luka Ringan" --> M["Status: Pemantauan Aktif + Buat Jadwal Visit Berikutnya (+72 Jam)"]
    L -- "Dirujuk ke RS Lain" --> N["Pindah RS & Petugas Tujuan + Catat Rujukan + Kirim DM WA ke Petugas Baru"]
    L -- "Selesai / Sudah Pulang / Meninggal Dunia" --> O["Status: Selesai Dipantau (Siklus Kunjungan Berhenti)"]
```

---

## Skenario 1 — Laporan Baru Normal dari Grup WA Nama Singkat (`Tidak Tunggal`)

**Situasi:** Perawat IGD mengirim laporan di grup WhatsApp bernama **`Grup Laka Syafira`** (tanpa kata *"Pekanbaru"* dan tanpa awalan *"RS"*). Sebelum melapor, perawat mengetik `#format`.

### 1. Input di Grup WhatsApp (`Grup Laka Syafira`)
**Pesan 1 (Minta Template):**
```text
#format
```
**Balasan Bot di Grup (tanpa baris `RS:` karena otomatis diambil dari grup):**
```text
#LAPORLAKA
Nama:
NIK:
Umur:
Jenis Laka:
Alamat:
Tgl Laka:
Tgl Masuk:
TKP:
Status: Rawat Inap / Luka Ringan / Luka Berat / Meninggal Dunia
```

**Pesan 2 (Kirim Laporan):**
```text
#LAPORLAKA
Nama: Budi Santoso
NIK: 1471012345678901
Umur: 34
Jenis Laka: Tidak Tunggal
Alamat: Jl. Sudirman No. 45 Pekanbaru
Tgl Laka: 27/11/2026
Tgl Masuk: 27/11/2026
TKP: Simpang tiga Jl. Sudirman - Jl. Tuanku Tambusai
Status: Rawat Inap
```

### 2. Proses di Backend & Database
1. **Ekstraksi Kata Kunci RS:** Judul grup `Grup Laka Syafira` dinormalisasi → cocok unik dengan kata kunci `syafira` milik **`RS SYAFIRA - PEKANBARU`**.
2. **Pemetaan Keterjaminan:** Karena `Jenis Laka: Tidak Tunggal`, otomatis `status_keterjaminan = 'Terjamin JR'`.
3. **Auto-Assign Petugas:** Sistem mencari petugas aktif yang di-plotting ke `RS SYAFIRA - PEKANBARU` dengan jumlah kasus aktif paling sedikit → terpilih **Kak Siti**.
4. **Simpan ke Database (`cases` & `visits`):**
   - `cases`: `nomor_tiket = 'JR-8F2A1C'`, `status_kondisi = 'Rawat Inap'`, `status_pemantauan = 'Belum Dikunjungi'`, `waktu_lapor_wa = 2026-11-27 08:00:00`.
   - `visits`: `kunjungan_ke = 1`, `status_kunjungan = 'Menunggu'`, `jadwal_kunjungan = 2026-11-30 08:00:00` (**+72 jam**).

### 3. Output WhatsApp
**Balasan Bot di Grup `Grup Laka Syafira`:**
```text
Laporan berhasil diterima!

Nomor Tiket: JR-8F2A1C
Keterjaminan: Terjamin JR
Nama Korban: Budi Santoso
RS: RS SYAFIRA - PEKANBARU
Status: Rawat Inap
```

**DM WhatsApp Otomatis ke HP Petugas (Kak Siti — `NEW_ASSIGNMENT`):**
```text
*Pemberitahuan Tugas Baru Jasa Raharja*

Yth. Petugas: Kak Siti
Terdapat laporan korban baru yang perlu diverifikasi:

- No Tiket: JR-8F2A1C
- Korban: Budi Santoso
- RS: RS SYAFIRA - PEKANBARU
- Kondisi: Rawat Inap
- Batas Kunjungan ke-1: 72 Jam

Silakan lakukan kunjungan fisik dan submit laporan melalui sistem.
```

### 4. Tampilan di Web
- Dalam **≤ 4 detik** (auto-polling), kasus `Budi Santoso` muncul di **Dashboard Petugas (Kak Siti)** dan **Dashboard Kabag** dengan status **Belum Dikunjungi** dan hitung mundur SLA 72 jam.

---

## Skenario 2 — Laporan Kecelakaan Tunggal (`Tunggal` → Otomatis `Diarsipkan`)

**Situasi:** Pihak RS melapor di grup **`JR - AB Panam`** untuk pasien kecelakaan tunggal. Sesuai aturan bisnis Jasa Raharja di sistem, laka tunggal dicatat sebagai arsip namun tidak masuk antrean kunjungan fisik.

### 1. Input di Grup WhatsApp (`JR - AB Panam`)
```text
#LAPORLAKA
Nama: Rian Saputra
NIK: 1471098765432100
Umur: 24
Jenis Laka: Tunggal
Alamat: Jl. HR Soebrantas Panam
Tgl Laka: 27/11/2026
Tgl Masuk: 27/11/2026
TKP: Jl. HR Soebrantas Panam
Status: Luka Ringan
```

### 2. Proses di Backend & Database
1. Singkatan grup `JR - AB Panam` dikenali sebagai **`RS AWAL BROS PANAM - PEKANBARU`**.
2. Karena `Jenis Laka: Tunggal`:
   - `cases.status_pemantauan = 'Diarsipkan'`
   - `cases.status_keterjaminan = 'Belum Dikonfirmasi'`
   - `cases.assigned_officer_id = NULL` (**tidak** menugaskan petugas)
   - **Tidak** membuat baris di tabel `visits` dan **tidak** mengirim DM WA ke petugas.

### 3. Output Balasan Bot di Grup `JR - AB Panam`
```text
Laporan berhasil diterima!

Nomor Tiket: JR-4D9E10
Keterjaminan: Belum Dikonfirmasi
Nama Korban: Rian Saputra
RS: RS AWAL BROS PANAM - PEKANBARU
Status: Luka Ringan
Tindak Lanjut: Diarsipkan — laka tunggal tidak ditindaklanjuti Jasa Raharja.
```

---

## Skenario 3 — Pengingat SLA Bertahap (`24 Jam`, `12 Jam`, `3 Jam`) & Keterlambatan (`Overdue`)

**Situasi:** Melanjutkan **Skenario 1** (`JR-8F2A1C`, batas kunjungan: **30 Nov 2026 pukul 08:00:00 WIB**). Misalkan Kak Siti belum sempat melakukan kunjungan hingga mendekati batas waktu.

### Kronologi Pemeriksaan Scheduler (Jalan Otomatis Tiap 15 Menit)

| Waktu Aktual (WIB) | Sisa Waktu | Aksi Sistem (`notificationScheduler`) | Status di `notification_logs` |
| :--- | :--- | :--- | :--- |
| **27 Nov 08:00** – **29 Nov 07:59** | > 24 jam | Belum masuk jendela pengingat; tidak kirim pesan | - |
| **29 Nov 08:15 WIB** | ~23 jam 45 mnt (`<= 24 jam`) | Kirim DM WA **`REMINDER_24H`** (hanya 1x) | `SENT` (`REMINDER_24H`) |
| **29 Nov 20:15 WIB** | ~11 jam 45 mnt (`<= 12 jam`) | Kirim DM WA **`REMINDER_12H`** (hanya 1x) | `SENT` (`REMINDER_12H`) |
| **30 Nov 05:15 WIB** | ~2 jam 45 mnt (`<= 3 jam`) | Kirim DM WA **`REMINDER_3H`** (hanya 1x) | `SENT` (`REMINDER_3H`) |
| **30 Nov 08:01 WIB** | Lewat batas (`<= 0 jam`) | Stop pengingat WA; kasus ditandai **`is_overdue = 1`** di dashboard | Tetap tersimpan tanpa duplikat |

### Isi DM WhatsApp Pengingat yang Diterima Petugas
```text
*PENGINGAT BATAS WAKTU KUNJUNGAN*

Yth. Petugas: Kak Siti

- No Tiket: JR-8F2A1C
- Korban: Budi Santoso
- RS: RS SYAFIRA - PEKANBARU
- Batas Kunjungan: 2026-11-30 08:00:00 WIB

Segera lakukan kunjungan fisik dan submit laporan melalui sistem.
```

> **Apa yang terjadi jika petugas baru submit pada 30 Nov pukul 10:00 WIB (lewat 2 jam)?**
> Laporan tetap diterima, tetapi kolom `visits.status_kunjungan` otomatis tercatat sebagai **`Selesai Terlambat`** dan masuk ke perhitungan evaluasi kepatuhan SLA di Dashboard Kabag.

---

## Skenario 4 — Kunjungan Fisik Tepat Waktu (Dalam Radius RS) & Pemantauan Berkelanjutan

**Situasi:** Pada **28 Nov 2026 pukul 10:00 WIB** (masih dalam batas 72 jam), Kak Siti datang ke `RS SYAFIRA - PEKANBARU` untuk mengunjungi `Budi Santoso`.

### 1. Aksi Petugas di Web (`/petugas/kunjungan/:id`)
- Mengunci titik GPS perangkat: `0.498500, 101.454900`.
- Mengambil foto dokumentasi (otomatis terstempel watermark nama petugas, RS, waktu WIB, dan koordinat GPS).
- Mencentang 3 checklist SOP (`Komunikasi Keluarga`, `Edukasi Santunan`, `Arahan LP`), mengisi catatan klinis, dan memilih kondisi **`Rawat Inap`** (masih dirawat).

### 2. Proses di Backend (`POST /api/visits/:visitId/submit`)
1. **Hitung Jarak Haversine:** Jarak koordinat petugas ke titik `RS SYAFIRA - PEKANBARU` (`0.498300, 101.454800`) = **`25 meter`** (di dalam batas radius `200 meter`).
2. **Evaluasi SLA:** Waktu submit (`28 Nov 10:00`) <= jadwal (`30 Nov 08:00`) → **`Selesai Tepat Waktu`**.
3. **Jadwal Kunjungan Berikutnya:** Karena kondisi masih `Rawat Inap` (belum terminal), sistem mengubah `cases.status_pemantauan = 'Pemantauan Aktif'` dan **otomatis membuat `visits` ke-2** (`status_kunjungan = 'Menunggu'`, batas waktu baru **+72 jam** sejak waktu submit: `01 Des 2026 10:00 WIB`).

### 3. Response Sistem
```json
{
  "success": true,
  "message": "Kunjungan berhasil disubmit.",
  "status_sla": "Selesai Tepat Waktu",
  "jarak_dari_rs_meter": 25,
  "hospital_radius_meter": 200,
  "is_outside_hospital_radius": false,
  "verification_alert": null
}
```

---

## Skenario 5 — Kunjungan di Luar Radius RS (*Soft Geofence* > 200 Meter)

**Situasi:** Saat Kak Siti berada di lantai gedung RS yang tertutup beton tebal, sinyal GPS meleset sejauh **340 meter** dari titik pusat RS (melebihi radius 200m).

### Proses & Perilaku Sistem
- Sistem **tidak memblokir** penyimpanan laporan agar pekerjaan lapangan tidak terhambat oleh pantulan sinyal GPS gedung (*soft geofence*).
- Kunjungan tetap tersimpan (`Selesai Tepat Waktu` / `Selesai Terlambat`), namun `jarak_dari_rs_meter = 340` disimpan di database dan sistem memberi penanda verifikasi manual bagi Kabag:

```json
{
  "success": true,
  "message": "Kunjungan berhasil disubmit dengan catatan lokasi di luar radius RS.",
  "status_sla": "Selesai Tepat Waktu",
  "jarak_dari_rs_meter": 340,
  "hospital_radius_meter": 200,
  "is_outside_hospital_radius": true,
  "verification_alert": "Lokasi GPS berada di luar radius RS (jarak 340 meter, batas 200 meter). Perlu verifikasi manual."
}
```

---

## Skenario 6 — Rujukan Korban Antar-RS + Handoff Petugas & Notifikasi WA Otomatis

**Situasi:** Pada kunjungan ke-2, `Budi Santoso` membutuhkan tindakan bedah lanjutan sehingga dirujuk dari **`RS SYAFIRA - PEKANBARU`** (Kak Siti) ke **`RSUD ARIFIN ACHMAD - PEKANBARU`** (yang di-plotting ke **Pak Ipul**).

### 1. Aksi Petugas Asal (Kak Siti)
- Pada form pemantauan/kunjungan, Kak Siti memilih kondisi **`Dirujuk`** (`Dirujuk ke RS Lain`), memilih RS tujuan **`RSUD ARIFIN ACHMAD - PEKANBARU`**, mengisi alasan rujukan *"Butuh bedah saraf lanjutan"*, melampirkan GPS & foto bukti, lalu klik **Simpan**.

### 2. Proses Transaksi di Backend (`visits.js`)
1. Menutup kunjungan ke-2 milik Kak Siti di RS Syafira (`Selesai Tepat Waktu`).
2. Mencari petugas aktif di RS tujuan (`RSUD ARIFIN ACHMAD - PEKANBARU`) → ditemukan **Pak Ipul**.
3. Mengubah data utama `cases`:
   - `hospital_id` & `rumah_sakit` berpindah ke **`RSUD ARIFIN ACHMAD - PEKANBARU`**.
   - `assigned_officer_id` berpindah dari Kak Siti ke **Pak Ipul**.
   - `status_kondisi = 'Dirujuk ke RS Lain'`, `status_pemantauan = 'Pemantauan Aktif'`.
4. Mencatat jejak handoff ke tabel `case_referrals` (RS asal, RS tujuan, petugas asal, petugas baru, alasan & catatan).
5. Membuat jadwal **`visits` ke-3** (`Menunggu`, batas SLA **+72 jam**) untuk ditindaklanjuti Pak Ipul di RSUD Arifin Achmad.

### 3. Output DM WhatsApp Otomatis ke Petugas RS Tujuan (Pak Ipul)
```text
*Pemberitahuan Tugas Baru Jasa Raharja*

Yth. Petugas: Pak Ipul
Terdapat laporan korban baru yang perlu diverifikasi:

- No Tiket: JR-8F2A1C
- Korban: Budi Santoso
- RS: RSUD ARIFIN ACHMAD - PEKANBARU
- Kondisi: Dirujuk ke RS Lain
- Batas Kunjungan ke-1: 72 Jam

Silakan lakukan kunjungan fisik dan submit laporan melalui sistem.
```

### 4. Hak Akses setelah Rujukan
- **Pak Ipul (Petugas Baru):** Kasus `Budi Santoso` langsung muncul sebagai tugas aktif di daftar pemantauannya dan ia bisa menginput kunjungan ke-3.
- **Kak Siti (Petugas Lama):** Tidak bisa lagi menginput kunjungan baru pada kasus ini, **tetapi tetap bisa melihat detail kasus & foto bukti lama secara *read-only*** sebagai riwayat kerjanya.

---

## Skenario 7 — Rujukan ke RS Tanpa Petugas & *Override* Penugasan oleh Kabag

**Situasi:** Korban dirujuk ke RS yang kebetulan belum memiliki petugas aktif ter-plotting (atau Kabag ingin memindahkan penugasan rujukan ke petugas lain di RS tujuan).

### 1. Saat Petugas Asal Submit Rujukan
- Rujukan tetap tersimpan, jadwal visit baru tetap dibuat, tetapi `cases.assigned_officer_id = NULL` dan API menandai `"unassigned": true` (tidak ada DM WA yang keluar karena belum ada petugas).

### 2. Aksi Kabag di Dashboard Web
1. Kabag memastikan ada petugas yang di-plotting ke RS tujuan (lewat menu Direktori/Plotting Petugas bila belum ada).
2. Kabag memilih petugas pengganti/tujuan pada detail rujukan kasus (`PATCH /api/cases/:caseId/referrals/:referralId/assignee`).
3. Backend meng-update `cases.assigned_officer_id` & `case_referrals.new_officer_id`, lalu **detik itu juga mengirim DM WhatsApp penugasan baru** ke petugas yang dipilih Kabag.

---

## Skenario 8 — Kasus Selesai / Kondisi Terminal (`Sudah Pulang`, `Selesai`, `Meninggal Dunia`)

**Situasi:** Pada kunjungan ke-3 di `RSUD ARIFIN ACHMAD - PEKANBARU`, dokter menyatakan `Budi Santoso` sudah sembuh dan diizinkan pulang.

### Proses & Hasil Akhir
1. Pak Ipul mengisi form kunjungan dengan kondisi **`Sudah Pulang`** (atau `Selesai` / `Meninggal Dunia`) beserta foto & GPS.
2. Backend menyimpan hasil kunjungan ke-3 (`Selesai Tepat Waktu`).
3. Karena status termasuk `TERMINAL_STATUSES` (`Selesai`, `Meninggal Dunia`, `Sudah Pulang`):
   - `cases.status_pemantauan` berubah menjadi **`Selesai Dipantau`**.
   - Sistem **tidak membuat** jadwal kunjungan ke-4.
   - Scheduler SLA berhenti memantau kasus ini, dan beban kasus aktif Pak Ipul berkurang 1.

---

## Skenario 9 — Input Kasus Manual dari Web & Pembaruan Guarantee Letter (GL)

### A. Input Kasus Manual (`POST /api/cases`)
Digunakan apabila informasi korban masuk dari luar grup WA (misalnya data IRSMS Korlantas Polri atau temuan langsung petugas di IGD):
- **Jika diinput oleh Petugas:** Hanya diizinkan memilih RS yang memang di-plotting ke dirinya; kasus langsung ditugaskan ke petugas penginput dan dibuatkan jadwal visit +72 jam (tanpa kirim WA karena petugas itu sendiri yang menginput).
- **Jika diinput oleh Kabag:** Bebas memilih RS aktif mana saja; sistem otomatis menjalankan `autoAssign` ke petugas RS terkait dan membuat jadwal visit +72 jam.

### B. Pembaruan Status Keterjaminan & No. GL (`PATCH /api/cases/:id/keterjaminan`)
- Setelah berkas Laporan Polisi (LP) diverifikasi, Petugas penanggung jawab atau Kabag dapat memperbarui status keterjaminan dari `Belum Dikonfirmasi` menjadi **`Terjamin JR`** sekaligus mencatat Nomor GL (`no_gl`) dan Tanggal GL (`tgl_gl` format `DD/MM/YYYY`).

---

## Skenario 10 — Penanganan Error & Proteksi Salah Input di Bot WhatsApp

Sistem dirancang menolak input yang tidak valid tanpa menyentuh/mengotori database:

| Kondisi Input di WhatsApp | Respons Bot Secara Otomatis |
| :--- | :--- |
| **1. Kirim `#LAPORLAKA` lewat Chat Pribadi (DM)** *(saat `ALLOW_DM_REPORTS=false`)* | `"Laporan #LAPORLAKA hanya dapat dikirim melalui Grup WhatsApp Rumah Sakit yang terdaftar."` |
| **2. Nama korban dikosongkan** | `"Format Belum Lengkap: Nama wajib diisi.\nKetik #FORMAT untuk melihat format laporan yang benar."` |
| **3. Tanggal tidak valid** *(misal `31/04/2026` atau pakai strip `27-11-2026`)* | `"Format tanggal tidak valid. Gunakan format DD/MM/YYYY.\nKetik #FORMAT untuk melihat format laporan yang benar."` |
| **4. Nama grup tidak memuat RS yang dikenali** *(misal grup `"Koordinasi Laka Riau"` tanpa baris `RS:`)* | `"RS tidak diketahui. Pastikan nama grup memuat salah satu nama RS berikut, atau tambahkan baris \"RS: <nama rumah sakit>\" di dalam laporan:\n• RS AWAL BROS - PEKANBARU\n• RS SYAFIRA - PEKANBARU\n..."` |
| **5. Nama grup memuat 2 RS sekaligus (Ambigu)** *(misal `"Grup Laka Syafira & Hermina"`)* | Ditolak otomatis (tidak menebak salah satu RS) dan meminta penulisan baris `RS:` yang spesifik. |
| **6. Baris `RS:` di pesan berbeda dengan RS nama grup** *(misal di grup `Grup Laka Syafira` tapi isi teks `RS: RS Hermina`)* | `"RS di pesan (RS UMUM HERMINA PEKANBARU) berbeda dengan RS grup (RS SYAFIRA - PEKANBARU).\nHapus baris RS: dari pesan atau sesuaikan dengan nama grup."` |

---

## Ringkasan Matriks Seluruh Skenario

| No | Skenario | Status Pemantauan Kasus | Jadwal Visit Baru (+72j)? | Notifikasi DM WA ke Petugas? |
| :-: | :--- | :--- | :-: | :-: |
| **1** | Laporan WA Grup Normal (`Tidak Tunggal`) | `Belum Dikunjungi` | Ya (Visit #1) | **Ya** (ke petugas RS) |
| **2** | Laporan WA Grup Laka `Tunggal` | `Diarsipkan` | Tidak | **Tidak** |
| **3** | Mendekati Batas SLA (Sisa <= 24j / 12j / 3j) | Tetap (`Belum Dikunjungi` / `Pemantauan Aktif`) | Tidak | **Ya** (maks 1x per tahap) |
| **4** | Submit Kunjungan — Pasien Masih Dirawat (<= 200m) | `Pemantauan Aktif` | Ya (Visit berikutnya) | Tidak |
| **5** | Submit Kunjungan — Luar Radius RS (> 200m) | Sesuai kondisi + `verification_alert` | Sesuai kondisi | Tidak |
| **6** | Submit Kunjungan — `Dirujuk ke RS Lain` | `Pemantauan Aktif` (pindah ke RS tujuan) | Ya (di RS tujuan) | **Ya** (ke petugas RS tujuan) |
| **7** | Override Petugas Rujukan oleh Kabag | `Pemantauan Aktif` | Pakai visit aktif | **Ya** (ke petugas baru) |
| **8** | Submit Kunjungan — `Sudah Pulang` / `Selesai` / `MD` | `Selesai Dipantau` | **Tidak** (Berhenti) | Tidak |
| **9** | Input Kasus Manual dari Dashboard Web | `Belum Dikunjungi` (atau `Diarsipkan` jika Tunggal) | Ya (jika bukan Tunggal) | Tidak |
| **10** | Format Salah / DM / RS Tidak Dikenal / RS Ambigu | Tidak disimpan ke DB | Tidak | Tidak (balas koreksi di grup/chat) |
