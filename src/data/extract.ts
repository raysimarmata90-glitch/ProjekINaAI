import fs from 'node:fs/promises';
import path from 'node:path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { ExtractedPage, ExtractedPdfReport, FileRole } from './types.js';

interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  hasEOL?: boolean;
}

function isTextItem(item: unknown): item is TextItemLike {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as TextItemLike).str === 'string' &&
    'transform' in item &&
    Array.isArray((item as TextItemLike).transform)
  );
}

/**
 * Merekonstruksi baris teks dari item PDF berdasarkan koordinat (x, y).
 * Alasan: `items.map(i => i.str)` mentah sering menghilangkan jeda baris dan merusak
 * urutan kolom atau nomor pasal/ayat. Koordinat PDF berorigin di kiri-bawah (y turun).
 */
function reconstructLinesFromItems(items: unknown[]): string[] {
  const tokens: Array<{ str: string; x: number; y: number; width: number }> = [];

  for (const raw of items) {
    if (!isTextItem(raw)) continue;
    if (raw.str.length === 0) continue;
    const x = raw.transform[4] ?? 0;
    const y = raw.transform[5] ?? 0;
    tokens.push({ str: raw.str, x, y, width: raw.width ?? 0 });
  }

  if (tokens.length === 0) return [];

  // Urutkan dari atas ke bawah (y besar ke kecil), lalu kiri ke kanan (x kecil ke besar)
  tokens.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: Array<typeof tokens> = [];
  let currentRow: typeof tokens = [];
  let currentY: number | null = null;

  for (const tok of tokens) {
    if (currentY === null || Math.abs(tok.y - currentY) <= 2.5) {
      currentRow.push(tok);
      currentY = currentY === null ? tok.y : (currentY + tok.y) / 2;
    } else {
      currentRow.sort((a, b) => a.x - b.x);
      rows.push(currentRow);
      currentRow = [tok];
      currentY = tok.y;
    }
  }
  if (currentRow.length > 0) {
    currentRow.sort((a, b) => a.x - b.x);
    rows.push(currentRow);
  }

  return rows
    .map((row) => {
      let line = '';
      let prevEndX: number | null = null;
      for (const tok of row) {
        if (prevEndX !== null) {
          const gap = tok.x - prevEndX;
          const needsSpace =
            gap > 1.5 &&
            !line.endsWith(' ') &&
            !tok.str.startsWith(' ');
          if (needsSpace) line += ' ';
        }
        line += tok.str;
        prevEndX = tok.x + tok.width;
      }
      return line.replace(/\s+$/g, '');
    })
    .filter((line) => line.trim().length > 0);
}

/**
 * Mengekstrak teks PDF per halaman menggunakan pdfjs-dist dan mendeteksi indikasi PDF scan.
 */
export async function extractPdf(
  filePath: string,
  role: FileRole,
  rootDir = process.cwd()
): Promise<ExtractedPdfReport> {
  const buf = await fs.readFile(filePath);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
    verbosity: 0,
  });

  const doc = await loadingTask.promise;
  const pages: ExtractedPage[] = [];
  const lowTextPages: number[] = [];
  let totalChars = 0;

  try {
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines = reconstructLinesFromItems(textContent.items);
      const text = lines.join('\n');
      const nonWsChars = text.replace(/\s+/g, '').length;

      if (nonWsChars < 50) {
        lowTextPages.push(pageNum);
      }

      totalChars += nonWsChars;
      pages.push({
        page_number: pageNum,
        text,
        char_count: text.length,
        line_count: lines.length,
      });
    }
  } finally {
    await doc.destroy();
  }

  const pageCount = doc.numPages;
  const avgCharsPerPage = pageCount > 0 ? Math.round(totalChars / pageCount) : 0;
  const lowRatio = pageCount > 0 ? lowTextPages.length / pageCount : 1;
  const suspectedScan = avgCharsPerPage < 100 || lowRatio >= 0.3;

  return {
    local_path: path.relative(rootDir, filePath).replace(/\\/g, '/'),
    role,
    page_count: pageCount,
    total_chars: totalChars,
    avg_chars_per_page: avgCharsPerPage,
    low_text_pages: lowTextPages,
    suspected_scan: suspectedScan,
    pages,
  };
}
