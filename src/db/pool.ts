import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

/**
 * Mengambil dan memvalidasi DATABASE_URL hanya dari environment (.env).
 * Tidak pernah menyimpan atau menggunakan fallback kredensial hardcoded.
 */
export function getDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL tidak ditemukan di environment. Salin .env.example menjadi .env dan isi DATABASE_URL.'
    );
  }

  if (databaseUrl.includes('<PASSWORD>')) {
    throw new Error(
      'DATABASE_URL masih berisi placeholder <PASSWORD>. Isi password PostgreSQL Anda di file .env.'
    );
  }

  return databaseUrl;
}

/**
 * Membuat instance pg.Pool menggunakan DATABASE_URL dari .env.
 */
export function createPool(connectionString = getDatabaseUrl()): pg.Pool {
  return new Pool({
    connectionString,
  });
}
