import 'dotenv/config';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';

export type EmbeddingProvider = 'local' | 'api';

const DEFAULT_LOCAL_MODEL = 'Xenova/multilingual-e5-small';

let cachedExtractor: FeatureExtractionPipeline | null = null;
let cachedModelName: string | null = null;

export function getEmbeddingConfig(): {
  provider: EmbeddingProvider;
  model: string;
  apiBaseUrl: string;
  apiKey: string;
} {
  const providerRaw = (process.env.EMBEDDING_PROVIDER ?? 'local').trim().toLowerCase();
  const provider: EmbeddingProvider = providerRaw === 'api' ? 'api' : 'local';
  const model = (process.env.EMBEDDING_MODEL ?? DEFAULT_LOCAL_MODEL).trim() || DEFAULT_LOCAL_MODEL;
  const apiBaseUrl = (process.env.EMBEDDING_API_BASE_URL ?? 'https://api.openai.com/v1').trim();
  const apiKey = (process.env.EMBEDDING_API_KEY ?? process.env.LLM_API_KEY ?? '').trim();

  return { provider, model, apiBaseUrl, apiKey };
}

/**
 * Lazy-load @huggingface/transformers agar unit test, mode lexical, dan mode API
 * tidak gagal saat runtime native onnxruntime-node tidak tersedia (mis. Node.js 32-bit ia32).
 */
async function getLocalExtractor(modelName: string): Promise<FeatureExtractionPipeline> {
  if (cachedExtractor && cachedModelName === modelName) {
    return cachedExtractor;
  }

  try {
    const { pipeline } = await import('@huggingface/transformers');
    const extractor = await pipeline('feature-extraction', modelName, {
      dtype: 'q8',
    });
    cachedExtractor = extractor;
    cachedModelName = modelName;
    return extractor;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (process.arch === 'ia32' || msg.includes('onnxruntime_binding.node')) {
      throw new Error(
        `Embedding lokal via @huggingface/transformers memerlukan Node.js 64-bit (x64/arm64), sedangkan Node aktif adalah ${process.platform}/${process.arch}. Gunakan Node.js x64 ATAU set EMBEDDING_PROVIDER=api di .env.`
      );
    }
    throw err;
  }
}

/**
 * Mengubah array angka menjadi literal vektor pgvector `[0.1,0.2,...]`.
 */
export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.map((v) => Number(v.toFixed(6))).join(',')}]`;
}

/**
 * Menghitung embedding untuk sekumpulan teks via model lokal (@huggingface/transformers)
 * atau endpoint OpenAI-compatible API.
 * Catatan desain: Model keluarga multilingual-e5 membutuhkan prefix asimetris
 * "passage: " untuk dokumen dan "query: " untuk pertanyaan pengguna.
 */
async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cfg = getEmbeddingConfig();

  if (cfg.provider === 'api') {
    if (!cfg.apiKey) {
      throw new Error('EMBEDDING_PROVIDER=api memerlukan EMBEDDING_API_KEY atau LLM_API_KEY di .env.');
    }
    const res = await fetch(`${cfg.apiBaseUrl.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        input: texts,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Embedding API error (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as {
      data: Array<{ embedding: number[]; index: number }>;
    };
    return data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  const extractor = await getLocalExtractor(cfg.model);
  const output = await extractor(texts, {
    pooling: 'mean',
    normalize: true,
  });

  const dims = output.dims;
  const rows = dims[0] ?? texts.length;
  const dim = dims[1] ?? Math.floor(output.data.length / rows);
  const flat = Array.from(output.data as Float32Array);

  const vectors: number[][] = [];
  for (let i = 0; i < rows; i++) {
    vectors.push(flat.slice(i * dim, (i + 1) * dim));
  }
  return vectors;
}

/**
 * Membuat embedding dokumen/chunk (prefix "passage: " untuk multilingual-e5).
 */
export async function embedPassages(passages: string[]): Promise<number[][]> {
  const cfg = getEmbeddingConfig();
  const prefixed = cfg.model.toLowerCase().includes('e5')
    ? passages.map((p) => `passage: ${p}`)
    : passages;
  return embedTexts(prefixed);
}

/**
 * Membuat embedding kueri pengguna (prefix "query: " untuk multilingual-e5).
 */
export async function embedQuery(query: string): Promise<number[]> {
  const cfg = getEmbeddingConfig();
  const prefixed = cfg.model.toLowerCase().includes('e5') ? `query: ${query}` : query;
  const [vec] = await embedTexts([prefixed]);
  if (!vec) {
    throw new Error('Gagal menghasilkan embedding untuk query.');
  }
  return vec;
}
