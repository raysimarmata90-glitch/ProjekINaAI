import crypto from 'node:crypto';
import type { ChunkRecord, ParsedPasal, SourceDocument } from './types.js';

/**
 * Batas maksimum token per chunk ditetapkan 420 token agar tetap aman di bawah
 * batas konteks 512 token model multilingual-e5 (mencegah silent truncation),
 * sekaligus cukup utuh untuk memuat 1 Pasal atau 1 Ayat lengkap.
 */
export const MAX_CHUNK_TOKENS = 420;
export const OVERLAP_TOKENS = 60;

/**
 * Estimator jumlah token konservatif untuk SentencePiece/WordPiece Bahasa Indonesia.
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).length;
  return Math.max(Math.ceil(words * 1.4), Math.ceil(trimmed.length / 4));
}

/**
 * Mengekstrak rujukan antarpasal dari teks hukum Indonesia.
 * Contoh: "sebagaimana dimaksud dalam Pasal 12 ayat (1)", "Pasal 45A", "Pasal 5 sampai dengan Pasal 8".
 */
export function extractCrossReferences(text: string, selfPasal?: string): string[] {
  const refs = new Set<string>();

  // Tangkap pola "Pasal X" beserta opsional "ayat (Y)" dan "dan ayat (Z)"
  const pasalPattern =
    /\bPasal\s+(\d+[A-Z]?)(?:\s+ayat\s+\((\d+[a-z]?)\)(?:\s*(?:,|dan|atau)\s*ayat\s+\((\d+[a-z]?)\))*)?/gi;

  for (const match of text.matchAll(pasalPattern)) {
    const pasalNum = match[1]!;
    const ayatNum = match[2];

    if (ayatNum) {
      refs.add(`Pasal ${pasalNum} ayat (${ayatNum})`);
      // Tangkap ayat lanjutan pada klausa yang sama
      const extraAyat = match[0].matchAll(/ayat\s+\((\d+[a-z]?)\)/gi);
      for (const a of extraAyat) {
        refs.add(`Pasal ${pasalNum} ayat (${a[1]})`);
      }
    } else {
      const normalized = `Pasal ${pasalNum}`;
      if (!selfPasal || pasalNum !== selfPasal) {
        refs.add(normalized);
      }
    }
  }

  // Tangkap rentang "Pasal X sampai dengan Pasal Y"
  const rangePattern = /\bPasal\s+(\d+)\s+sampai\s+dengan\s+Pasal\s+(\d+)\b/gi;
  for (const match of text.matchAll(rangePattern)) {
    const start = Number.parseInt(match[1]!, 10);
    const end = Number.parseInt(match[2]!, 10);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 20) {
      for (let p = start; p <= end; p++) {
        if (!selfPasal || String(p) !== selfPasal) {
          refs.add(`Pasal ${p}`);
        }
      }
    }
  }

  return [...refs];
}

function buildContextPrefix(doc: SourceDocument, parsed: ParsedPasal, ayat: string | null): string {
  const parts: string[] = [doc.nama_peraturan];
  if (parsed.bab) parts.push(parsed.bab);
  if (parsed.bagian) parts.push(parsed.bagian);
  parts.push(`Pasal ${parsed.pasal}${ayat ? ` Ayat (${ayat})` : ''}`);
  if (parsed.section_type === 'penjelasan') {
    parts.push('Penjelasan');
  }
  return `[${parts.join(' | ')}]`;
}

/**
 * Memecah teks yang melebihi batas token maksimum dengan overlap antar-potongan,
 * hanya dipanggil saat satu Pasal atau satu Ayat terlalu panjang.
 */
function splitWithOverlap(text: string, maxBodyTokens: number, overlapTokens: number): string[] {
  const sentences = text
    .split(/(?<=[.;!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) {
    // Fallback pemecahan berbasis kata dengan pengukuran estimateTokenCount langsung
    const words = text.split(/\s+/);
    const segments: string[] = [];
    let current: string[] = [];

    for (const w of words) {
      const candidate = [...current, w].join(' ');
      if (current.length > 0 && estimateTokenCount(candidate) > maxBodyTokens) {
        segments.push(current.join(' '));
        const overlapBuf: string[] = [];
        for (let k = current.length - 1; k >= 0; k--) {
          const nextOv = [current[k]!, ...overlapBuf].join(' ');
          if (estimateTokenCount(nextOv) > overlapTokens && overlapBuf.length > 0) {
            break;
          }
          overlapBuf.unshift(current[k]!);
        }
        current = [...overlapBuf, w];
      } else {
        current.push(w);
      }
    }
    if (current.length > 0) {
      segments.push(current.join(' '));
    }
    return segments;
  }

  const segments: string[] = [];
  let current: string[] = [];

  for (const sent of sentences) {
    const candidate = [...current, sent].join(' ');
    if (current.length > 0 && estimateTokenCount(candidate) > maxBodyTokens) {
      segments.push(current.join(' '));

      // Bangun overlap dari akhir segmen sebelumnya
      const overlapBuf: string[] = [];
      for (let k = current.length - 1; k >= 0; k--) {
        const nextOverlap = [current[k]!, ...overlapBuf].join(' ');
        if (estimateTokenCount(nextOverlap) > overlapTokens && overlapBuf.length > 0) {
          break;
        }
        overlapBuf.unshift(current[k]!);
      }
      current = [...overlapBuf, sent];
    } else {
      current.push(sent);
    }
  }

  if (current.length > 0) {
    segments.push(current.join(' '));
  }

  return segments;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export interface ChunkingOutput {
  chunks: ChunkRecord[];
  skippedCukupJelas: number;
}

/**
 * Mengubah daftar ParsedPasal menjadi ChunkRecord:
 * - Default: 1 chunk = 1 pasal utuh + prefix konteks.
 * - Jika melebihi MAX_CHUNK_TOKENS: pecah per ayat (dengan overlap hanya jika satu ayat masih > MAX_CHUNK_TOKENS).
 * - Penjelasan "Cukup jelas." dilewati agar tidak memenuhi ruang vektor dengan noise tanpa informasi.
 */
export function chunkParsedPasals(
  doc: SourceDocument,
  parsedList: ParsedPasal[],
  maxTokens = MAX_CHUNK_TOKENS,
  overlapTokens = OVERLAP_TOKENS
): ChunkingOutput {
  const chunks: ChunkRecord[] = [];
  let skippedCukupJelas = 0;

  for (const parsed of parsedList) {
    if (parsed.section_type === 'penjelasan') {
      const bodyOnly = parsed.text_clean.replace(/^Pasal\s+\d+[A-Z]?\s*/i, '').trim();
      if (/^cukup\s+jelas\.?$/i.test(bodyOnly)) {
        skippedCukupJelas += 1;
        continue;
      }
    }

    const wholePrefix = buildContextPrefix(doc, parsed, null);
    const wholeText = `${wholePrefix}\n${parsed.text_clean}`;
    const wholeTokens = estimateTokenCount(wholeText);

    const pushChunk = (
      ayat: string | null,
      textCleanWithPrefix: string,
      textRaw: string,
      partIndex?: number,
      partTotal?: number
    ): void => {
      const tokenCount = estimateTokenCount(textCleanWithPrefix);
      const rujukan = extractCrossReferences(textRaw, parsed.pasal);
      const idSuffix = partIndex !== undefined ? `-p${partIndex + 1}` : '';
      const ayatKey = ayat ? `-a${ayat}` : '';
      const chunkId = `${doc.id}-${parsed.section_type}-pasal-${parsed.pasal}${ayatKey}${idSuffix}`;

      chunks.push({
        chunk_id: chunkId,
        document_id: doc.id,
        nama_peraturan: doc.nama_peraturan,
        nomor: doc.nomor,
        tahun: doc.tahun,
        jenis: doc.jenis,
        section_type: parsed.section_type,
        bab: parsed.bab,
        bagian: parsed.bagian,
        pasal: parsed.pasal,
        ayat,
        judul_pasal: parsed.judul_pasal,
        status_berlaku: doc.status_berlaku,
        status_pasal: parsed.status_pasal,
        url_sumber: doc.url_sumber,
        tanggal_diambil: doc.tanggal_diambil,
        text: textCleanWithPrefix,
        text_raw: textRaw,
        token_count: tokenCount,
        hash: sha256(textCleanWithPrefix),
        rujukan_pasal: rujukan,
        metadata: {
          paragraf: parsed.paragraf,
          section_type: parsed.section_type,
          status_pasal: parsed.status_pasal,
          ...(doc.keterangan_status ? { keterangan_status: doc.keterangan_status } : {}),
          ...(partIndex !== undefined && partTotal !== undefined
            ? { split_part: partIndex + 1, split_total: partTotal }
            : {}),
        },
      });
    };

    // 1. Jika 1 pasal muat dalam batas token, simpan utuh (tanpa overlap antar-pasal)
    if (wholeTokens <= maxTokens || parsed.ayat_list.length === 0) {
      if (wholeTokens <= maxTokens) {
        pushChunk(null, wholeText, parsed.text_raw);
        continue;
      }
      // Pasal tanpa ayat yang melebihi batas token: pecah dengan overlap
      const prefixTokens = estimateTokenCount(wholePrefix);
      const segments = splitWithOverlap(
        parsed.text_clean,
        Math.max(120, maxTokens - prefixTokens - 8),
        overlapTokens
      );
      segments.forEach((seg, idx) => {
        pushChunk(null, `${wholePrefix}\n${seg}`, seg, idx, segments.length);
      });
      continue;
    }

    // 2. Jika 1 pasal > maxTokens, pecah per ayat (dan hanya beri overlap bila sebuah ayat juga > maxTokens)
    for (const ayatEntry of parsed.ayat_list) {
      const ayatPrefix = buildContextPrefix(doc, parsed, ayatEntry.ayat);
      const ayatBody = `Pasal ${parsed.pasal} ${ayatEntry.text_clean}`;
      const ayatFull = `${ayatPrefix}\n${ayatBody}`;

      if (estimateTokenCount(ayatFull) <= maxTokens) {
        pushChunk(ayatEntry.ayat, ayatFull, `Pasal ${parsed.pasal}\n${ayatEntry.text_raw}`);
      } else {
        const prefixTokens = estimateTokenCount(ayatPrefix);
        const segments = splitWithOverlap(
          ayatBody,
          Math.max(120, maxTokens - prefixTokens - 8),
          overlapTokens
        );
        segments.forEach((seg, idx) => {
          pushChunk(ayatEntry.ayat, `${ayatPrefix}\n${seg}`, seg, idx, segments.length);
        });
      }
    }
  }

  return { chunks, skippedCukupJelas };
}
