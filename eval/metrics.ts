export interface ExpectedSource {
  peraturan: string;
  pasal: string;
  ayat?: string;
}

export interface GoldenItem {
  id: string;
  question: string;
  conversation_history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  reference_answer: string;
  expected_sources: ExpectedSource[];
  kategori:
    | 'faktual'
    | 'nomor-pasal-eksplisit'
    | 'multi-turn'
    | 'multi-hop'
    | 'out-of-scope'
    | 'versi/berlaku';
  tingkat_kesulitan: 'mudah' | 'sedang' | 'sulit';
  llm_assisted: boolean;
  reviewed: boolean;
}

export interface RetrievedSourceLike {
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  pasal: string;
  ayat: string | null;
  text_raw: string;
}

export type FailureCategory = 'parsing/chunking' | 'retrieval' | 'prompt' | 'model';

/**
 * Mencocokkan apakah chunk hasil retrieval memenuhi satu expected_source (peraturan + pasal).
 */
export function matchesExpectedSource(
  chunk: Pick<RetrievedSourceLike, 'nama_peraturan' | 'nomor' | 'tahun' | 'pasal'>,
  expected: ExpectedSource
): boolean {
  if (chunk.pasal.toUpperCase() !== expected.pasal.toUpperCase()) return false;

  const expLower = expected.peraturan.toLowerCase();
  const numYearOk =
    expLower.includes(`${chunk.nomor}`) && expLower.includes(`${chunk.tahun}`);
  const nameOk = chunk.nama_peraturan.toLowerCase().includes(expLower);
  return numYearOk || nameOk;
}

export function computeRecallAtK(
  retrieved: RetrievedSourceLike[],
  expected: ExpectedSource[],
  k = 5
): number {
  if (expected.length === 0) return 1;
  const top = retrieved.slice(0, k);
  let found = 0;
  for (const exp of expected) {
    if (top.some((r) => matchesExpectedSource(r, exp))) {
      found += 1;
    }
  }
  return Number((found / expected.length).toFixed(4));
}

export function computePrecisionAtK(
  retrieved: RetrievedSourceLike[],
  expected: ExpectedSource[],
  k = 5
): number {
  if (expected.length === 0) return 1;
  const top = retrieved.slice(0, k);
  if (top.length === 0) return 0;
  let relevant = 0;
  for (const r of top) {
    if (expected.some((exp) => matchesExpectedSource(r, exp))) {
      relevant += 1;
    }
  }
  return Number((relevant / top.length).toFixed(4));
}

export function computeMRR(
  retrieved: RetrievedSourceLike[],
  expected: ExpectedSource[]
): number {
  if (expected.length === 0) return 1;
  for (let i = 0; i < retrieved.length; i++) {
    const r = retrieved[i]!;
    if (expected.some((exp) => matchesExpectedSource(r, exp))) {
      return Number((1 / (i + 1)).toFixed(4));
    }
  }
  return 0;
}

export function isAbstainAnswer(answer: string): boolean {
  return /tidak ditemukan di dokumen/i.test(answer);
}

/**
 * Mengukur ketepatan sitasi deterministik:
 * - Menghitung jumlah Pasal yang disebut di jawaban namun tidak ada di chunk retrieved (pasal fiktif).
 * - Menghitung rasio expected_sources yang berhasil disitir di jawaban.
 */
export function evaluateCitationAccuracy(
  answer: string,
  expected: ExpectedSource[],
  retrieved: RetrievedSourceLike[]
): { fabricatedPasalCount: number; citationRecall: number } {
  if (expected.length === 0) {
    return {
      fabricatedPasalCount: 0,
      citationRecall: isAbstainAnswer(answer) ? 1 : 0,
    };
  }

  const retrievedPasals = new Set(retrieved.map((r) => r.pasal.toUpperCase()));
  const citedPasals = [...answer.matchAll(/\bPasal\s+(\d+[A-Z]?)\b/gi)].map((m) =>
    m[1]!.toUpperCase()
  );

  let fabricated = 0;
  for (const p of citedPasals) {
    if (!retrievedPasals.has(p)) fabricated += 1;
  }

  let hitExpected = 0;
  for (const exp of expected) {
    const pRe = new RegExp(`\\bPasal\\s+${exp.pasal}\\b`, 'i');
    if (pRe.test(answer)) hitExpected += 1;
  }

  return {
    fabricatedPasalCount: fabricated,
    citationRecall: Number((hitExpected / expected.length).toFixed(4)),
  };
}

export function computePercentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx]!.toFixed(2));
}

export function classifyFailureCause(params: {
  isOutOfScope: boolean;
  recallAt5: number;
  abstained: boolean;
  fabricatedPasalCount: number;
  faithfulness: number;
  correctness: number;
}): FailureCategory | null {
  if (params.isOutOfScope) {
    if (!params.abstained) return 'prompt';
    return null;
  }
  if (params.recallAt5 < 0.5) return 'retrieval';
  if (params.fabricatedPasalCount > 0 || params.faithfulness < 0.7) return 'model';
  if (params.correctness < 0.7) return 'prompt';
  return null;
}

/**
 * Menghitung Percent Agreement dan Cohen's Kappa antara dua rater biner (0/1).
 */
export function computeCohensKappa(
  raterA: Array<0 | 1>,
  raterB: Array<0 | 1>
): { n: number; percentAgreement: number; kappa: number } {
  const n = Math.min(raterA.length, raterB.length);
  if (n === 0) return { n: 0, percentAgreement: 0, kappa: 0 };

  let a1b1 = 0;
  let a1b0 = 0;
  let a0b1 = 0;
  let a0b0 = 0;

  for (let i = 0; i < n; i++) {
    const a = raterA[i]!;
    const b = raterB[i]!;
    if (a === 1 && b === 1) a1b1 += 1;
    else if (a === 1 && b === 0) a1b0 += 1;
    else if (a === 0 && b === 1) a0b1 += 1;
    else a0b0 += 1;
  }

  const po = (a1b1 + a0b0) / n;
  const pa1 = (a1b1 + a1b0) / n;
  const pb1 = (a1b1 + a0b1) / n;
  const pa0 = 1 - pa1;
  const pb0 = 1 - pb1;
  const pe = pa1 * pb1 + pa0 * pb0;

  const kappa = pe === 1 ? 1 : (po - pe) / (1 - pe);

  return {
    n,
    percentAgreement: Number(po.toFixed(4)),
    kappa: Number(kappa.toFixed(4)),
  };
}
