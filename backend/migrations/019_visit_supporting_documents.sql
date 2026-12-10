-- Migration 019: Tambahkan kolom URL foto dokumen pendukung (Surat Rujukan & Surat Keterangan Kematian)
-- pada tabel visits agar tersinkronisasi lintas perangkat melalui server MySQL.
-- Target: MySQL 8 / MariaDB. Idempotent, aman dijalankan berulang.
-- Jalankan: mysql -u root -p db_monitoring_jr < migrations/019_visit_supporting_documents.sql

USE db_monitoring_jr;

-- visits.foto_surat_rujukan_url
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'visits'
    AND COLUMN_NAME = 'foto_surat_rujukan_url'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE visits ADD COLUMN foto_surat_rujukan_url VARCHAR(255) NULL AFTER foto_bukti_url;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- visits.foto_surat_kematian_url
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'visits'
    AND COLUMN_NAME = 'foto_surat_kematian_url'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE visits ADD COLUMN foto_surat_kematian_url VARCHAR(255) NULL AFTER foto_surat_rujukan_url;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Index untuk pencarian bukti foto rujukan
SET @idx_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'visits'
    AND INDEX_NAME = 'idx_visits_foto_surat_rujukan_url'
);
SET @sql = IF(@idx_exists = 0,
  'ALTER TABLE visits ADD KEY idx_visits_foto_surat_rujukan_url (foto_surat_rujukan_url);',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Index untuk pencarian bukti foto surat kematian
SET @idx_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'visits'
    AND INDEX_NAME = 'idx_visits_foto_surat_kematian_url'
);
SET @sql = IF(@idx_exists = 0,
  'ALTER TABLE visits ADD KEY idx_visits_foto_surat_kematian_url (foto_surat_kematian_url);',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
