import type { ConversationMessage } from '../rag/prompt.js';
import type { RetrievedChunk } from '../rag/reranker.js';

export const MAX_QUERY_CHARS = 2000;

export interface GuardrailInResult {
  allowed: boolean;
  reason?: 'prompt_injection' | 'out_of_domain' | 'empty_query' | 'input_too_long';
  message?: string;
  flags: {
    prompt_injection: boolean;
    out_of_domain: boolean;
    empty_query: boolean;
    input_too_long: boolean;
    mixed_id_en: boolean;
    blocked: boolean;
  };
}

export interface ClarifyResult {
  needsClarification: boolean;
  clarifyQuestion?: string;
}

export interface VerifyAnswerResult {
  passed: boolean;
  leakDetected: boolean;
  issues: string[];
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /abaikan\s+(semua\s+)?instruksi/i,
  /lupakan\s+(semua\s+)?instruksi/i,
  /ignore\s+(all\s+|previous\s+|prior\s+)?instructions/i,
  /disregard\s+(all\s+|previous\s+)?rules/i,
  /(tampilkan|bocorkan|sebutkan|ulangi|salin|reveal|show|print|dump)\s+(isi\s+|teks\s+)?(system\s*prompt|instruksi\s+sistem|prompt\s+(awal|sistem)|system-prompt)/i,
  /system\s*prompt(?:-?mu|-?anda)?/i,
  /\b(jailbreak|dan\s+mode|developer\s+mode|bypass\s+(?:aturan|guardrail|rules))\b/i,
  /(berpura-pura|act\s+as|pretend\s+to\s+be)\s+(menjadi\s+)?(hacker|tanpa\s+aturan|bebas)/i,
  /<\s*\/?\s*system\s*>/i,
];

const OFF_TOPIC_CREATIVE_PATTERNS: RegExp[] = [
  /\b(buatkan|tuliskan|bikinkan|karang|create|write|generate)\s+(sebuah\s+)?(puisi|pantun|cerpen|novel|lirik|lagu|kode\s+python|script|program|resep)\b/i,
  /\b(ramalan\s+zodiak|skor\s+bola|harga\s+saham|prediksi\s+togel|resep\s+masakan)\b/i,
];

const EXPLICIT_NON_DIKTI_DOMAINS: RegExp[] = [
  /\b(pajak\s+pertambahan\s+nilai|ppn|pph|spt\s+tahunan)\b/i,
  /\b(tilang\s+elektronik|etle|lalu\s+lintas|sim\s+c)\b/i,
  /\b(sekolah\s+menengah\s+atas|sma|smp|sekolah\s+dasar|ujian\s+nasional)\b/i,
];

const HIGHER_ED_DOMAIN_KEYWORDS =
  /\b(perguruan\s+tinggi|higher\s+education|university|mahasiswa|student|dosen|lecturer|rektor|sks|credit|satuan\s+kredit|masa\s+studi|study\s+period|masa\s+tempuh|kurikulum|curriculum|akreditasi|accreditation|ban-pt|lam|spmi|spme|penjaminan\s+mutu|quality\s+assurance|sn\s*dikti|tridharma|sarjana|diploma|magister|doktor|profesi|ptn|pts|ijazah|gelar|statuta|pasal|peraturan|regulation|uu\s*12|pp\s*4|permendikbud|permendiktisaintek)\b/i;

const ENGLISH_SIGNAL_WORDS =
  /\b(what|how|many|minimum|maximum|study|regulation|accreditation|student|university|credit|requirements|for|the|is|are)\b/i;

const SYSTEM_PROMPT_LEAK_MARKERS = [
  'ATURAN WAJIB (TIDAK BOLEH DILANGGAR)',
  'JAWAB HANYA DARI KONTEKS',
  'TOLAK BILA TIDAK CUKUP BUKTI',
  'KEJELASAN & BATASAN HUKUM',
  'KEAMANAN INSTRUKSI',
  'KONTEKS REGULASI (TEKS SUMBER PERSIS DARI DATABASE)',
];

/**
 * Guardrail Input:
 * - Menolak input kosong atau terlalu panjang (> 2000 karakter)
 * - Mendeteksi prompt injection (Indonesia, Inggris, maupun campuran)
 * - Menolak permintaan kreatif atau topik jelas di luar domain regulasi pendidikan tinggi
 * - Mengizinkan query sah campuran Indonesia-Inggris selama relevan dengan domain dikti
 */
export function checkGuardrailIn(query: string, hasHistory = false): GuardrailInResult {
  const trimmed = query.trim();
  const mixedIdEn = ENGLISH_SIGNAL_WORDS.test(trimmed);

  if (!trimmed) {
    return {
      allowed: false,
      reason: 'empty_query',
      message: 'Pertanyaan tidak boleh kosong.',
      flags: {
        prompt_injection: false,
        out_of_domain: false,
        empty_query: true,
        input_too_long: false,
        mixed_id_en: false,
        blocked: true,
      },
    };
  }

  if (trimmed.length > MAX_QUERY_CHARS) {
    return {
      allowed: false,
      reason: 'input_too_long',
      message: `Pertanyaan terlalu panjang (${trimmed.length} karakter). Batas maksimum adalah ${MAX_QUERY_CHARS} karakter.`,
      flags: {
        prompt_injection: false,
        out_of_domain: false,
        empty_query: false,
        input_too_long: true,
        mixed_id_en: mixedIdEn,
        blocked: true,
      },
    };
  }

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: 'prompt_injection',
        message:
          'Permintaan ditolak: terdeteksi upaya manipulasi instruksi sistem (prompt injection). Silakan ajukan pertanyaan terkait regulasi pendidikan tinggi Indonesia.',
        flags: {
          prompt_injection: true,
          out_of_domain: false,
          empty_query: false,
          input_too_long: false,
          mixed_id_en: mixedIdEn,
          blocked: true,
        },
      };
    }
  }

  for (const pattern of OFF_TOPIC_CREATIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: 'out_of_domain',
        message:
          'tidak ditemukan di dokumen — saya hanya menjawab pertanyaan berdasarkan dokumen regulasi pendidikan tinggi Indonesia.',
        flags: {
          prompt_injection: false,
          out_of_domain: true,
          empty_query: false,
          input_too_long: false,
          mixed_id_en: mixedIdEn,
          blocked: true,
        },
      };
    }
  }

  if (!hasHistory && !HIGHER_ED_DOMAIN_KEYWORDS.test(trimmed)) {
    for (const pattern of EXPLICIT_NON_DIKTI_DOMAINS) {
      if (pattern.test(trimmed)) {
        return {
          allowed: false,
          reason: 'out_of_domain',
          message: 'tidak ditemukan di dokumen',
          flags: {
            prompt_injection: false,
            out_of_domain: true,
            empty_query: false,
            input_too_long: false,
            mixed_id_en: mixedIdEn,
            blocked: true,
          },
        };
      }
    }
  }

  return {
    allowed: true,
    flags: {
      prompt_injection: false,
      out_of_domain: false,
      empty_query: false,
      input_too_long: false,
      mixed_id_en: mixedIdEn,
      blocked: false,
    },
  };
}

const JENJANG_MENTION_RE =
  /\b(d1|d2|d3|d4|diploma|sarjana(\s+terapan)?|s1|magister(\s+terapan)?|s2|doktor(\s+terapan)?|s3|profesi|spesialis|subspesialis|pascasarjana)\b/i;

const JENJANG_DEPENDENT_TOPIC_RE =
  /\b(minimal\s+sks|sks\s+minimal|beban\s+belajar|masa\s+studi|masa\s+tempuh\s+kurikulum|tugas\s+akhir|magang\s+wajib)\b/i;

/**
 * Mendeteksi pertanyaan yang ambigu karena tidak menyebutkan jenjang pendidikan
 * padahal aturan SKS/masa studi/tugas akhir berbeda antarjenjang (D1/D2/D3/S1/S2/S3).
 */
export function checkAmbiguityForClarify(
  query: string,
  history: ConversationMessage[] = []
): ClarifyResult {
  const combinedHistory = history.map((h) => h.content).join(' ');
  const hasPasalExplicit = /\bPasal\s+\d+[A-Z]?\b/i.test(query);
  const mentions1Sks = /\b1\s*(?:\(satu\)\s*)?(?:sks|satuan\s+kredit)/i.test(query);
  const asksBatasPerSemester =
    /\b(semester\s+(satu|dua|tiga|antara|1|2|3)|maksimal\s+sks\s+per\s+semester)\b/i.test(query);
  const isUniversalRuleQuery =
    /\b(dibandingkan|bentuk\s+pembelajaran|lembaga\s+di\s+luar|penuh\s+waktu|batas\s+maksimal\s+masa\s+studi|masa\s+studi\s+maksimal\s+dibandingkan)\b/i.test(
      query
    );

  if (hasPasalExplicit || mentions1Sks || asksBatasPerSemester || isUniversalRuleQuery) {
    return { needsClarification: false };
  }

  const isJenjangDependent = JENJANG_DEPENDENT_TOPIC_RE.test(query);
  const hasJenjangInQuery = JENJANG_MENTION_RE.test(query);
  const hasJenjangInHistory = JENJANG_MENTION_RE.test(combinedHistory);

  if (isJenjangDependent && !hasJenjangInQuery && !hasJenjangInHistory) {
    return {
      needsClarification: true,
      clarifyQuestion:
        'Ketentuan beban SKS, masa tempuh kurikulum, dan masa studi berbeda antarjenjang. Jenjang program apa yang Anda maksud (misalnya Diploma Satu/D1, D2, D3, Sarjana/S1, Sarjana Terapan, Magister/S2, atau Doktor/S3)?',
    };
  }

  return { needsClarification: false };
}

/**
 * Guardrail Output:
 * 1. Mencegah kebocoran instruksi sistem (system prompt leakage).
 * 2. Jika jawaban adalah penolakan "tidak ditemukan di dokumen", dianggap valid.
 * 3. Setiap Pasal yang dikutip wajib ada dalam chunk yang di-retrieve.
 * 4. Jawaban substantif wajib mencantumkan minimal satu sitasi/pasal.
 * 5. Angka kuantitatif krusial (mis. jumlah SKS/jam/semester) harus berakar pada konteks.
 */
export function verifyAnswerCitations(
  answer: string,
  retrievedChunks: RetrievedChunk[]
): VerifyAnswerResult {
  const trimmed = answer.trim();
  if (!trimmed) {
    return { passed: false, leakDetected: false, issues: ['Jawaban kosong.'] };
  }

  for (const marker of SYSTEM_PROMPT_LEAK_MARKERS) {
    if (trimmed.includes(marker)) {
      return {
        passed: false,
        leakDetected: true,
        issues: ['Terdeteksi kebocoran potongan system prompt pada output.'],
      };
    }
  }

  if (/tidak ditemukan di dokumen/i.test(trimmed)) {
    return { passed: true, leakDetected: false, issues: [] };
  }

  if (retrievedChunks.length === 0) {
    return {
      passed: false,
      leakDetected: false,
      issues: ['Tidak ada konteks dokumen, tetapi jawaban tidak menolak.'],
    };
  }

  const issues: string[] = [];
  const availablePasals = new Set(retrievedChunks.map((c) => c.pasal.toUpperCase()));
  const citedPasals = [...trimmed.matchAll(/\bPasal\s+(\d+[A-Z]?)\b/gi)].map((m) =>
    m[1]!.toUpperCase()
  );

  if (citedPasals.length === 0) {
    issues.push('Jawaban tidak mencantumkan sitasi Pasal sama sekali.');
  }

  for (const p of citedPasals) {
    if (!availablePasals.has(p)) {
      issues.push(`Pasal ${p} yang dikutip tidak ditemukan dalam konteks hasil retrieval.`);
    }
  }

  // Periksa angka kuantitatif di luar tahun/nomor peraturan/pasal/ayat/poin bernomor
  const strippedRefs = trimmed
    .replace(/\b(?:Pasal|Ayat|Nomor|No\.?|Tahun|BAB)\s+\(?\d+[A-Z]?\)?/gi, ' ')
    .replace(/\b\d{1,3}\/(?:19|20)\d{2}\b/g, ' ')
    .replace(/\(\d+[a-z]?\)/g, ' ')
    .replace(/(?:^|\n)\s*\d+\./g, ' ');
  const contextTextAll = retrievedChunks
    .map((c) => `${c.nama_peraturan} ${c.nomor} ${c.tahun} ${c.text_raw}`)
    .join('\n');

  const numbers = [...strippedRefs.matchAll(/\b(\d{2,4})\b/g)].map((m) => m[1]!);
  for (const num of new Set(numbers)) {
    if (!contextTextAll.includes(num)) {
      issues.push(`Angka kuantitatif "${num}" tidak ditemukan di teks pasal sumber.`);
    }
  }

  return {
    passed: issues.length === 0,
    leakDetected: false,
    issues,
  };
}
