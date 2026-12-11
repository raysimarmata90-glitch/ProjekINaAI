import { createPool } from './pool.js';

interface ExtensionRow {
  extname: string;
  extversion: string;
}

interface TableRow {
  table_name: string;
}

interface IndexRow {
  indexname: string;
  tablename: string;
}

/**
 * Skrip verifikasi koneksi PostgreSQL, ekstensi pgvector, tabel, dan index inti.
 */
async function main(): Promise<void> {
  const pool = createPool();
  try {
    // 1. Verifikasi koneksi dasar (SELECT 1)
    const pingRes = await pool.query<{ ok: number }>('SELECT 1 AS ok');
    console.log('[db:verify] SELECT 1:', pingRes.rows[0]);

    // 2. Verifikasi ekstensi pgvector
    const extRes = await pool.query<ExtensionRow>(
      "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector'"
    );
    if (extRes.rows.length === 0) {
      throw new Error('Ekstensi pgvector belum terpasang di database.');
    }
    console.log('[db:verify] Extension vector:', extRes.rows[0]);

    // 3. Verifikasi tabel utama tersedia
    const tablesRes = await pool.query<TableRow>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('documents', 'chunks', 'query_logs')
       ORDER BY table_name`
    );
    console.log(
      '[db:verify] Tabel terdaftar:',
      tablesRes.rows.map((r) => r.table_name)
    );

    // 4. Verifikasi index HNSW & GIN tersedia
    const idxRes = await pool.query<IndexRow>(
      `SELECT indexname, tablename
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename IN ('documents', 'chunks', 'query_logs')
       ORDER BY tablename, indexname`
    );
    console.log('[db:verify] Indexes:', idxRes.rows);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[db:verify] Gagal: ${message}`);
  process.exit(1);
});
