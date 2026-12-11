import type { FileRole, ParsedPasal, SectionType } from './types.js';

type ParserState =
  | 'PREAMBLE'
  | 'BODY'
  | 'CLOSING'
  | 'EXPLANATION_UMUM'
  | 'EXPLANATION_PASAL'
  | 'APPENDIX';

const RE_BAB = /^BAB\s+([IVXLCDM]+)\s*$/i;
const RE_BAGIAN = /^Bagian\s+(Ke[a-z]+|Pertama)\s*$/i;
const RE_PARAGRAF = /^Paragraf\s+(\d+)\s*$/i;
const RE_PASAL_HEADER = /^Pasal\s+(\d+[A-Z]?)\s*$/;
const RE_PASAL_REPEALED_INLINE = /^Pasal\s+(\d+[A-Z]?)\s+(Dihapus|Dicabut)\.?\s*$/i;
const RE_AYAT_START = /^\((\d+[a-z]?)\)\s+(.*)$/;
const RE_CLOSING = /^Agar\s+setiap\s+orang\s+mengetahuinya/i;
const RE_PENJELASAN_START = /^PENJELASAN\s*$/;
const RE_PASAL_DEMI_PASAL = /^II\.\s*PASAL\s+DEMI\s+PASAL\s*$/i;
const RE_LAMPIRAN_START = /^LAMPIRAN\b/i;

function isAllCapsHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 140) return false;
  if (/^(Pasal|Bagian|Paragraf|\(\d+)/.test(t)) return false;
  return /[A-Z]/.test(t) && t === t.toUpperCase();
}

function isTitleCaseHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 140) return false;
  if (/^(Pasal|BAB|Bagian|Paragraf|\(\d+|[a-z]\.|[0-9]+\.)/.test(t)) return false;
  if (/[.;!?]$/.test(t)) return false;
  // Biasanya judul Bagian/Paragraf dimulai huruf kapital dan relatif ringkas
  return /^[A-Z]/.test(t) && t.split(/\s+/).length <= 15;
}

/**
 * Memecah isi sebuah Pasal menjadi daftar Ayat `(1)`, `(2)`, dst., sambil mempertahankan
 * butir huruf (`a.`, `b.`) dan angka (`1.`, `2.`) di dalam ayat yang bersangkutan.
 * Menghindari false-positive saat rujukan "... ayat \n (5) ..." terpotong di awal baris baru.
 */
export function splitPasalIntoAyat(pasalBodyLines: string[]): Array<{
  ayat: string | null;
  text_raw: string;
  text_clean: string;
}> {
  const ayatList: Array<{ ayat: string | null; lines: string[] }> = [];
  let currentAyat: string | null = null;
  let buffer: string[] = [];

  for (const line of pasalBodyLines) {
    const m = line.match(RE_AYAT_START);
    let isNewAyat = false;
    if (m) {
      const candidateNum = Number.parseInt(m[1]!, 10);
      const prevLine = buffer[buffer.length - 1]?.trim() ?? '';
      const prevEndsWithRefConnector = /\b(ayat|dan|atau|dengan|dalam|pada)\s*$/i.test(prevLine);
      const currentNum = currentAyat ? Number.parseInt(currentAyat, 10) : 0;

      if (
        !prevEndsWithRefConnector &&
        (currentAyat === null ? buffer.length === 0 || candidateNum === 1 : candidateNum > currentNum)
      ) {
        isNewAyat = true;
      }
    }

    if (isNewAyat && m) {
      if (buffer.length > 0) {
        ayatList.push({ ayat: currentAyat, lines: buffer });
      }
      currentAyat = m[1]!;
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }

  if (buffer.length > 0) {
    ayatList.push({ ayat: currentAyat, lines: buffer });
  }

  return ayatList.map((entry) => {
    const joined = entry.lines.join('\n').trim();
    const compact = entry.lines.join(' ').replace(/\s{2,}/g, ' ').trim();
    return {
      ayat: entry.ayat,
      text_raw: joined,
      text_clean: compact,
    };
  });
}

function isPasalRepealed(bodyText: string): boolean {
  const t = bodyText.trim().replace(/\.$/, '').toLowerCase();
  return t === 'dihapus' || t === 'dicabut';
}

/**
 * Parser struktural berbasis state machine untuk hierarki regulasi Indonesia:
 * PREAMBLE -> BODY (BAB -> Bagian -> Paragraf -> Pasal -> Ayat -> Huruf/Angka)
 * -> CLOSING -> EXPLANATION (dipisah dari batang tubuh) -> APPENDIX.
 */
export function parseRegulationText(cleanedText: string, role: FileRole): ParsedPasal[] {
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let state: ParserState = role === 'penjelasan' ? 'EXPLANATION_UMUM' : 'PREAMBLE';
  let currentBab: string | null = null;
  let currentBagian: string | null = null;
  let currentParagraf: string | null = null;

  let activePasal: {
    section_type: SectionType;
    bab: string | null;
    bagian: string | null;
    paragraf: string | null;
    pasal: string;
    bodyLines: string[];
    repealedInline: boolean;
  } | null = null;

  const results: ParsedPasal[] = [];

  const flushActivePasal = (): void => {
    if (!activePasal) return;
    const rawBody = activePasal.bodyLines.join('\n').trim();
    const cleanBody = activePasal.bodyLines.join(' ').replace(/\s{2,}/g, ' ').trim();
    const repealed = activePasal.repealedInline || isPasalRepealed(cleanBody);
    const ayatList =
      activePasal.bodyLines.length > 0
        ? splitPasalIntoAyat(activePasal.bodyLines)
        : [{ ayat: null, text_raw: rawBody || 'Dihapus.', text_clean: cleanBody || 'Dihapus.' }];

    results.push({
      section_type: activePasal.section_type,
      bab: activePasal.bab,
      bagian: activePasal.bagian,
      paragraf: activePasal.paragraf,
      pasal: activePasal.pasal,
      judul_pasal: null,
      status_pasal: repealed ? 'dihapus' : 'berlaku',
      ayat_list: ayatList,
      text_raw: `Pasal ${activePasal.pasal}\n${rawBody}`.trim(),
      text_clean: `Pasal ${activePasal.pasal}\n${cleanBody}`.trim(),
    });
    activePasal = null;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    // Transisi ke PENJELASAN (jika ada di satu file gabungan)
    if (state === 'CLOSING' && RE_PENJELASAN_START.test(line)) {
      flushActivePasal();
      state = 'EXPLANATION_UMUM';
      i += 1;
      continue;
    }

    if ((state === 'CLOSING' || state === 'EXPLANATION_PASAL' || state === 'EXPLANATION_UMUM') && RE_LAMPIRAN_START.test(line)) {
      flushActivePasal();
      state = 'APPENDIX';
      i += 1;
      continue;
    }

    // Di dalam PENJELASAN: pisahkan bagian I. UMUM dengan II. PASAL DEMI PASAL
    if (state === 'EXPLANATION_UMUM') {
      if (RE_PASAL_DEMI_PASAL.test(line)) {
        state = 'EXPLANATION_PASAL';
      } else if (RE_PASAL_HEADER.test(line)) {
        state = 'EXPLANATION_PASAL';
        continue;
      }
      i += 1;
      continue;
    }

    if (state === 'EXPLANATION_PASAL') {
      const mPasal = line.match(RE_PASAL_HEADER);
      if (mPasal) {
        flushActivePasal();
        activePasal = {
          section_type: 'penjelasan',
          bab: null,
          bagian: null,
          paragraf: null,
          pasal: mPasal[1]!,
          bodyLines: [],
          repealedInline: false,
        };
        i += 1;
        continue;
      }

      if (activePasal) {
        activePasal.bodyLines.push(line);
      }
      i += 1;
      continue;
    }

    // Di PREAMBLE: tunggu BAB I atau Pasal 1 setelah Memutuskan/Menetapkan
    if (state === 'PREAMBLE') {
      if (RE_BAB.test(line) || /^Pasal\s+1\s*$/.test(line)) {
        state = 'BODY';
        continue;
      }
      i += 1;
      continue;
    }

    if (state === 'CLOSING' || state === 'APPENDIX') {
      i += 1;
      continue;
    }

    // State === 'BODY'
    if (RE_CLOSING.test(line)) {
      flushActivePasal();
      state = 'CLOSING';
      i += 1;
      continue;
    }

    // Deteksi BAB + judul (bisa 1-2 baris uppercase)
    const mBab = line.match(RE_BAB);
    if (mBab) {
      flushActivePasal();
      const titleParts: string[] = [];
      let j = i + 1;
      while (j < lines.length && isAllCapsHeading(lines[j]!) && !RE_BAB.test(lines[j]!)) {
        titleParts.push(lines[j]!);
        j += 1;
      }
      currentBab = titleParts.length > 0 ? `BAB ${mBab[1]!.toUpperCase()} - ${titleParts.join(' ')}` : `BAB ${mBab[1]!.toUpperCase()}`;
      currentBagian = null;
      currentParagraf = null;
      i = j;
      continue;
    }

    // Deteksi Bagian + judul
    const mBagian = line.match(RE_BAGIAN);
    if (mBagian) {
      flushActivePasal();
      const titleParts: string[] = [];
      let j = i + 1;
      while (j < lines.length && isTitleCaseHeading(lines[j]!) && !RE_PASAL_HEADER.test(lines[j]!) && !RE_PARAGRAF.test(lines[j]!)) {
        titleParts.push(lines[j]!);
        j += 1;
        if (titleParts.length >= 2) break;
      }
      currentBagian = titleParts.length > 0 ? `${line} - ${titleParts.join(' ')}` : line;
      currentParagraf = null;
      i = j;
      continue;
    }

    // Deteksi Paragraf + judul
    const mParagraf = line.match(RE_PARAGRAF);
    if (mParagraf) {
      flushActivePasal();
      const titleParts: string[] = [];
      let j = i + 1;
      while (j < lines.length && isTitleCaseHeading(lines[j]!) && !RE_PASAL_HEADER.test(lines[j]!)) {
        titleParts.push(lines[j]!);
        j += 1;
        if (titleParts.length >= 2) break;
      }
      currentParagraf = titleParts.length > 0 ? `${line} - ${titleParts.join(' ')}` : line;
      i = j;
      continue;
    }

    // Deteksi Pasal X (atau Pasal 12A) yang dihapus inline
    const mRepealed = line.match(RE_PASAL_REPEALED_INLINE);
    if (mRepealed) {
      flushActivePasal();
      activePasal = {
        section_type: 'batang_tubuh',
        bab: currentBab,
        bagian: currentBagian,
        paragraf: currentParagraf,
        pasal: mRepealed[1]!,
        bodyLines: [mRepealed[2]! + '.'],
        repealedInline: true,
      };
      flushActivePasal();
      i += 1;
      continue;
    }

    // Deteksi Pasal header standar
    const mPasal = line.match(RE_PASAL_HEADER);
    if (mPasal) {
      flushActivePasal();
      activePasal = {
        section_type: 'batang_tubuh',
        bab: currentBab,
        bagian: currentBagian,
        paragraf: currentParagraf,
        pasal: mPasal[1]!,
        bodyLines: [],
        repealedInline: false,
      };
      i += 1;
      continue;
    }

    if (activePasal) {
      activePasal.bodyLines.push(line);
    }

    i += 1;
  }

  flushActivePasal();
  return results;
}
