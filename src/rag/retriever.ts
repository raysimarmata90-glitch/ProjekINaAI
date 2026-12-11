import type pg from 'pg';
import { embedQuery, toPgVectorLiteral } from './embeddings.js';
import { rerankChunks, tokenizeContent, type RetrievedChunk } from './reranker.js';

export type RetrievalStrategy = 'dense' | 'lexical' | 'hybrid';

export interface RetrieveOptions {
  strategy?: RetrievalStrategy;
  topK?: number;
  useReranker?: boolean;
  includeRepealed?: boolean;
  followCrossRefs?: boolean;
  tsvConfig?: 'indonesian' | 'simple';
}

export interface ExplicitPasalQuery {
  pasal: string;
  ayat?: string;
  nomor?: string;
  tahun?: number;
}

interface DbChunkRow {
  db_id: string;
  chunk_id: string;
  document_db_id: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  jenis: string;
  status_berlaku: string;
  url_sumber: string;
  section_type: string;
  bab: string | null;
  bagian: string | null;
  pasal: string;
  ayat: string | null;
  text: string;
  text_raw: string;
  token_count: number;
  rujukan_pasal: string[];
  score?: number;
}

/**
 * Mengekstrak referensi "Pasal N" (dan opsional ayat/nomor/tahun) secara eksplisit dari query.
 */
export function extractExplicitPasalRef(query: string): ExplicitPasalQuery | null {
  const pasalMatch = query.match(/\bPasal\s+(\d+[A-Z]?)(?:\s+ayat\s+\(?(\d+[a-z]?)\)?)?/i);
  if (!pasalMatch) return null;

  const res: ExplicitPasalQuery = {
    pasal: pasalMatch[1]!.toUpperCase(),
  };
  if (pasalMatch[2]) {
    res.ayat = pasalMatch[2].toLowerCase();
  }

  // Tangkap pola nomor/tahun peraturan mis. "Nomor 39 Tahun 2025" atau "39/2025" atau "12/2012"
  const regLong = query.match(/(?:Nomor|No\.?)\s*(\d+)\s+Tahun\s+(\d{4})/i);
  const regSlash = query.match(/\b(\d{1,3})\/(20\d{2}|19\d{2})\b/);
  if (regLong) {
    res.nomor = regLong[1];
    res.tahun = Number.parseInt(regLong[2]!, 10);
  } else if (regSlash) {
    res.nomor = regSlash[1];
    res.tahun = Number.parseInt(regSlash[2]!, 10);
  }

  return res;
}

/**
 * Mengubah pertanyaan natural Bahasa Indonesia menjadi tsquery OR berbasis token konten
 * agar sinonim/kata tanya seperti "berapa" atau "maksimal" tidak menggagalkan seluruh query AND.
 */
export function buildLexicalOrQuery(query: string): string {
  const tokens = tokenizeContent(query);
  const safeTokens = [...new Set(tokens)]
    .map((t) => t.replace(/[^a-z0-9]/gi, ''))
    .filter((t) => t.length >= 2)
    .slice(0, 12);

  if (safeTokens.length === 0) return '';
  return safeTokens.join(' | ');
}

/**
 * Menggabungkan dua daftar ranking (dense dan lexical) dengan Weighted Reciprocal Rank Fusion (RRF).
 * Bobot dense=1.6 dan lexical=0.4 menjaga recall semantik yang tinggi sembari memberi boost pada kecocokan keyword.
 */
export function reciprocalRankFusion(
  denseList: RetrievedChunk[],
  lexicalList: RetrievedChunk[],
  k = 60,
  denseWeight = 1.6,
  lexicalWeight = 0.4
): RetrievedChunk[] {
  const merged = new Map<number, RetrievedChunk>();

  denseList.forEach((item, idx) => {
    const rrf = denseWeight / (k + idx + 1);
    merged.set(item.db_id, {
      ...item,
      rrf_score: rrf,
      base_score: rrf,
      match_source: 'hybrid',
    });
  });

  lexicalList.forEach((item, idx) => {
    const rrfAdd = lexicalWeight / (k + idx + 1);
    const prev = merged.get(item.db_id);
    if (prev) {
      const nextRrf = (prev.rrf_score ?? 0) + rrfAdd;
      merged.set(item.db_id, {
        ...prev,
        lexical_score: item.lexical_score,
        rrf_score: nextRrf,
        base_score: nextRrf,
        match_source: 'hybrid',
      });
    } else {
      merged.set(item.db_id, {
        ...item,
        rrf_score: rrfAdd,
        base_score: rrfAdd,
        match_source: 'hybrid',
      });
    }
  });

  return [...merged.values()].sort((a, b) => (b.rrf_score ?? 0) - (a.rrf_score ?? 0));
}

export function parsePasalRefTarget(refStr: string): { pasal: string; ayat?: string } | null {
  const m = refStr.match(/Pasal\s+(\d+[A-Z]?)(?:\s+ayat\s+\((\d+[a-z]?)\))?/i);
  if (!m) return null;
  return {
    pasal: m[1]!.toUpperCase(),
    ...(m[2] ? { ayat: m[2].toLowerCase() } : {}),
  };
}

function mapDbRow(
  row: DbChunkRow,
  source: RetrievedChunk['match_source'],
  scores: { dense_score?: number; lexical_score?: number; base_score: number }
): RetrievedChunk {
  return {
    db_id: Number(row.db_id),
    chunk_id: row.chunk_id,
    document_db_id: Number(row.document_db_id),
    nama_peraturan: row.nama_peraturan,
    nomor: row.nomor,
    tahun: Number(row.tahun),
    jenis: row.jenis,
    status_berlaku: row.status_berlaku,
    url_sumber: row.url_sumber,
    section_type: row.section_type,
    bab: row.bab,
    bagian: row.bagian,
    pasal: row.pasal,
    ayat: row.ayat,
    text: row.text,
    text_raw: row.text_raw,
    token_count: row.token_count,
    rujukan_pasal: row.rujukan_pasal ?? [],
    ...scores,
    match_source: source,
  };
}

const SELECT_CHUNK_COLUMNS = `
  c.id AS db_id,
  coalesce(c.metadata->>'chunk_id', 'chunk-' || c.id::text) AS chunk_id,
  c.document_id AS document_db_id,
  d.nama_peraturan,
  d.nomor,
  d.tahun,
  d.jenis,
  d.status_berlaku,
  d.url_sumber,
  coalesce(c.metadata->>'section_type', 'batang_tubuh') AS section_type,
  c.bab,
  c.bagian,
  c.pasal,
  c.ayat,
  c.text,
  c.text_raw,
  c.token_count,
  c.rujukan_pasal
`;

async function searchDense(
  pool: pg.Pool,
  queryVecLiteral: string,
  limit: number,
  includeRepealed: boolean
): Promise<RetrievedChunk[]> {
  const statusClause = includeRepealed ? '' : "AND d.status_berlaku = 'berlaku'";
  const res = await pool.query<DbChunkRow>(
    `SELECT ${SELECT_CHUNK_COLUMNS},
            (1 - (c.embedding <=> $1::vector)) AS score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.embedding IS NOT NULL ${statusClause}
     ORDER BY c.embedding <=> $1::vector ASC
     LIMIT $2`,
    [queryVecLiteral, limit]
  );

  return res.rows.map((r) => {
    const score = Number(r.score ?? 0);
    return mapDbRow(r, 'dense', { dense_score: score, base_score: score });
  });
}

async function searchLexical(
  pool: pg.Pool,
  orQuery: string,
  tsvConfig: 'indonesian' | 'simple',
  limit: number,
  includeRepealed: boolean
): Promise<RetrievedChunk[]> {
  if (!orQuery) return [];
  const statusClause = includeRepealed ? '' : "AND d.status_berlaku = 'berlaku'";
  const res = await pool.query<DbChunkRow>(
    `SELECT ${SELECT_CHUNK_COLUMNS},
            ts_rank_cd(c.tsv, to_tsquery($1::regconfig, $2), 32) AS score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.tsv @@ to_tsquery($1::regconfig, $2) ${statusClause}
     ORDER BY score DESC
     LIMIT $3`,
    [tsvConfig, orQuery, limit]
  );

  return res.rows.map((r) => {
    const score = Number(r.score ?? 0);
    return mapDbRow(r, 'lexical', { lexical_score: score, base_score: score });
  });
}

async function lookupExactPasal(
  pool: pg.Pool,
  explicit: ExplicitPasalQuery,
  includeRepealed: boolean
): Promise<RetrievedChunk[]> {
  const params: unknown[] = [explicit.pasal];
  const filters: string[] = ['UPPER(c.pasal) = UPPER($1)'];

  if (!includeRepealed) {
    filters.push("d.status_berlaku = 'berlaku'");
  }
  if (explicit.nomor) {
    params.push(explicit.nomor);
    filters.push(`d.nomor = $${params.length}`);
  }
  if (explicit.tahun) {
    params.push(explicit.tahun);
    filters.push(`d.tahun = $${params.length}`);
  }

  const res = await pool.query<DbChunkRow>(
    `SELECT ${SELECT_CHUNK_COLUMNS}
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE ${filters.join(' AND ')}
     ORDER BY
       CASE WHEN coalesce(c.metadata->>'section_type', 'batang_tubuh') = 'batang_tubuh' THEN 0 ELSE 1 END,
       c.id ASC
     LIMIT 6`,
    params
  );

  return res.rows.map((r) => {
    const ayatMatch = explicit.ayat && r.ayat === explicit.ayat ? 1.0 : 0.85;
    return mapDbRow(r, 'exact_pasal', { base_score: ayatMatch });
  });
}

async function expandCrossReferencesOneHop(
  pool: pg.Pool,
  seedChunks: RetrievedChunk[],
  includeRepealed: boolean,
  maxExtra = 2
): Promise<RetrievedChunk[]> {
  const existingDbIds = new Set(seedChunks.map((c) => c.db_id));
  const extra: RetrievedChunk[] = [];
  const statusClause = includeRepealed ? '' : "AND d.status_berlaku = 'berlaku'";

  for (const seed of seedChunks.slice(0, 3)) {
    if (extra.length >= maxExtra) break;
    for (const ref of seed.rujukan_pasal ?? []) {
      if (extra.length >= maxExtra) break;
      const target = parsePasalRefTarget(ref);
      if (!target) continue;

      const res = await pool.query<DbChunkRow>(
        `SELECT ${SELECT_CHUNK_COLUMNS}
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.document_id = $1
           AND UPPER(c.pasal) = UPPER($2)
           AND coalesce(c.metadata->>'section_type', 'batang_tubuh') = 'batang_tubuh'
           ${statusClause}
         ORDER BY c.id ASC
         LIMIT 2`,
        [seed.document_db_id, target.pasal]
      );

      for (const row of res.rows) {
        const dbId = Number(row.db_id);
        if (existingDbIds.has(dbId)) continue;
        if (target.ayat && row.ayat && row.ayat !== target.ayat) continue;
        existingDbIds.add(dbId);
        extra.push(mapDbRow(row, 'cross_ref_1hop', { base_score: 0.4 }));
        if (extra.length >= maxExtra) break;
      }
    }
  }

  return extra;
}

/**
 * Retriever utama dengan dukungan 3 strategi (dense | lexical | hybrid RRF),
 * exact-match Pasal N metadata lookup, reranker opsional, ekspansi rujukan_pasal 1 hop,
 * serta filter default status_berlaku = 'berlaku'.
 */
export async function retrieveChunks(
  pool: pg.Pool,
  query: string,
  options: RetrieveOptions = {}
): Promise<RetrievedChunk[]> {
  const strategy = options.strategy ?? 'hybrid';
  const topK = options.topK ?? 6;
  const useReranker = options.useReranker ?? true;
  const includeRepealed = options.includeRepealed ?? false;
  const followCrossRefs = options.followCrossRefs ?? true;
  const tsvConfig = options.tsvConfig ?? 'indonesian';

  const candK = Math.max(topK * 3, 15);
  const explicitPasal = extractExplicitPasalRef(query);

  let candidates: RetrievedChunk[] = [];

  if (strategy === 'dense') {
    const qVec = await embedQuery(query);
    candidates = await searchDense(pool, toPgVectorLiteral(qVec), candK, includeRepealed);
  } else if (strategy === 'lexical') {
    const orQuery = buildLexicalOrQuery(query);
    candidates = await searchLexical(pool, orQuery, tsvConfig, candK, includeRepealed);
  } else {
    const [qVec, orQuery] = await Promise.all([
      embedQuery(query),
      Promise.resolve(buildLexicalOrQuery(query)),
    ]);
    const [denseList, lexicalList] = await Promise.all([
      searchDense(pool, toPgVectorLiteral(qVec), candK, includeRepealed),
      searchLexical(pool, orQuery, tsvConfig, candK, includeRepealed),
    ]);
    candidates = reciprocalRankFusion(denseList, lexicalList);
  }

  // Gabungkan hasil exact-match metadata bila query menyebut "Pasal N" secara eksplisit
  if (explicitPasal) {
    const exactHits = await lookupExactPasal(pool, explicitPasal, includeRepealed);
    const byId = new Map<number, RetrievedChunk>();
    for (const c of candidates) byId.set(c.db_id, c);
    for (const hit of exactHits) {
      const prev = byId.get(hit.db_id);
      if (prev) {
        byId.set(hit.db_id, {
          ...prev,
          base_score: Math.max(prev.base_score, 0.9),
          match_source: 'exact_pasal',
        });
      } else {
        byId.set(hit.db_id, hit);
      }
    }
    candidates = [...byId.values()].sort((a, b) => b.base_score - a.base_score);
  }

  const ranked = useReranker
    ? rerankChunks(query, candidates, topK, explicitPasal)
    : candidates.slice(0, topK);

  if (!followCrossRefs || ranked.length === 0) {
    return ranked;
  }

  const crossRefs = await expandCrossReferencesOneHop(pool, ranked, includeRepealed, 2);
  return [...ranked, ...crossRefs];
}
