import { MAX_CHUNK_TOKENS } from './chunk.js';
import type {
  ChunkRecord,
  DocumentQualityCheck,
  ParsedPasal,
  QualityReport,
  SourceDocument,
} from './types.js';

/**
 * Menghitung jumlah pasal referensi secara independen dari teks batang tubuh
 * (memindai baris `Pasal N` setelah bagian PREAMBLE dan sebelum CLOSING/PENJELASAN).
 */
export function countReferencePasals(cleanedBodyText: string): number {
  const lines = cleanedBodyText.split(/\r?\n/).map((l) => l.trim());
  let started = false;
  const seen = new Set<string>();

  for (const line of lines) {
    if (!started) {
      if (/^(BAB\s+I\b|Pasal\s+1\b)/i.test(line)) {
        started = true;
      } else {
        continue;
      }
    }
    if (/^(Agar\s+setiap\s+orang\s+mengetahuinya|PENJELASAN\s*$|LAMPIRAN\b)/i.test(line)) {
      break;
    }
    const m = line.match(/^Pasal\s+(\d+[A-Z]?)(?:\s+(?:Dihapus|Dicabut)\.?)?$/i);
    if (m) {
      seen.add(m[1]!);
    }
  }
  return seen.size;
}

/**
 * Memvalidasi kualitas parsing dan chunking per dokumen:
 * - Jumlah pasal terparse vs referensi teks
 * - Kontinuitas nomor pasal (tidak ada yang bolong antara 1..max)
 * - Tidak ada chunk kosong, terlalu pendek (kecuali pasal dihapus), atau melebihi MAX_CHUNK_TOKENS
 */
export function validateDocumentQuality(
  doc: SourceDocument,
  cleanedBodyText: string,
  parsedList: ParsedPasal[],
  docChunks: ChunkRecord[]
): DocumentQualityCheck {
  const bodyPasals = parsedList.filter((p) => p.section_type === 'batang_tubuh');
  const penjelasanPasals = parsedList.filter((p) => p.section_type === 'penjelasan');

  const uniquePasalIds = new Set(bodyPasals.map((p) => p.pasal));
  const numericPasals = new Set<number>();
  for (const p of uniquePasalIds) {
    const baseNum = Number.parseInt(p, 10);
    if (Number.isFinite(baseNum)) numericPasals.add(baseNum);
  }

  const maxPasal = numericPasals.size > 0 ? Math.max(...numericPasals) : 0;
  const missing: number[] = [];
  for (let n = 1; n <= maxPasal; n++) {
    if (!numericPasals.has(n)) missing.push(n);
  }

  const referenceCount = countReferencePasals(cleanedBodyText);
  const repealedPasal = bodyPasals
    .filter((p) => p.status_pasal === 'dihapus')
    .map((p) => `Pasal ${p.pasal}`);

  let emptyChunks = 0;
  const shortChunks: string[] = [];
  const oversizedChunks: string[] = [];

  for (const ch of docChunks) {
    const bodyWithoutPrefix = ch.text.replace(/^\[[^\]]+\]\s*/, '').trim();
    if (!bodyWithoutPrefix) {
      emptyChunks += 1;
    } else if (bodyWithoutPrefix.length < 25 && ch.status_pasal !== 'dihapus') {
      shortChunks.push(ch.chunk_id);
    }
    if (ch.token_count > MAX_CHUNK_TOKENS + 25) {
      oversizedChunks.push(`${ch.chunk_id} (${ch.token_count} tok)`);
    }
  }

  const passed =
    uniquePasalIds.size > 0 &&
    uniquePasalIds.size === referenceCount &&
    missing.length === 0 &&
    emptyChunks === 0 &&
    shortChunks.length === 0 &&
    oversizedChunks.length === 0;

  return {
    document_id: doc.id,
    nama_peraturan: doc.nama_peraturan,
    parsed_pasal_count: uniquePasalIds.size,
    reference_pasal_count: referenceCount,
    max_pasal_number: maxPasal,
    missing_pasal_numbers: missing,
    repealed_pasal: repealedPasal,
    penjelasan_pasal_count: penjelasanPasals.length,
    chunk_count: docChunks.length,
    empty_chunks: emptyChunks,
    short_chunks: shortChunks,
    oversized_chunks: oversizedChunks,
    passed,
  };
}

export function buildQualityReport(checks: DocumentQualityCheck[]): QualityReport {
  return {
    generated_at: new Date().toISOString(),
    total_documents: checks.length,
    total_chunks: checks.reduce((sum, c) => sum + c.chunk_count, 0),
    all_passed: checks.every((c) => c.passed),
    documents: checks,
  };
}
