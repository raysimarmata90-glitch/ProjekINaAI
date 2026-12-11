import type {
  CleaningStats,
  ExtractedPage,
  FileRole,
  NoiseCategory,
  NoiseExample,
} from './types.js';

export interface CleanResult {
  cleanedText: string;
  stats: CleaningStats;
  examples: NoiseExample[];
}

const COMPOUND_HYPHEN_PREFIXES = [
  'perundang',
  'undang',
  'sekurang',
  'sebaik',
  'sebesar',
  'sekecil',
  'selama',
  'setinggi',
  'serendah',
  'masing',
  'nilai',
  'terus',
  'sehari',
  'hal',
  'rata',
  'macam',
  'jenis',
  'pihak',
  'unsur',
  'antar',
  'non',
  'sub',
  'pasca',
  'pra',
  'multi',
  'swa',
  'eka',
  'dwi',
  'tri',
  'catur',
  'panca',
];

/**
 * Menentukan apakah tanda hubung di akhir baris merupakan kata ulang / kata majemuk
 * Bahasa Indonesia yang tanda hubungnya HARUS dipertahankan (mis. "perundang-\nundangan",
 * "masing-\nmasing"), bukan pemenggalan suku kata PDF.
 */
export function shouldPreserveHyphen(leftPart: string, rightPart: string): boolean {
  const l = leftPart.toLowerCase();
  const r = rightPart.toLowerCase();
  if (l === r) return true;
  if (COMPOUND_HYPHEN_PREFIXES.includes(l)) return true;
  if (r.startsWith(l) || l.startsWith(r)) return true;
  // Kata ulang berimbuhan seperti "undang-undangan", "sebesar-besarnya", "sekurang-kurangnya"
  if (r.replace(/(nya|an|kan|i)$/, '') === l.replace(/^(se|ber|per|me|di|ter|ke)/, '')) {
    return true;
  }
  return false;
}

/**
 * Menggabungkan kata yang terpotong tanda hubung di akhir baris.
 */
export function fixHyphenation(
  lines: string[],
  onExample?: (before: string, after: string) => void
): { lines: string[]; count: number } {
  const out: string[] = [];
  let count = 0;
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i]!;
    const next = lines[i + 1];

    const match = cur.match(/^(.*?)([A-Za-z]+)-\s*$/);
    if (match && next !== undefined) {
      const nextMatch = next.match(/^\s*([A-Za-z]+)(.*)$/);
      if (nextMatch) {
        const prefix = match[1] ?? '';
        const leftWord = match[2]!;
        const rightWord = nextMatch[1]!;
        const suffix = nextMatch[2] ?? '';

        const preserve = shouldPreserveHyphen(leftWord, rightWord);
        const joined = preserve
          ? `${prefix}${leftWord}-${rightWord}${suffix}`
          : `${prefix}${leftWord}${rightWord}${suffix}`;

        if (!preserve) {
          count += 1;
          onExample?.(`${cur}\n${next}`, joined);
        }
        out.push(joined);
        i += 2;
        continue;
      }
    }

    out.push(cur);
    i += 1;
  }

  return { lines: out, count };
}

/**
 * Mendeteksi baris heading struktural yang tidak boleh digabung ke baris sebelum/sesudahnya.
 */
export function isStructuralHeading(line: string): boolean {
  const t = line.trim();
  return /^(BAB\s+[IVXLCDM]+|Bagian\s+(Ke|Per)|Paragraf\s+\d+|Pasal\s+\d+[A-Z]?|PENJELASAN|LAMPIRAN|I+\.\s+(UMUM|PASAL DEMI PASAL))\b/.test(
    t
  );
}

/**
 * Mendeteksi baris struktural (heading atau awal ayat/butir baru) yang tidak boleh digabung
 * ke akhir halaman sebelumnya sebagai kelanjutan kalimat.
 */
export function isStructuralStart(line: string): boolean {
  const t = line.trim();
  return (
    isStructuralHeading(t) ||
    /^\(\d+[a-z]?\)\s+/.test(t) ||
    /^[a-z]\.\s+/.test(t) ||
    /^\d+\.\s+/.test(t) ||
    /^(Ayat\s+\(\d+[a-z]?\)|Huruf\s+[a-z]|Angka\s+\d+)/i.test(t)
  );
}

/**
 * Membersihkan halaman PDF hasil ekstraksi, mencatat statistik sebelum vs sesudah,
 * dan menyimpan contoh nyata tiap jenis noise yang dibuang.
 */
export function cleanExtractedPages(
  documentId: string,
  role: FileRole,
  pages: ExtractedPage[]
): CleanResult {
  const noiseCounts: Record<NoiseCategory, number> = {
    header: 0,
    footer: 0,
    page_number: 0,
    watermark: 0,
    hyphenation: 0,
    broken_spacing: 0,
    cross_page_split: 0,
  };

  const examples: NoiseExample[] = [];
  const addExample = (ex: NoiseExample): void => {
    const existingForCategory = examples.filter((e) => e.category === ex.category);
    if (existingForCategory.length < 2) {
      examples.push(ex);
    }
  };

  let charsBefore = 0;
  let linesBefore = 0;

  const cleanedPageLines: Array<{ pageNumber: number; lines: string[] }> = [];

  for (const page of pages) {
    const rawLines = page.text.split(/\r?\n/);
    charsBefore += page.text.length;
    linesBefore += rawLines.length;

    const kept: string[] = [];

    for (let idx = 0; idx < rawLines.length; idx++) {
      let line = rawLines[idx]!;
      const trimmed = line.trim();

      // 1. Header Lembaran Negara / Berita Negara (e.g., "2012, No.158 2", "23 2012, No.158", "No. 5336 2", "2023, No.638")
      if (
        idx <= 4 &&
        (/^\d{4},\s*No\.\s*\d+(?:\s+\d+)?$/.test(trimmed) ||
          /^\d+\s+\d{4},\s*No\.\s*\d+$/.test(trimmed) ||
          /^No\.\s*\d+\s+\d+$/.test(trimmed) ||
          /^\d+\s+No\.\s*\d+$/.test(trimmed) ||
          /^PRESIDEN REPUBLIK INDONESIA$/i.test(trimmed))
      ) {
        // Jangan hapus judul resmi pada halaman 1 jika bagian pembuka peraturan;
        // hanya hapus header berulang mulai halaman 2 atau pola nomor lembaran/berita negara.
        if (page.page_number > 1 || /\d{4},\s*No\.\s*\d+|No\.\s*\d+\s+\d+/.test(trimmed)) {
          noiseCounts.header += 1;
          addExample({
            category: 'header',
            document_id: documentId,
            page_number: page.page_number,
            before: trimmed,
            after: '(dihapus)',
            reason: 'Header berulang Lembaran/Berita Negara atau nama instansi di bagian atas halaman',
          });
          continue;
        }
      }

      // 2. Nomor halaman ("-2-", "- 2 -", "- 23 -", atau garis "-" yatim di sekitar nomor halaman)
      if (/^-\s*\d+\s*-$/.test(trimmed)) {
        noiseCounts.page_number += 1;
        addExample({
          category: 'page_number',
          document_id: documentId,
          page_number: page.page_number,
          before: trimmed,
          after: '(dihapus)',
          reason: 'Nomor halaman di tengah atas/bawah halaman dokumen regulasi',
        });
        continue;
      }
      if (trimmed === '-' && idx <= 5) {
        noiseCounts.page_number += 1;
        continue;
      }

      // 3. Footer URL resmi portal lama
      if (/^www\.(djpp\.(depkumham|kemenkumham)|peraturan|jdih\.[a-z]+)\.go\.id$/i.test(trimmed)) {
        noiseCounts.footer += 1;
        addExample({
          category: 'footer',
          document_id: documentId,
          page_number: page.page_number,
          before: trimmed,
          after: '(dihapus)',
          reason: 'Footer URL berulang di bagian bawah setiap halaman',
        });
        continue;
      }

      // 4. Watermark atau simbol rusak hasil encoding font PDF (mis. "SALINAN", "Ѽ", "Ж")
      if (/^SALINAN$/i.test(trimmed) && page.page_number > 1) {
        noiseCounts.watermark += 1;
        addExample({
          category: 'watermark',
          document_id: documentId,
          page_number: page.page_number,
          before: trimmed,
          after: '(dihapus)',
          reason: 'Watermark/stempel SALINAN berulang',
        });
        continue;
      }
      if (/[ѼЖ\uFFFD]/.test(line)) {
        const sanitized = line.replace(/[ѼЖ\uFFFD]+/g, '').replace(/\s{2,}/g, ' ').trim();
        noiseCounts.watermark += 1;
        addExample({
          category: 'watermark',
          document_id: documentId,
          page_number: page.page_number,
          before: trimmed,
          after: sanitized || '(dihapus)',
          reason: 'Artefak glif font rusak (karakter non-Latin/encoding error)',
        });
        if (!sanitized) continue;
        line = sanitized;
      }

      // 5. Normalisasi spasi berlebih, NBSP, zero-width chars, atau kata renggang "P a s a l"
      const normalized = line
        .normalize('NFKC')
        .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
        .replace(/\bP\s+a\s+s\s+a\s+l\b/g, 'Pasal')
        .replace(/\bB\s+A\s+B\b/g, 'BAB')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();

      if (normalized !== line.trim()) {
        noiseCounts.broken_spacing += 1;
        addExample({
          category: 'broken_spacing',
          document_id: documentId,
          page_number: page.page_number,
          before: line.trim(),
          after: normalized,
          reason: 'Spasi ganda, non-breaking space, atau jarak huruf rusak',
        });
      }

      if (normalized.length > 0) {
        kept.push(normalized);
      }
    }

    cleanedPageLines.push({ pageNumber: page.page_number, lines: kept });
  }

  // 6. Gabungkan pasal/kalimat yang terpotong antarhalaman setelah header & footer dibersihkan
  const mergedLines: string[] = [];
  for (let pIdx = 0; pIdx < cleanedPageLines.length; pIdx++) {
    const pageObj = cleanedPageLines[pIdx]!;
    if (mergedLines.length > 0 && pageObj.lines.length > 0) {
      const prevLast = mergedLines[mergedLines.length - 1]!;
      const nextFirst = pageObj.lines[0]!;

      const endsMidSentence =
        !/[.:;!?]$/.test(prevLast) && !isStructuralHeading(prevLast);
      const startsContinuation = !isStructuralStart(nextFirst);

      if (endsMidSentence && startsContinuation) {
        const beforeSnippet = `${prevLast}  [PAGE BREAK]  ${nextFirst}`;
        let combined: string;
        const hyphMatch = prevLast.match(/^(.*?)([A-Za-z]+)-$/);
        const nextWordMatch = nextFirst.match(/^([A-Za-z]+)(.*)$/);
        if (hyphMatch && nextWordMatch) {
          const preserve = shouldPreserveHyphen(hyphMatch[2]!, nextWordMatch[1]!);
          combined = preserve
            ? `${hyphMatch[1] ?? ''}${hyphMatch[2]}-${nextWordMatch[1]}${nextWordMatch[2] ?? ''}`
            : `${hyphMatch[1] ?? ''}${hyphMatch[2]}${nextWordMatch[1]}${nextWordMatch[2] ?? ''}`;
        } else {
          combined = `${prevLast} ${nextFirst}`;
        }

        mergedLines[mergedLines.length - 1] = combined;
        pageObj.lines.shift();
        noiseCounts.cross_page_split += 1;
        addExample({
          category: 'cross_page_split',
          document_id: documentId,
          page_number: pageObj.pageNumber,
          before: beforeSnippet,
          after: combined,
          reason: 'Menggabungkan kalimat/pasal yang terpotong antarhalaman setelah membuang footer & header halaman',
        });
      }
    }
    mergedLines.push(...pageObj.lines);
  }

  // 7. Perbaiki hyphenation di akhir baris dalam halaman
  const hyphFixed = fixHyphenation(mergedLines, (before, after) => {
    addExample({
      category: 'hyphenation',
      document_id: documentId,
      before,
      after,
      reason: 'Menggabungkan pemenggalan kata di akhir baris PDF tanpa merusak kata ulang Indonesia',
    });
  });
  noiseCounts.hyphenation += hyphFixed.count;

  const cleanedText = hyphFixed.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const linesAfter = cleanedText ? cleanedText.split('\n').length : 0;

  return {
    cleanedText,
    stats: {
      document_id: documentId,
      role,
      chars_before: charsBefore,
      chars_after: cleanedText.length,
      lines_before: linesBefore,
      lines_after: linesAfter,
      noise_counts: noiseCounts,
    },
    examples,
  };
}
