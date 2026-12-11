import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { createPool } from '../db/pool.js';
import { embedPassages, getEmbeddingConfig, toPgVectorLiteral } from '../rag/embeddings.js';
import type { ChunkRecord, SourcesManifest } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const SOURCES_PATH = path.join(ROOT_DIR, 'data', 'sources.json');
const CHUNKS_PATH = path.join(ROOT_DIR, 'data', 'processed', 'chunks.jsonl');

const BATCH_SIZE = 16;

function getTsvConfig(): 'indonesian' | 'simple' {
  const cfg = (process.env.TSV_CONFIG ?? 'indonesian').trim().toLowerCase();
  return cfg === 'simple' ? 'simple' : 'indonesian';
}

async function upsertDocuments(
  pool: pg.Pool,
  manifest: SourcesManifest
): Promise<Map<string, number>> {
  const slugToDbId = new Map<string, number>();

  for (const doc of manifest.sources) {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO documents (
         nama_peraturan, nomor, tahun, jenis, status_berlaku,
         url_sumber, tanggal_diambil, lisensi, hash_file
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (nama_peraturan, nomor, tahun)
       DO UPDATE SET
         jenis = EXCLUDED.jenis,
         status_berlaku = EXCLUDED.status_berlaku,
         url_sumber = EXCLUDED.url_sumber,
         tanggal_diambil = EXCLUDED.tanggal_diambil,
         lisensi = EXCLUDED.lisensi,
         hash_file = EXCLUDED.hash_file
       RETURNING id`,
      [
        doc.nama_peraturan,
        doc.nomor,
        doc.tahun,
        doc.jenis,
        doc.status_berlaku,
        doc.url_sumber,
        doc.tanggal_diambil,
        doc.lisensi,
        doc.hash_file,
      ]
    );
    slugToDbId.set(doc.id, Number(res.rows[0]!.id));
  }

  return slugToDbId;
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  const tsvConfig = getTsvConfig();
  const embConfig = getEmbeddingConfig();

  const manifest = JSON.parse(await fs.readFile(SOURCES_PATH, 'utf-8')) as SourcesManifest;
  const rawJsonl = await fs.readFile(CHUNKS_PATH, 'utf-8');
  const allChunks = rawJsonl
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ChunkRecord);

  console.log(
    `[data:index] Memulai indexing ${allChunks.length} chunk | embedding=${embConfig.provider}:${embConfig.model} | tsv=${tsvConfig} | force=${force}`
  );

  const pool = createPool();
  try {
    const slugToDbId = await upsertDocuments(pool, manifest);

    // Muat state chunk yang sudah ada di DB agar mendukung idempotency & resume
    const existingRes = await pool.query<{
      id: string;
      chunk_id: string | null;
      hash: string | null;
      has_embedding: boolean;
    }>(
      `SELECT id,
              metadata->>'chunk_id' AS chunk_id,
              metadata->>'hash' AS hash,
              (embedding IS NOT NULL) AS has_embedding
       FROM chunks`
    );

    const existingByChunkId = new Map<
      string,
      { dbId: number; hash: string | null; hasEmbedding: boolean }
    >();
    for (const row of existingRes.rows) {
      if (row.chunk_id) {
        existingByChunkId.set(row.chunk_id, {
          dbId: Number(row.id),
          hash: row.hash,
          hasEmbedding: row.has_embedding,
        });
      }
    }

    const toProcess: ChunkRecord[] = [];
    let skippedCount = 0;

    for (const chunk of allChunks) {
      const existing = existingByChunkId.get(chunk.chunk_id);
      if (!force && existing && existing.hash === chunk.hash && existing.hasEmbedding) {
        skippedCount += 1;
      } else {
        toProcess.push(chunk);
      }
    }

    console.log(
      `[data:index] Resume check: ${skippedCount} chunk sudah terindeks up-to-date, ${toProcess.length} chunk perlu diproses.`
    );

    let inserted = 0;
    let updated = 0;

    for (let start = 0; start < toProcess.length; start += BATCH_SIZE) {
      const batch = toProcess.slice(start, start + BATCH_SIZE);
      const vectors = await embedPassages(batch.map((c) => c.text));

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        for (let i = 0; i < batch.length; i++) {
          const chunk = batch[i]!;
          const vec = vectors[i];
          if (!vec) {
            throw new Error(`Vector kosong untuk chunk ${chunk.chunk_id}`);
          }
          const dbDocId = slugToDbId.get(chunk.document_id);
          if (!dbDocId) {
            throw new Error(`document_id tidak ditemukan di manifest: ${chunk.document_id}`);
          }

          const vecLiteral = toPgVectorLiteral(vec);
          const fullMeta = {
            ...chunk.metadata,
            chunk_id: chunk.chunk_id,
            hash: chunk.hash,
            document_slug: chunk.document_id,
            section_type: chunk.section_type,
          };

          // Bobot A ('simple') untuk identitas pasal/akronim agar tidak terpotong stemmer,
          // Bobot B (tsvConfig: 'indonesian' atau 'simple') untuk isi regulasi.
          const pasalHeaderText = `${chunk.nama_peraturan} Pasal ${chunk.pasal} ${chunk.ayat ? `Ayat ${chunk.ayat}` : ''}`;
          const existing = existingByChunkId.get(chunk.chunk_id);

          if (existing) {
            await client.query(
              `UPDATE chunks
               SET document_id = $1,
                   bab = $2,
                   bagian = $3,
                   pasal = $4,
                   ayat = $5,
                   judul_pasal = $6,
                   text = $7,
                   text_raw = $8,
                   token_count = $9,
                   embedding = $10::vector,
                   tsv = setweight(to_tsvector('simple', $11), 'A') || setweight(to_tsvector($12::regconfig, $7), 'B'),
                   rujukan_pasal = $13,
                   metadata = $14::jsonb
               WHERE id = $15`,
              [
                dbDocId,
                chunk.bab,
                chunk.bagian,
                chunk.pasal,
                chunk.ayat,
                chunk.judul_pasal,
                chunk.text,
                chunk.text_raw,
                chunk.token_count,
                vecLiteral,
                pasalHeaderText,
                tsvConfig,
                chunk.rujukan_pasal,
                JSON.stringify(fullMeta),
                existing.dbId,
              ]
            );
            updated += 1;
          } else {
            await client.query(
              `INSERT INTO chunks (
                 document_id, bab, bagian, pasal, ayat, judul_pasal,
                 text, text_raw, token_count, embedding, tsv, rujukan_pasal, metadata
               )
               VALUES (
                 $1, $2, $3, $4, $5, $6,
                 $7, $8, $9, $10::vector,
                 setweight(to_tsvector('simple', $11), 'A') || setweight(to_tsvector($12::regconfig, $7), 'B'),
                 $13, $14::jsonb
               )`,
              [
                dbDocId,
                chunk.bab,
                chunk.bagian,
                chunk.pasal,
                chunk.ayat,
                chunk.judul_pasal,
                chunk.text,
                chunk.text_raw,
                chunk.token_count,
                vecLiteral,
                pasalHeaderText,
                tsvConfig,
                chunk.rujukan_pasal,
                JSON.stringify(fullMeta),
              ]
            );
            inserted += 1;
          }
        }

        await client.query('COMMIT');
        const processedSoFar = Math.min(start + batch.length, toProcess.length);
        console.log(`[data:index] Batch selesai: ${processedSoFar}/${toProcess.length}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    // Hapus chunk usang jika korpus diperbarui
    const activeIds = new Set(allChunks.map((c) => c.chunk_id));
    const staleDbIds = [...existingByChunkId.entries()]
      .filter(([cid]) => !activeIds.has(cid))
      .map(([, val]) => val.dbId);

    if (staleDbIds.length > 0) {
      await pool.query('DELETE FROM chunks WHERE id = ANY($1::bigint[])', [staleDbIds]);
      console.log(`[data:index] Menghapus ${staleDbIds.length} chunk usang.`);
    }

    const totalRes = await pool.query<{ total: string }>('SELECT COUNT(*) AS total FROM chunks');
    console.log(
      `[data:index] Selesai. Inserted=${inserted}, Updated=${updated}, Skipped=${skippedCount}, Total di DB=${totalRes.rows[0]?.total ?? 0}`
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[data:index] Gagal: ${message}`);
  process.exit(1);
});
