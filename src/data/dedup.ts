import type { ChunkRecord, NearDuplicatePair } from './types.js';

const NUM_HASHES = 64;
const SHINGLE_SIZE = 4;

/**
 * Mengubah teks chunk menjadi himpunan word-shingle (n-gram kata) setelah menghapus prefix konteks.
 */
export function buildWordShingles(text: string, n = SHINGLE_SIZE): Set<string> {
  const withoutPrefix = text.replace(/^\[[^\]]+\]\s*/, '').toLowerCase();
  const words = withoutPrefix
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  const shingles = new Set<string>();
  if (words.length < n) {
    if (words.length > 0) shingles.add(words.join(' '));
    return shingles;
  }

  for (let i = 0; i <= words.length - n; i++) {
    shingles.add(words.slice(i, i + n).join(' '));
  }
  return shingles;
}

function fnv1aHash(str: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function computeMinHashSignature(shingles: Set<string>): Uint32Array {
  const sig = new Uint32Array(NUM_HASHES);
  sig.fill(0xffffffff);
  for (const s of shingles) {
    for (let k = 0; k < NUM_HASHES; k++) {
      const hv = fnv1aHash(s, k + 1);
      if (hv < sig[k]!) {
        sig[k] = hv;
      }
    }
  }
  return sig;
}

function jaccardExact(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

/**
 * Mendeteksi pasangan chunk near-duplicate menggunakan MinHash signature + verifikasi Jaccard.
 */
export function detectNearDuplicates(
  chunks: ChunkRecord[],
  threshold = 0.85,
  minShingles = 8
): NearDuplicatePair[] {
  const prepared = chunks
    .map((chunk) => {
      const shingles = buildWordShingles(chunk.text);
      return {
        chunk,
        shingles,
        sig: computeMinHashSignature(shingles),
      };
    })
    .filter((item) => item.shingles.size >= minShingles);

  const pairs: NearDuplicatePair[] = [];

  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i]!;
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j]!;

      // Saring cepat dengan estimasi MinHash sebelum hitung Jaccard eksak
      let matches = 0;
      for (let k = 0; k < NUM_HASHES; k++) {
        if (a.sig[k] === b.sig[k]) matches += 1;
      }
      if (matches / NUM_HASHES < threshold - 0.15) continue;

      const sim = jaccardExact(a.shingles, b.shingles);
      if (sim >= threshold) {
        pairs.push({
          chunk_a: a.chunk.chunk_id,
          chunk_b: b.chunk.chunk_id,
          doc_a: a.chunk.document_id,
          doc_b: b.chunk.document_id,
          pasal_a: a.chunk.pasal,
          pasal_b: b.chunk.pasal,
          jaccard_similarity: Number(sim.toFixed(4)),
        });
      }
    }
  }

  return pairs.sort((x, y) => y.jaccard_similarity - x.jaccard_similarity);
}
