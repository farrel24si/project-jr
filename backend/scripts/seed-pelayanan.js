#!/usr/bin/env node
/**
 * Seed akun Admin Pelayanan (Bagian Pelayanan) Jasa Raharja.
 * Jalankan dari folder backend:
 *   node scripts/seed-pelayanan.js
 * Atau dengan variabel environment:
 *   PELAYANAN_USERNAME=pelayanan PELAYANAN_PASSWORD=rahasia node scripts/seed-pelayanan.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const readline = require('readline');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');

const DEFAULT_USERNAME = 'pelayanan';

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  const username =
    process.env.PELAYANAN_USERNAME ||
    (await ask('Username Pelayanan (default: pelayanan): ')) ||
    DEFAULT_USERNAME;
  let password = process.env.PELAYANAN_PASSWORD;
  if (!password) {
    password = await ask('Password Pelayanan (min. 8 karakter): ');
    if (password.length < 8) {
      console.error('Password minimal 8 karakter.');
      process.exit(1);
    }
  }

  const conn = await pool.getConnection();
  try {
    const hash = await bcrypt.hash(password, 10);
    const [existing] = await conn.execute(
      'SELECT id, username, role FROM users WHERE username = ?',
      [username]
    );
    if (existing.length > 0) {
      console.log(`User "${username}" sudah ada (role: ${existing[0].role}). Update password & set admin_pelayanan? (y/N)`);
      const answer = await ask('');
      if (answer.toLowerCase() === 'y') {
        await conn.execute(
          'UPDATE users SET password_hash = ?, role = ?, is_active = 1 WHERE username = ?',
          [hash, 'admin_pelayanan', username]
        );
        console.log(`Akun Pelayanan "${username}" diperbarui.`);
      } else {
        console.log('Tidak ada perubahan.');
      }
      process.exit(0);
    }

    await conn.execute(
      'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
      [username, hash, 'admin_pelayanan']
    );
    console.log(`Akun Admin Pelayanan "${username}" berhasil dibuat.`);
  } catch (err) {
    console.error('Gagal seed Admin Pelayanan:', err.message);
    process.exit(1);
  } finally {
    conn.release();
    await pool.end();
  }
}

main();
