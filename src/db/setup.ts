import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createPool, getDatabaseUrl } from './pool.js';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(__dirname, '../../db/migrations');

interface PgError extends Error {
  code?: string;
}

/**
 * Memastikan database target ada. Jika Postgres mengembalikan kode 3D000
 * (database belum ada), script terhubung ke database maintenance `postgres`
 * untuk membuat database target secara otomatis demi reproducibility.
 */
async function ensureDatabaseExists(databaseUrl: string): Promise<void> {
  const testClient = new Client({ connectionString: databaseUrl });
  try {
    await testClient.connect();
    await testClient.end();
  } catch (err) {
    const pgErr = err as PgError;
    if (pgErr.code !== '3D000') {
      throw err;
    }

    const parsed = new URL(databaseUrl);
    const targetDb = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!/^[A-Za-z0-9_]+$/.test(targetDb)) {
      throw new Error(`Nama database tidak valid untuk pembuatan otomatis: "${targetDb}"`);
    }

    parsed.pathname = '/postgres';
    const adminClient = new Client({ connectionString: parsed.toString() });
    try {
      await adminClient.connect();
      await adminClient.query(`CREATE DATABASE "${targetDb}"`);
      console.log(`[db:setup] Database "${targetDb}" berhasil dibuat.`);
    } finally {
      await adminClient.end();
    }
  }
}

/**
 * Menjalankan seluruh file migrasi SQL di /db/migrations secara urut dan idempoten.
 * Setiap file migrasi dicatat di tabel `schema_migrations` dalam satu transaksi.
 */
async function runMigrations(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const entries = await fs.readdir(MIGRATIONS_DIR, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();

  if (sqlFiles.length === 0) {
    console.log('[db:setup] Tidak ada file migrasi di db/migrations.');
    return;
  }

  const appliedRes = await pool.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations'
  );
  const applied = new Set(appliedRes.rows.map((row) => row.filename));

  for (const filename of sqlFiles) {
    if (applied.has(filename)) {
      console.log(`[db:setup] Skip (sudah diterapkan): ${filename}`);
      continue;
    }

    const fullPath = path.join(MIGRATIONS_DIR, filename);
    const sql = await fs.readFile(fullPath, 'utf-8');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      console.log(`[db:setup] Migrasi berhasil diterapkan: ${filename}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

async function main(): Promise<void> {
  const databaseUrl = getDatabaseUrl();
  await ensureDatabaseExists(databaseUrl);

  const pool = createPool(databaseUrl);
  try {
    await runMigrations(pool);
    console.log('[db:setup] Setup database selesai.');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[db:setup] Gagal: ${message}`);
  process.exit(1);
});
