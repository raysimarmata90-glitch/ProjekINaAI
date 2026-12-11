export interface RetrievedChunk {
  db_id: number;
  chunk_id: string;
  document_db_id: number;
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
  dense_score?: number;
  lexical_score?: number;
  rrf_score?: number;
  rerank_score?: number;
  base_score: number;
  match_source: 'dense' | 'lexical' | 'hybrid' | 'exact_pasal' | 'cross_ref_1hop';
}

const STOPWORDS = new Set([
  'apa',
  'apakah',
  'bagaimana',
  'berapa',
  'siapa',
  'kapan',
  'mana',
  'dimana',
  'mengapa',
  'kenapa',
  'yang',
  'dan',
  'atau',
  'di',
  'ke',
  'dari',
  'untuk',
  'pada',
  'dalam',
  'tentang',
  'menurut',
  'sesuai',
  'jelaskan',
  'sebutkan',
  'saja',
  'boleh',
  'dapat',
  'bisa',
  'ini',
  'itu',
  'tersebut',
  'oleh',
  'dengan',
  'bagi',
  'jika',
  'bila',
  'kalau',
  'adalah',
  'merupakan',
]);

export function tokenizeContent(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function computeBigramOverlap(queryTokens: string[], docTextLower: string): number {
  if (queryTokens.length < 2) return 0;
  let hits = 0;
  const total = queryTokens.length - 1;
  for (let i = 0; i < total; i++) {
    const bigram = `${queryTokens[i]} ${queryTokens[i + 1]}`;
    if (docTextLower.includes(bigram)) hits += 1;
  }
  return hits / total;
}

/**
 * Reranker deterministik berbasis sinyal hukum & cakupan leksikal:
 * menggabungkan skor retrieval dasar, overlap unigram/bigram query,
 * kecocokan metadata Pasal/Ayat eksplisit, dan prioritas batang tubuh.
 */
export function rerankChunks(
  query: string,
  candidates: RetrievedChunk[],
  topK: number,
  explicitPasal?: { pasal: string; ayat?: string } | null
): RetrievedChunk[] {
  if (candidates.length === 0) return [];

  const maxBase = Math.max(...candidates.map((c) => c.base_score), 1e-9);
  const queryTokens = tokenizeContent(query);
  const querySet = new Set(queryTokens);
  const wantsPenjelasan = /\bpenjelasan\b/i.test(query);

  const rescored = candidates.map((chunk) => {
    const normalizedBase = chunk.base_score / maxBase;
    const docLower = chunk.text.toLowerCase();

    let tokenHits = 0;
    for (const qt of querySet) {
      if (docLower.includes(qt)) tokenHits += 1;
    }
    const tokenCoverage = querySet.size > 0 ? tokenHits / querySet.size : 0;
    const bigramCoverage = computeBigramOverlap(queryTokens, docLower);

    let metadataBoost = 0;
    if (explicitPasal && chunk.pasal.toUpperCase() === explicitPasal.pasal.toUpperCase()) {
      metadataBoost += 0.7;
      if (explicitPasal.ayat && chunk.ayat === explicitPasal.ayat) {
        metadataBoost += 0.3;
      }
    } else if (chunk.match_source === 'exact_pasal') {
      metadataBoost += 0.7;
    }

    const sectionBonus =
      wantsPenjelasan && chunk.section_type === 'penjelasan'
        ? 1.0
        : !wantsPenjelasan && chunk.section_type === 'batang_tubuh'
          ? 1.0
          : 0.2;

    const rerankScore =
      0.65 * normalizedBase +
      0.15 * tokenCoverage +
      0.08 * bigramCoverage +
      0.08 * metadataBoost +
      0.04 * sectionBonus;

    return {
      ...chunk,
      rerank_score: Number(rerankScore.toFixed(6)),
    };
  });

  rescored.sort((a, b) => (b.rerank_score ?? 0) - (a.rerank_score ?? 0));
  return rescored.slice(0, topK);
}
