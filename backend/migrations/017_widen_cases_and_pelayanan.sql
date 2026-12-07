-- Migration 017: resmikan role admin_pelayanan, ubah jenis_laka menjadi teks bebas, perlebar no_pelapor_wa
USE db_monitoring_jr;

ALTER TABLE users
  MODIFY COLUMN role ENUM('kabag', 'admin_pelayanan', 'petugas') NOT NULL DEFAULT 'petugas';

ALTER TABLE cases
  MODIFY COLUMN jenis_laka VARCHAR(150) NULL DEFAULT NULL;

ALTER TABLE cases
  MODIFY COLUMN no_pelapor_wa VARCHAR(100) NULL;
