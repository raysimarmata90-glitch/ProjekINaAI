import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chunkParsedPasals } from './chunk.js';
import { cleanExtractedPages } from './clean.js';
import { detectNearDuplicates } from './dedup.js';
import { extractPdf } from './extract.js';
import { parseRegulationText } from './parse.js';
import type {
  ChunkRecord,
  CleaningReport,
  CleaningStats,
  DocumentQualityCheck,
  NoiseExample,
  ParsedPasal,
  SourcesManifest,
} from './types.js';
import { buildQualityReport, validateDocumentQuality } from './validate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const SOURCES_PATH = path.join(ROOT_DIR, 'data', 'sources.json');
const PROCESSED_DIR = path.join(ROOT_DIR, 'data', 'processed');

async function main(): Promise<void> {
  await fs.mkdir(PROCESSED_DIR, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(SOURCES_PATH, 'utf-8')) as SourcesManifest;

  const perFileStats: CleaningStats[] = [];
  const allNoiseExamples: NoiseExample[] = [];
  const allChunks: ChunkRecord[] = [];
  const qualityChecks: DocumentQualityCheck[] = [];
  const scanWarnings: string[] = [];
  let totalSkippedCukupJelas = 0;

  for (const doc of manifest.sources) {
    const docParsed: ParsedPasal[] = [];
    let bodyCleanedText = '';

    for (const fileEntry of doc.files) {
      const absPath = path.join(ROOT_DIR, fileEntry.local_path);
      const extracted = await extractPdf(absPath, fileEntry.role, ROOT_DIR);

      if (extracted.suspected_scan) {
        scanWarnings.push(
          `${fileEntry.local_path} (avg_chars=${extracted.avg_chars_per_page}, low_pages=${extracted.low_text_pages.join(',')})`
        );
      }

      const cleaned = cleanExtractedPages(doc.id, fileEntry.role, extracted.pages);
      perFileStats.push(cleaned.stats);
      allNoiseExamples.push(...cleaned.examples);

      if (fileEntry.role === 'batang_tubuh' || fileEntry.role === 'gabungan') {
        bodyCleanedText += (bodyCleanedText ? '\n' : '') + cleaned.cleanedText;
      }

      const cleanedOutPath = path.join(PROCESSED_DIR, `${doc.id}.${fileEntry.role}.cleaned.txt`);
      await fs.writeFile(cleanedOutPath, cleaned.cleanedText, 'utf-8');

      const parsed = parseRegulationText(cleaned.cleanedText, fileEntry.role);
      docParsed.push(...parsed);
    }

    const { chunks: docChunks, skippedCukupJelas } = chunkParsedPasals(doc, docParsed);
    totalSkippedCukupJelas += skippedCukupJelas;
    allChunks.push(...docChunks);

    const qCheck = validateDocumentQuality(doc, bodyCleanedText, docParsed, docChunks);
    qualityChecks.push(qCheck);
  }

  if (scanWarnings.length > 0) {
    console.warn('[data:clean] PERINGATAN PDF hasil scan terdeteksi (perlu OCR tesseract.js/ocrmypdf):');
    for (const w of scanWarnings) {
      console.warn(`  - ${w}`);
    }
  } else {
    console.log('[data:clean] Scan check: Semua PDF mengandung teks digital native (tidak perlu OCR).');
  }

  const cleaningReport: CleaningReport = {
    generated_at: new Date().toISOString(),
    total_documents: manifest.sources.length,
    total_chars_before: perFileStats.reduce((s, x) => s + x.chars_before, 0),
    total_chars_after: perFileStats.reduce((s, x) => s + x.chars_after, 0),
    total_lines_before: perFileStats.reduce((s, x) => s + x.lines_before, 0),
    total_lines_after: perFileStats.reduce((s, x) => s + x.lines_after, 0),
    per_file: perFileStats,
    noise_examples: allNoiseExamples,
  };

  const dedupPairs = detectNearDuplicates(allChunks, 0.85);
  const qualityReport = buildQualityReport(qualityChecks);

  await fs.writeFile(
    path.join(PROCESSED_DIR, 'cleaning-report.json'),
    JSON.stringify(cleaningReport, null, 2),
    'utf-8'
  );
  await fs.writeFile(
    path.join(PROCESSED_DIR, 'dedup-report.json'),
    JSON.stringify({ generated_at: new Date().toISOString(), threshold: 0.85, pair_count: dedupPairs.length, pairs: dedupPairs }, null, 2),
    'utf-8'
  );
  await fs.writeFile(
    path.join(PROCESSED_DIR, 'quality-report.json'),
    JSON.stringify(qualityReport, null, 2),
    'utf-8'
  );

  const jsonlBody = allChunks.map((c) => JSON.stringify(c)).join('\n') + '\n';
  await fs.writeFile(path.join(PROCESSED_DIR, 'chunks.jsonl'), jsonlBody, 'utf-8');

  console.log('\n=== Ringkasan Cleaning (Sebelum vs Sesudah) ===');
  console.log(
    `Dokumen: ${cleaningReport.total_documents} | Karakter: ${cleaningReport.total_chars_before} -> ${cleaningReport.total_chars_after} | Baris: ${cleaningReport.total_lines_before} -> ${cleaningReport.total_lines_after}`
  );
  console.log(`Penjelasan "Cukup jelas." dilewati: ${totalSkippedCukupJelas}`);
  console.log(`Near-duplicate pairs (Jaccard >= 0.85): ${dedupPairs.length}`);

  console.log('\n=== Validasi Kualitas per Dokumen ===');
  for (const q of qualityReport.documents) {
    console.log(
      `- ${q.document_id}: pasal_terparse=${q.parsed_pasal_count}/${q.reference_pasal_count}, missing=[${q.missing_pasal_numbers.join(',')}], penjelasan=${q.penjelasan_pasal_count}, chunks=${q.chunk_count}, short=${q.short_chunks.length}, oversized=${q.oversized_chunks.length}, passed=${q.passed}`
    );
  }

  console.log(`\nTotal dokumen: ${qualityReport.total_documents}`);
  console.log(`Total chunk: ${qualityReport.total_chunks}`);

  if (!qualityReport.all_passed) {
    console.error('[data:clean] PERINGATAN: Ada dokumen yang gagal validasi kualitas! Cek data/processed/quality-report.json');
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[data:clean] Gagal: ${message}`);
  process.exit(1);
});
