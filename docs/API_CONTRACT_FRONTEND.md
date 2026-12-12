# Kontrak API Frontend - Jasa Raharja Monitoring (ProjectReal)

Dokumen acuan integrasi untuk tim pengembang Frontend. Menggantikan mock `localStorage` menjadi panggilan HTTP REST API nyata.

---

## 1. Informasi Umum

- **Base URL Pengembangan**: `http://localhost:5000/api`
- **Header Standar**:
  ```http
  Authorization: Bearer <TOKEN_JWT>
  Content-Type: application/json
  ```
  *(Kecuali endpoint upload file yang menggunakan `multipart/form-data` tanpa manual `Content-Type`).*

### Format Standar Response

**Sukses (`200 OK` / `201 Created`):**
```json
{
  "success": true,
  "data": { ... }
}
```

**Gagal / Error (`400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`):**
```json
{
  "success": false,
  "message": "Pesan deskripsi kendala / validasi"
}
```

---

## 1.1 Health Check (`/health`)
- **Method / Endpoint**: `GET /health`
- **Auth**: Publik (tanpa token), khusus probe load balancer/hosting.
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "status": "ok",
      "database": "connected",
      "server_time": "2026-11-09T12:00:00.000Z",
      "uptime_seconds": 3600
    }
  }
  ```
- **Response 503 Service Unavailable**: API hidup, tetapi koneksi database gagal.
  ```json
  {
    "success": false,
    "data": {
      "status": "unhealthy",
      "database": "disconnected",
      "server_time": "2026-11-09T12:00:00.000Z",
      "uptime_seconds": 3600
    }
  }
  ```

---

## 2. Autentikasi (`/auth`)

### 2.1 Login Akun
- **Method / Endpoint**: `POST /auth/login`
- **Auth**: Publik (tanpa token)
- **Request Body**:
  ```json
  {
    "username": "andi",
    "password": "password123"
  }
  ```
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "token": "<TOKEN_JWT>",
    "user": {
      "userId": 2,
      "officerId": 1,
      "username": "andi",
      "role": "petugas",
      "nama": "Andi Pratama"
    }
  }
  ```
- **Catatan Frontend**:
  - Simpan `token` di Secure Storage / Cookie / Memory state.
  - Field `username` menerima **empat bentuk**: username (`andi`), email kedinasan petugas (`officers.email`), email akun (`users.email`), atau prefix email (`andi`).
  - Objek `user` pada response login juga memuat `email`, `telepon`, `nip`, `jabatan`, `cabang`, `wilayah`, dan `avatar_url`.
  - **Rate limit:** lebih dari 15 login gagal dalam 15 menit dari IP yang sama dibalas `429` dengan pesan `Terlalu banyak percobaan login gagal. Silakan coba lagi beberapa saat.` Percobaan yang berhasil mereset hitungan.
  - `username` dan `password` wajib bertipe string; tipe lain dibalas `400`.
  - Role yang tersedia: `'kabag'` (monitoring global seluruh kasus, audit *read-only* master data, serta override petugas rujukan), `'admin_pelayanan'` (monitoring global seluruh kasus, edit biodata korban, override petugas rujukan, serta CRUD penuh master data RS/petugas/plotting/user), dan `'petugas'` (akses tugas lapangan sesuai plotting RS).

### 2.2 Cek Sesi Akun Aktif
- **Method / Endpoint**: `GET /auth/me`
- **Auth**: Bearer Token
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "id": 2,
      "username": "andi",
      "role": "petugas",
      "last_login_at": "2026-11-09T10:00:00.000Z",
      "officer_id": 1,
      "nama": "Andi Pratama",
      "jabatan": "Petugas",
      "cabang": "Cabang Utama Riau",
      "wilayah": "Pekanbaru",
      "nip": "19930512 201902 1 004",
      "telepon": "081234567890",
      "email": "andi@jasaraharja.co.id",
      "avatar_url": "/uploads/avatars/AVATAR_U2_17337100001234.webp"
    }
  }
  ```

---

### 2.3 Logout
- **Method / Endpoint**: `POST /auth/logout`
- **Auth**: Publik / Stateless (tanpa wajib Bearer Token)
- **Response 200 OK**: `{ "success": true, "message": "Logout berhasil." }`
- **Catatan**: JWT bersifat stateless, jadi endpoint ini tidak mencabut token di server. Frontend tetap wajib menghapus token lokal. Endpoint ada agar pemanggilan logout dari frontend tidak berujung `404`.

---

### 2.4 Update Profil Akun Aktif (`PATCH /auth/profile`)
- **Method / Endpoint**: `PATCH /auth/profile`
- **Auth**: Bearer Token (`kabag`, `admin_pelayanan`, atau `petugas`)
- **Aturan Role**:
  - Role `kabag` & `admin_pelayanan`: dapat memperbarui `nama`, `jabatan`, `cabang`, `wilayah`, `email`, dan `telepon` (tersimpan ke kolom `users.*`, dan ikut menyinkronkan `officers` bila akun tertaut).
  - Role `petugas`: **hanya** dapat memperbarui `telepon` (`403` jika mengirim field selain `telepon`).
- **Response 200 OK**: `{ "success": true, "message": "Profil berhasil diperbarui.", "data": { ...profilTerbaru } }`

---

### 2.5 Unggah Foto Profil (`POST /auth/avatar`)
- **Method / Endpoint**: `POST /auth/avatar`
- **Auth**: Bearer Token
- **Content-Type**: `multipart/form-data` (field `avatar`: JPG, PNG, atau WebP maksimal **2 MB**; *magic bytes* diverifikasi).
- **Behavior**: Menyimpan file ke `uploads/avatars/AVATAR_U<userId>_<ts>.<ext>`, memperbarui `users.avatar_url` (dan `officers.avatar_url` bila tertaut), serta menghapus file avatar lama.
- **Response 200 OK**: `{ "success": true, "message": "Foto profil berhasil diperbarui.", "data": { "avatar_url": "/uploads/avatars/..." } }`

---

## 3. Data Kasus & Monitoring (`/cases`)

### 3.1 Ambil Daftar Kasus
- **Method / Endpoint**: `GET /cases`
- **Auth**: Bearer Token
- **Query Parameter**: Belum didukung pada route aktif. Daftar mengembalikan seluruh kasus yang diizinkan role; frontend lakukan filter tampilan lokal bila diperlukan.
- **Behavior Role**:
  - Role `kabag` dan `admin_pelayanan`: Mengembalikan seluruh laporan kasus di database.
  - Role `petugas`: Otomatis difilter menampilkan kasus yang ditugaskan kepadanya (`assigned_officer_id = req.user.officerId`), kasus rujukan asal miliknya, dan riwayat episode lintas RS dengan NIK yang sama.
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "data": [
      {
        "id": 10,
        "nomor_tiket": "JR-495DF7",
        "rumah_sakit": "RS Syafira Pekanbaru",
        "hospital_id": 1,
        "assigned_officer_id": 1,
        "assigned_officer_nama": "Andi Pratama",
        "nama_korban": "Budi Setiawan",
        "nik": "1471012345678901",
        "umur": 34,
        "jenis_laka": "Tidak Tunggal",
        "status_kondisi": "Rawat Inap",
        "status_pemantauan": "Pemantauan Aktif",
        "status_keterjaminan": "Terjamin JR",
        "no_gl": null,
        "tgl_gl": null,
        "waktu_lapor_wa": "2026-11-08T15:20:00.000Z",
        "created_at": "2026-11-08T15:20:00.000Z",
        "hospital_nama": "RS Syafira Pekanbaru",
        "hospital_lat": 0.49830000,
        "hospital_lng": 101.45480000,
        "hospital_radius": 200,
        "tugas_menunggu": 1,
        "jadwal_berikutnya": "2026-11-11T15:20:00.000Z",
        "is_overdue": 0
      }
    ]
  }
  ```
- **Catatan Frontend**:
  - Perhatikan tipe `DECIMAL`: pada JSON MySQL, kolom seperti `hospital_lat` dan `hospital_lng` dapat dikirim sebagai string numerik (mis. `"0.49830000"`). Frontend wajib melakukan konversi/validasi numerik sebelum dipakai menghitung jarak.
  - `jenis_laka` bersifat teks bebas (`VARCHAR(150) NULL`, default `'Belum Diketahui'`). Tidak ada lagi arsip otomatis untuk laka `'Tunggal'` maupun pelabelan `'Terjamin JR'` otomatis; seluruh laporan baru masuk antrean pemantauan aktif.
  - Setelah kunjungan berstatus terminal (`Selesai`, `Meninggal Dunia`, `Sudah Pulang`), `status_pemantauan` menjadi `Selesai Dipantau` dan tidak ada visit lanjutan.
  - **Visibilitas petugas:** petugas melihat kasus yang saat ini di-assign kepadanya, kasus yang pernah ia kunjungi atau rujuk, **dan** kasus episode lain milik korban dengan `NIK` 16 digit yang sama (riwayat read-only lintas RS). Aksi tulis (submit kunjungan, edit korban, update keterjaminan) tetap hanya untuk petugas yang sedang di-assign (serta `admin_pelayanan` pada endpoint edit kasus). `GET /cases/:id` dan `GET /uploads/:filename` memakai aturan akses baca yang sama.

### 3.1.1 Lookup Korban Berdasarkan NIK (`GET /cases/lookup-nik/:nik`)
- **Method / Endpoint**: `GET /cases/lookup-nik/:nik`
- **Auth**: Bearer Token (Role `kabag`, `admin_pelayanan`, atau `petugas`)
- **Rate limit**: Maksimal 60 permintaan per 10 menit per user/IP (`429 Too Many Requests` jika terlampaui).
- **Validasi**: `:nik` wajib tepat 16 digit angka (`^\d{16}$`); selain itu dibalas `400 Bad Request`.
- **Kegunaan**: Digunakan oleh form input korban manual (`FormInputKorbanModal`) untuk *auto-fill* identitas korban (nama, umur, jenis kelamin, telepon, alamat, TKP/`kronologi`, tanggal laka, RS terakhir, dan status terakhir) ketika NIK yang sama pernah tercatat sebelumnya.
- **Response 200 OK (Ditemukan)**:
  ```json
  {
    "success": true,
    "found": true,
    "data": {
      "id": 10,
      "nomor_tiket": "JR-495DF7",
      "nik": "1471012345678901",
      "nama_korban": "Budi Setiawan",
      "umur": 34,
      "jenis_kelamin": "Laki-laki",
      "telepon_korban": "081234567890",
      "alamat": "Jl. Sudirman No. 12",
      "tgl_laka": "29/10/2026",
      "tgl_masuk": "30/10/2026",
      "kronologi": "Simpang tiga Jl. Sudirman",
      "rumah_sakit": "RS Prima Pekanbaru",
      "hospital_id": 1,
      "status_kondisi": "Selesai",
      "status_pemantauan": "Selesai Dipantau",
      "waktu_lapor_wa": "2026-11-08T15:20:00.000Z",
      "created_at": "2026-11-08T15:20:00.000Z"
    }
  }
  ```
- **Response 200 OK (Belum Terdaftar)**:
  ```json
  {
    "success": true,
    "found": false,
    "data": null
  }
  ```

### 3.2 Detail Kasus & Riwayat Kunjungan
- **Method / Endpoint**: `GET /cases/:id`
- **Auth**: Bearer Token
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "case": {
        "id": 10,
        "nomor_tiket": "JR-495DF7",
        "rumah_sakit": "RS Syafira Pekanbaru",
        "hospital_id": 1,
        "nama_korban": "Budi Setiawan",
        "nik": "1471012345678901",
        "umur": 34,
        "jenis_laka": "Tunggal",
        "alamat": "Jl. Sudirman No. 12",
        "tgl_laka": "29/10/2026",
        "tgl_masuk": "30/10/2026",
        "kronologi": "Kecelakaan tunggal",
        "status_kondisi": "Rawat Inap",
        "waktu_lapor_wa": "2026-11-08T15:20:00.000Z",
        "assigned_officer_id": 1,
        "created_at": "2026-11-08T15:20:00.000Z"
      },
      "hospital": {
        "id": 1,
        "nama_rs": "RS Syafira Pekanbaru",
        "alamat": "Jl. Jend. Sudirman No.134",
        "latitude": 0.49830000,
        "longitude": 101.45480000,
        "radius_meter": 200
      },
      "assigned_officer": {
        "id": 1,
        "nama": "Andi Pratama"
      },
      "visits": [
        {
          "id": 15,
          "case_id": 10,
          "officer_id": null,
          "kunjungan_ke": 1,
          "jadwal_kunjungan": "2026-11-11T15:20:00.000Z",
          "waktu_aktual_kunjungan": null,
          "foto_bukti_url": null,
          "foto_surat_rujukan_url": null,
          "foto_surat_kematian_url": null,
          "status_kunjungan": "Menunggu",
          "is_overdue": 0
        }
      ],
      "referrals": [
        {
          "id": 4,
          "case_id": 10,
          "source_hospital_id": 1,
          "source_hospital_nama": "RS Syafira Pekanbaru",
          "target_hospital_id": 2,
          "target_hospital_nama": "RS Prima Pekanbaru",
          "previous_officer_id": 1,
          "previous_officer_nama": "Andi Pratama",
          "new_officer_id": 2,
          "new_officer_nama": "Budi Petugas",
          "referred_by_officer_id": 1,
          "referred_by_officer_nama": "Andi Pratama",
          "alasan_rujukan": "Memerlukan fasilitas lanjutan.",
          "catatan_rujukan": "Pasien stabil.",
          "status_rujukan": "Aktif",
          "created_at": "2026-11-09T18:00:00.000Z"
        }
      ]
    }
  }
  ```

### 3.3 Input Kasus Manual (`POST /cases`)
- **Method / Endpoint**: `POST /cases`
- **Auth**: Bearer Token (Role `kabag`, `admin_pelayanan`, atau `petugas`)
- **Request Body**:
  ```json
  {
    "hospital_id": 1,
    "nama_korban": "Siti Aminah",
    "nik": "1471012345678901",
    "umur": 28,
    "jenis_kelamin": "Perempuan",
    "alamat": "Jl. Tuanku Tambusai No. 45",
    "telepon_korban": "081234567890",
    "tgl_laka": "08/11/2026",
    "tgl_masuk": "09/11/2026",
    "kronologi": "Tabrakan roda dua di persimpangan",
    "jenis_laka": "Tidak Tunggal",
    "status_kondisi": "Rawat Inap",
    "ruangan_rs": "Kamar Mawar 03",
    "nomor_laporan": "LP/123/XI/2026",
    "status_keterjaminan": "Terjamin JR",
    "no_gl": "GL/001/XII/2026",
    "tgl_gl": "12/11/2026"
  }
  ```
  Field opsional terkait GL:
  - `status_keterjaminan`: default `'Belum Dikonfirmasi'` (tidak ada pemetaan otomatis menjadi `'Terjamin JR'` dari `jenis_laka`).
  - `no_gl` (maks 50 karakter), `tgl_gl` (format `DD/MM/YYYY` atau `YYYY-MM-DD`, tersimpan kanonis `DD/MM/YYYY`).
- **Aturan Bisnis & Validasi**:
  1. `hospital_id` dan `nama_korban` (maks 150 karakter) wajib diisi (`400` bila kosong, `422` bila melebihi panjang maksimum).
  2. `hospital_id` harus ada dan berstatus aktif (`404 Not Found` bila tidak aktif/tidak ada).
  3. Field opsional divalidasi: `nik` 16 digit angka, `umur` 0–150, `jenis_kelamin` (`'Laki-laki'` / `'Perempuan'`), `jenis_laka` teks bebas maks 150 karakter (default `'Belum Diketahui'`), `ruangan_rs` maks 150, `nomor_laporan` maks 100, `telepon_korban` maks 30, dan `status_kondisi` sesuai daftar status valid (`422` bila tidak cocok).
  4. Role `kabag` dan `admin_pelayanan`: Sistem otomatis memilih petugas yang di-plotting untuk RS tersebut (prioritas `is_primary`, lalu beban kasus aktif terkecil). Jika RS belum di-plotting, kasus tetap dibuat dengan `assigned_officer_id = null`.
  5. Role `petugas`: Petugas HANYA boleh menginput untuk RS yang aktif di-plotting ke dirinya (`403 Forbidden` jika RS di luar plotting tugasnya), dan kasus otomatis di-assign ke petugas penginput.
  6. Field `assigned_officer_id` atau `officer_id` pada request body diabaikan untuk mencegah eskalasi wewenang.
  7. Seluruh laporan baru (termasuk `Tunggal`) masuk pemantauan aktif (`status_pemantauan = 'Belum Dikunjungi'`), dibuatkan nomor tiket unik `JR-XXXXXX`, dan dijadwalkan visit ke-1 dengan batas SLA 72 jam ke depan dalam 1 transaksi database.
  8. `tgl_laka`, `tgl_masuk`, dan `tgl_gl` menerima `DD/MM/YYYY`, `YYYY-MM-DD`, atau ISO datetime (`YYYY-MM-DDTHH:mm...`), dan disimpan kanonis sebagai `DD/MM/YYYY`.
- **Response 201 Created**:
  ```json
  {
    "success": true,
    "data": {
      "case": {
        "id": 18,
        "nomor_tiket": "JR-58B241",
        "rumah_sakit": "RS Syafira Pekanbaru",
        "hospital_id": 1,
        "nama_korban": "Siti Aminah",
        "nik": "1471012345678901",
        "umur": 28,
        "jenis_kelamin": "Perempuan",
        "alamat": "Jl. Tuanku Tambusai No. 45",
        "telepon_korban": "081234567890",
        "tgl_laka": "08/11/2026",
        "tgl_masuk": "09/11/2026",
        "kronologi": "Tabrakan roda dua di persimpangan",
        "jenis_laka": "Tidak Tunggal",
        "status_kondisi": "Rawat Inap",
        "status_keterjaminan": "Terjamin JR",
        "no_gl": null,
        "tgl_gl": null,
        "ruangan_rs": "Kamar Mawar 03",
        "nomor_laporan": "LP/123/XI/2026",
        "assigned_officer_id": 1,
        "waktu_lapor_wa": "2026-11-09T18:00:00.000Z",
        "created_at": "2026-11-09T18:00:00.000Z"
      },
      "visit": {
        "id": 22,
        "case_id": 18,
        "kunjungan_ke": 1,
        "jadwal_kunjungan": "2026-11-12T18:00:00.000Z",
        "status_kunjungan": "Menunggu"
      },
      "assigned_officer": {
        "id": 1,
        "nama": "Andi Pratama"
      }
    }
  }
  ```

---

### 3.4 Update Keterjaminan & GL Kasus
- **Method / Endpoint**: `PATCH /cases/:id/keterjaminan`
- **Auth**: Bearer Token (Role `kabag`, `admin_pelayanan`, atau `petugas`)
- **Request Body**:
  ```json
  {
    "status_keterjaminan": "Terjamin JR",
    "no_gl": "GL/001/XII/2026",
    "tgl_gl": "12/11/2026"
  }
  ```
- **Aturan**:
  1. `status_keterjaminan` wajib dan harus salah satu: `'Belum Dikonfirmasi'`, `'Terjamin JR'` (`422` bila tidak; `'Dialihkan ke BPJS'` sudah tidak valid).
  2. `no_gl` opsional, maks 50 karakter; kirim `null` untuk mengosongkan. `tgl_gl` opsional format `DD/MM/YYYY` (tersimpan kanonis); format salah `422`.
  3. Field yang tidak dikirim tidak berubah (partial update).
  4. Petugas hanya boleh update kasus miliknya (`403` bila bukan assignee); `kabag` dan `admin_pelayanan` bebas. Kasus tidak ada `404`.
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "id": 18,
      "status_keterjaminan": "Terjamin JR",
      "no_gl": "GL/001/XII/2026",
      "tgl_gl": "12/11/2026"
    }
  }
  ```

---

### 3.5 Edit Biodata & Data Kejadian Korban (`PATCH /cases/:id`)
- **Method / Endpoint**: `PATCH /cases/:id`
- **Auth**: Bearer Token (Role `admin_pelayanan`, atau `petugas` yang sedang ter-assign ke kasus tersebut)
- **Request Body** (partial update):
  ```json
  {
    "nama_korban": "Budi Setiawan",
    "nik": "1471012345678901",
    "umur": 34,
    "jenis_kelamin": "Laki-laki",
    "telepon_korban": "081234567890",
    "alamat": "Jl. Sudirman No. 12",
    "tgl_laka": "29/10/2026",
    "tgl_masuk": "30/10/2026",
    "kronologi": "Tabrakan beruntun di Jl. Sudirman",
    "jenis_laka": "Tabrakan Depan-Belakang",
    "ruangan_rs": "Ruang Tulip 02",
    "nomor_laporan": "LP/123/XI/2026"
  }
  ```
- **Aturan**:
  1. Hanya memperbarui kolom utama pada tabel `cases` (`lokasi_kejadian` di payload dipetakan ke kolom `kronologi`; `usia` dipetakan ke `umur`).
  2. `tgl_laka` dan `tgl_masuk` mendukung format `DD/MM/YYYY` maupun `YYYY-MM-DD` / ISO (disimpan kanonis `DD/MM/YYYY`).
  3. Petugas hanya boleh mengubah kasus yang ter-assign kepadanya (`403` jika bukan assignee); `kabag` bersifat *read-only* (`403`); `admin_pelayanan` boleh mengubah seluruh kasus.

---

### 3.6 Aktivasi Pemantauan Kembali — Rawat Lanjutan (`POST /cases/:id/reactivate`)
- **Method / Endpoint**: `POST /cases/:id/reactivate`
- **Auth**: Bearer Token (Role `petugas` atau `admin_pelayanan`)
- **Request Body**: `{ "hospital_id": 1, "rumah_sakit": "RS Syafira Pekanbaru", "tanggal_masuk": "2026-12-09", "catatan": "Pasien kembali dirawat lanjutan" }`
- **Behavior**: Mengaktifkan kembali kasus yang sudah pulang ke status `Rawat Inap` / `Belum Dikunjungi`, mencatat log `[AKTIVASI_ULANG]` pada `visits` (tanpa menghitung sebagai kunjungan fisik SLA), dan menjadwalkan kunjungan baru (+72 jam). Menolak kasus `Meninggal Dunia` (`422`).

---

### 3.7 Perbarui Tanggal & Jam Meninggal Dunia (`PATCH /cases/:id/md-time`)
- **Method / Endpoint**: `PATCH /cases/:id/md-time`
- **Auth**: Bearer Token (Role `admin_pelayanan`, atau `petugas` assignee)
- **Request Body**: `{ "tanggal_meninggal": "2026-12-08", "jam_meninggal": "14:30", "dicatat_oleh": "Siti Petugas" }`
- **Behavior**: Memvalidasi format `YYYY-MM-DD` dan `HH:mm` (tidak boleh di masa depan, `422`), memperbarui marker `[MD] Tanggal: ... | Jam: ... | Dicatat Oleh: ...` pada catatan kunjungan terakhir di MySQL, dan memastikan kasus berstatus `Meninggal Dunia` / `Selesai Dipantau`.

---

## 4. Eksekusi Kunjungan Petugas (`/visits`)

### 4.1 Submit Laporan Kunjungan Fisik & Pemantauan (`/visits/:visitId/submit`)
- **Method / Endpoint**: `POST /visits/:visitId/submit`
- **Auth**: Bearer Token (Role `petugas`)
- **Content-Type**: `multipart/form-data`
- **Form Data Fields**:
  - `case_id` (number/string, Wajib): ID kasus yang bersangkutan.
  - `lat_petugas` (string/number, Wajib untuk `Kunjungan Langsung`, **Opsional untuk `Konfirmasi Telepon`**): Koordinat latitude saat petugas submit di RS (bila dikirim pada `Konfirmasi Telepon`, `lng_petugas` juga wajib lengkap dan valid).
  - `lng_petugas` (string/number, Wajib untuk `Kunjungan Langsung`, **Opsional untuk `Konfirmasi Telepon`**): Koordinat longitude saat petugas submit di RS.
  - `metode_pemantauan` (string, Opsional): `'Kunjungan Langsung'` atau `'Konfirmasi Telepon'` (jika mengandung `'Telepon'`, GPS & `foto_bukti` bersifat opsional; backend tetap menyimpan tag `[Metode: ...]` pada `catatan_kondisi`).
  - `catatan_kondisi` (string, Opsional): catatan hasil kunjungan/pemantauan korban (dapat memuat tag terstruktur `[Alasan Terlambat: ...]`, `[Telepon: ...]`, `[INFO_MD_TELEPON_BELUM_VERIFIKASI]`, `[MD]`, atau `[TOLAK_JAMINAN_JR]`).
  - `alasan_terlambat` (string, Opsional, maks. 500 karakter): alasan keterlambatan kunjungan (> 72 jam), disanitasi dan otomatis disimpan dalam tag `[Alasan Terlambat: ...]` di `catatan_kondisi` serta dikembalikan pada response JSON (`alasan_terlambat`).
  - `status_kondisi_terbaru` (string, Opsional): bila dikirim harus salah satu status berikut; bila kosong status kasus sebelumnya dipakai:
    - `'Rawat Inap'`, `'Luka Ringan'`, `'Luka Berat'` (legacy)
    - `'Masih Dirawat'`
    - `'Sudah Pulang'` (status terminal; tidak membuat visit lanjutan)
    - `'Meninggal Dunia'` (status terminal; tidak membuat visit lanjutan)
    - `'Belum Dapat Dikonfirmasi'`
    - `'Dirujuk ke RS Lain'` (wajib sertakan field rujukan berikut)
    - `'Selesai'` (status terminal legacy) 
  - `rujukan_hospital_id` (number/string, Wajib jika status `Dirujuk ke RS Lain`): ID RS tujuan aktif, harus berbeda dari RS kasus saat ini.
  - `alasan_rujukan` (string, opsional): alasan perpindahan.
  - `catatan_rujukan` (string, opsional): catatan rujukan.
  - `cek_komunikasi_keluarga` (boolean: `'true'` / `'false'`, Opsional; bila kosong tersimpan `false`)
  - `cek_edukasi_santunan` (boolean: `'true'` / `'false'`, Opsional; bila kosong tersimpan `false`)
  - `cek_arahan_lp` (boolean: `'true'` / `'false'`, Opsional; bila kosong tersimpan `false`)
  - `foto_bukti` (File binary image: `.jpg`, `.jpeg`, `.png`, atau `.webp`, 1 foto bukti kunjungan; maksimal 5 MB, divalidasi dengan pengecekan *magic bytes* di backend). SVG dan format lain ditolak.
  - `foto_surat_rujukan` (File binary image opsional: `.jpg`, `.jpeg`, `.png`, atau `.webp`, maks. 5 MB): foto/scan Surat Rujukan saat status `Dirujuk ke RS Lain`, tersimpan sebagai `foto_surat_rujukan_url` (`/uploads/SURAT_RUJUKAN_...`) dan dapat diakses melalui `GET /uploads/:filename` dengan token JWT.
  - `foto_surat_kematian` (File binary image opsional: `.jpg`, `.jpeg`, `.png`, atau `.webp`, maks. 5 MB): foto/scan Surat Keterangan Kematian saat kondisi `Meninggal Dunia`, tersimpan sebagai `foto_surat_kematian_url` (`/uploads/SURAT_KEMATIAN_...`) dan dapat diakses melalui `GET /uploads/:filename` dengan token JWT.
- **Aturan Bisnis Backend**:
  1. Petugas hanya boleh submit kunjungan yang ter-assign ke akunnya (`403 Forbidden` bila bukan).
  2. Untuk `Kunjungan Langsung` (atau saat koordinat dikirim pada `Konfirmasi Telepon`), GPS diperiksa terhadap koordinat RS menggunakan formula Haversine. Bila jarak > `radius_meter` RS, submit tetap diterima dan foto tetap disimpan; respons mengembalikan `is_outside_hospital_radius: true`, `jarak_dari_rs_meter`, `hospital_radius_meter`, dan `verification_alert` untuk verifikasi manual. Untuk `Konfirmasi Telepon` tanpa koordinat, kolom `lat_petugas`, `lng_petugas`, dan `jarak_dari_rs_meter` disimpan `null`.
  3. Evaluasi SLA otomatis:
     - Waktu submit <= jadwal: `status_sla = 'Selesai Tepat Waktu'`
     - Waktu submit > jadwal: `status_sla = 'Selesai Terlambat'`
  4. Auto-Next Visit: Bila `status_kondisi_terbaru` BUKAN status terminal (`'Selesai'`, `'Meninggal Dunia'`, `'Sudah Pulang'`), backend otomatis menjadwalkan kunjungan lanjutan ke-N+1 (`jadwal_kunjungan = waktu_submit + 72 Jam / 3 Hari`).
  5. Khusus `'Dirujuk ke RS Lain'`:
     - `rujukan_hospital_id` wajib; ditolak `422` bila kosong, sama dengan RS kasus, atau RS tujuan tidak aktif.
     - Dalam satu transaksi: visit sumber dicatat selesai, `cases.hospital_id`/`rumah_sakit`/`status_kondisi` pindah ke RS tujuan, petugas RS tujuan ter-assign otomatis (prioritas `is_primary`, beban kasus aktif terendah) dan menerima notifikasi DM WhatsApp otomatis. Bila RS tujuan tidak punya plotting aktif, kasus tetap pindah dengan `assigned_officer_id = null` (respons `referral.unassigned = true`; Kabag dapat override).
     - Visit baru ke-N+1 dibuat dengan SLA 72 jam sejak waktu rujukan, kecuali status terminal.
     - Tiket kasus `nomor_tiket` tidak berubah; riwayat tersimpan di tabel `case_referrals` (tampil di `GET /cases/:id`).
     - Follow-up kunjungan di RS asal otomatis berhenti.
- **Response 200 OK (Dalam Radius)**:
  ```json
  {
    "success": true,
    "message": "Kunjungan berhasil disubmit.",
    "status_sla": "Selesai Tepat Waktu",
    "jarak_dari_rs_meter": 42,
    "hospital_radius_meter": 200,
    "is_outside_hospital_radius": false,
    "verification_alert": null,
    "foto_bukti_url": "/uploads/VISIT_17300000001234.jpg",
    "foto_surat_rujukan_url": null,
    "foto_surat_kematian_url": null
  }
  ```
- **Response 200 OK (Di Luar Radius - Soft Geofence Alert)**:
  ```json
  {
    "success": true,
    "message": "Kunjungan berhasil disubmit dengan catatan lokasi di luar radius RS.",
    "status_sla": "Selesai Tepat Waktu",
    "jarak_dari_rs_meter": 850,
    "hospital_radius_meter": 200,
    "is_outside_hospital_radius": true,
    "verification_alert": "Lokasi GPS berada di luar radius RS (jarak 850 meter, batas 200 meter). Perlu verifikasi manual."
  }
  ```
- **Response 200 OK (Rujukan ke RS Lain)**:
  ```json
  {
    "success": true,
    "message": "Kunjungan berhasil disubmit.",
    "status_sla": "Selesai Tepat Waktu",
    "jarak_dari_rs_meter": 42,
    "hospital_radius_meter": 200,
    "is_outside_hospital_radius": false,
    "verification_alert": null,
    "referral": {
      "id": 4,
      "target_hospital_id": 2,
      "assigned_officer": { "id": 2, "nama": "Budi Petugas" },
      "unassigned": false
    }
  }
  ```

### 4.2 Override Petugas Rujukan (`PATCH /cases/:caseId/referrals/:referralId/assignee`)
- **Method / Endpoint**: `PATCH /cases/:caseId/referrals/:referralId/assignee`
- **Auth**: Bearer Token (Role `kabag` atau `admin_pelayanan`)
- **Request Body**:
  ```json
  { "officer_id": 3 }
  ```
- **Aturan**:
  1. Hanya mengubah `cases.assigned_officer_id` dan `case_referrals.new_officer_id`; field lain diabaikan.
  2. `officer_id` wajib berupa ID valid dan petugas harus punya plotting aktif (`officer_hospitals.is_active = 1`) di RS tujuan rujukan (`422` bila tidak).
  3. `previous_officer_id` di riwayat tetap menyimpan petugas asal. Hanya rujukan yang berstatus `'Aktif'` dan sesuai RS kasus saat ini (serta kasus belum selesai) yang dapat di-override (`422` bila rujukan lama/kasus sudah selesai). Petugas baru yang dipilih akan menerima notifikasi DM WhatsApp otomatis.
- **Response 200 OK**:
  ```json
  {
    "success": true,
    "message": "Petugas rujukan berhasil diperbarui.",
    "data": {
      "case_id": 10,
      "referral_id": 4,
      "assigned_officer": { "id": 3, "nama": "Citra Petugas" }
    }
  }
  ```
- **Error**: `401` tanpa token, `403` bukan `kabag`/`admin_pelayanan`, `404` kasus/rujukan tidak ada, `422` plotting/rujukan tidak valid.

### 4.3 Ambil Foto Bukti Kunjungan & Foto Profil
- **Bukti Kunjungan**: `GET /uploads/:filename` (nilai `foto_bukti_url` dari detail visit). `kabag` dan `admin_pelayanan` boleh membuka semua bukti; `petugas` hanya bukti pada kasus yang ter-assign kepadanya, kasus yang pernah dirujuk/dikunjunginya, atau episode NIK yang sama.
- **Foto Profil User/Petugas**: `GET /uploads/avatars/:filename` (nilai `avatar_url`). Dapat diakses oleh seluruh akun terautentikasi (dibutuhkan untuk menampilkan avatar petugas di direktori/detail serta foto profil akun sendiri).
- **Frontend**: Fetch sebagai `blob` dengan header `Authorization`, lalu gunakan object URL untuk pratinjau. URL tidak dapat langsung dipakai pada atribut `<img>` karena browser tidak mengirim Bearer token secara otomatis.
- **Error**: `401` tanpa token, `403` bukan pemilik tugas/kabag/admin_pelayanan, `404` data atau file tidak ada.

---

## 5. Master Data (tulis khusus role `admin_pelayanan`)

Semua endpoint berikut memerlukan Bearer Token. Endpoint `GET` rumah sakit/petugas dan plotting dapat dibaca seluruh akun terautentikasi (`kabag`, `admin_pelayanan`, `petugas`); semua perubahan rumah sakit, petugas, plotting, dan manajemen user hanya diizinkan untuk role `admin_pelayanan` (**`kabag` bersifat *read-only* pada master data**), dengan dua pengecualian untuk update mandiri (`PUT /officers/:id` nomor telepon untuk `petugas`, serta `PUT /users/:id` ganti `password` sendiri untuk `kabag` & `petugas`).

### 5.1 Rumah Sakit (`/hospitals`)
- `GET /hospitals` -> Default hanya RS aktif. `kabag` dan `admin_pelayanan` dapat meminta `?include_inactive=true` untuk menyertakan RS nonaktif. Respons `{ success, data: Hospital[] }`.
- `POST /hospitals` -> `admin_pelayanan`. Body wajib `nama_rs`, `latitude`, `longitude`, `radius_meter`; `alamat` opsional. `201` dengan objek `data`; `409` bila nama duplikat.
- `PUT /hospitals/:id` -> `admin_pelayanan`. Update penuh: `nama_rs`, `latitude`, `longitude`, `radius_meter` wajib; `alamat` opsional (kosong mengosongkan alamat), `is_active` boolean opsional. `200` objek `data`; `404` tidak ada; `409` nama duplikat.
- `DELETE /hospitals/:id` -> `admin_pelayanan`. Soft-delete (set `is_active=0`), bukan hapus fisik. `200` atau `404`.

### 5.2 Petugas Jasa Raharja (`/officers`)
- `GET /officers` -> Default petugas aktif; `kabag` dan `admin_pelayanan` dapat memakai `?include_inactive=true`. Respons berisi data petugas ditambah `username`, `role`, `akun_aktif` bila akun tertaut.
- `GET /officers/:id` -> Detail petugas (login; dapat membaca data petugas nonaktif), `404` bila tidak ada.
- `POST /officers` -> `admin_pelayanan`. Body wajib `nama`; opsional `nip`, `jabatan`, `telepon`, `email`, `wilayah`. `201`; `409` NIP/email duplikat.
- `PUT /officers/:id` -> `admin_pelayanan`. Partial update field petugas dan/atau boolean `is_active`, sekaligus menyinkronkan perubahan field profil & status aktif ke tabel `users` tertaut. `200` atau `404`. **Petugas hanya boleh memanggil endpoint ini untuk mengubah `telepon` dirinya sendiri** (`403` jika mengirim field selain `telepon` atau menyentuh petugas lain).
- `DELETE /officers/:id` -> `admin_pelayanan`. Soft-delete petugas dan menonaktifkan akun tertaut. `200` atau `404`.

### 5.3 Plotting Penugasan Petugas ke RS (`/officers/:id/hospitals`)
- `GET /officers/:id/hospitals` -> Login; daftar plotting aktif. `404` jika petugas tidak ada.
- `POST /officers/:officerId/hospitals` -> `admin_pelayanan`. Body `hospital_id` wajib, `is_primary` opsional (default `false`). `201` untuk relasi baru, `200` untuk reaktivasi/update; respons memuat `data` plotting.
- `DELETE /officers/:officerId/hospitals/:hospitalId` -> `admin_pelayanan`; menonaktifkan relasi (`ended_at` diisi, riwayat dipertahankan), `200` atau `404`.

### 5.4 Manajemen User Akun (`/users`)
Endpoint `GET` dapat diakses oleh `kabag` dan `admin_pelayanan`. Endpoint `POST` dan `DELETE` khusus `admin_pelayanan`. `PUT /users/:id` dapat dipakai `admin_pelayanan` secara penuh, atau dipakai `kabag`/`petugas` **hanya untuk mengganti `password` akunnya sendiri** (`403` bila menyentuh akun lain atau mengirim `role`, `officer_id`, `is_active`). Frontend tidak perlu dan tidak boleh memakai kredensial lain untuk mengganti password sendiri.
- `GET /users` -> Daftar akun, termasuk field petugas tertaut; password hash tidak dikirim.
- `POST /users` -> Body wajib `username`, `password`; `role` opsional (`'kabag'`, `'admin_pelayanan'`, `'petugas'`, default `'petugas'`). Untuk `role: 'petugas'`, `officer_id` wajib dan harus petugas aktif; untuk `kabag` / `admin_pelayanan` boleh `null`. `201`; `409` username duplikat.
- `PUT /users/:id` -> Update parsial `password`, `role`, `officer_id`, `is_active`. Tidak bisa menonaktifkan akun sendiri. `200`/`404`.
- `DELETE /users/:id` -> Soft-disable akun (`is_active=0`), tidak menghapus fisik; tidak bisa menonaktifkan akun sendiri. `200`/`404`.

---

## 6. Penanganan Notifikasi & SLA (Sisi Background)
- Ketika laporan masuk dari WhatsApp grup RS, sistem backend otomatis menugaskan petugas sesuai plotting RS dan mengirim pesan notifikasi ke WhatsApp nomor petugas (`62...`) untuk seluruh laporan baru.
- Petugas akan menerima pesan pengingat otomatis di WhatsApp saat sisa waktu SLA kunjungan berada di batas:
  - 24 Jam sebelum batas waktu.
  - 12 Jam sebelum batas waktu.
  - 3 Jam sebelum batas waktu.
- Frontend tidak perlu memicu push notifikasi; cukup mengonsumsi status kunjungan dan flag `is_overdue` dari API `/cases`.

---

## 7. Panduan Cepat & Aturan UI Frontend (Cheatsheet Penting)

Bagian ini merangkum aturan bisnis & validasi wajib untuk komponen UI frontend agar tidak kena error backend.

> **Penting:** Aplikasi ini TIDAK mengelola perhitungan biaya/plafon. Monitoring biaya ditangani aplikasi lain (JR-Care). Sistem ini hanya menyimpan nomor GL dan tanggal GL — tanpa nominal rupiah. Jangan buat form input biaya/kuitansi di frontend.

### 7.1 Data GL & Status Kasus (hanya teks, tanpa angka biaya)
1. Sistem tidak menampilkan label otomatis `"Terjamin JR"` / `"Tidak Terjamin JR"` pada UI maupun balasan Bot WA; seluruh kasus baru memiliki nilai default database `'Belum Dikonfirmasi'`.
2. Nomor & tanggal GL dapat disimpan lewat `PATCH /cases/:id/keterjaminan` (`no_gl` maks 50 karakter, `tgl_gl` format `DD/MM/YYYY`).
3. Tidak ada plafon, sisa saldo, atau status habis plafon di sistem ini.
4. Seluruh laporan masuk (termasuk laka tunggal) masuk antrean kunjungan aktif; bila terdapat baris arsip historis lama (`status_pemantauan: 'Diarsipkan'`), jangan tampilkan sebagai tugas aktif.

### 7.2 Tampilan Gambar Bukti Kunjungan (`/uploads/:filename`) & Avatar (`/uploads/avatars/:filename`)
- Jangan pakai `<img src="/uploads/..." />` langsung — endpoint butuh header `Authorization: Bearer <token>`.
- Ambil sebagai blob:

```javascript
const res = await fetch(`${API_BASE_URL}/uploads/${filename}`, {
  headers: { Authorization: `Bearer ${token}` }
});
const blob = await res.blob();
const imageUrl = URL.createObjectURL(blob);
// pasang ke <img src={imageUrl} /> lalu URL.revokeObjectURL saat unmount
```

### 7.3 Format Tanggal & Angka
- Tanggal pada database disimpan kanonis sebagai string `DD/MM/YYYY`. Endpoint `POST /cases`, `PATCH /cases/:id`, dan `POST /cases/:id/reactivate` menerima `DD/MM/YYYY`, `YYYY-MM-DD`, maupun ISO datetime.
- Nominal uang tidak lagi ada di kontrak API. Kalau butuh menampilkan angka lain (misal statistik jumlah kasus), gunakan angka murni dari respons.
