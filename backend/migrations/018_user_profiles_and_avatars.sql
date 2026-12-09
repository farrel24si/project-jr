-- Migration 018: Sinkronisasi profil pejabat (Kabag/Pelayanan) & foto profil lintas perangkat ke MySQL.
-- Menambahkan kolom profil & avatar_url pada tabel users dan avatar_url pada tabel officers.
-- Target: MySQL 8 / MariaDB. Idempotent, aman dijalankan berulang.
-- Jalankan: mysql -u root -p db_monitoring_jr < migrations/018_user_profiles_and_avatars.sql

USE db_monitoring_jr;

-- users.nama_lengkap
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'nama_lengkap'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN nama_lengkap VARCHAR(150) NULL AFTER role;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.jabatan
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'jabatan'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN jabatan VARCHAR(100) NULL AFTER nama_lengkap;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.cabang
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'cabang'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN cabang VARCHAR(100) NULL AFTER jabatan;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.wilayah
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'wilayah'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN wilayah VARCHAR(100) NULL AFTER cabang;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.email
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'email'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN email VARCHAR(150) NULL AFTER wilayah;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.telepon
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'telepon'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN telepon VARCHAR(30) NULL AFTER email;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users.avatar_url
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'avatar_url'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN avatar_url VARCHAR(255) NULL AFTER telepon;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- officers.avatar_url
SET @col_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'officers'
    AND COLUMN_NAME = 'avatar_url'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE officers ADD COLUMN avatar_url VARCHAR(255) NULL AFTER email;',
  'SELECT 1;'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
