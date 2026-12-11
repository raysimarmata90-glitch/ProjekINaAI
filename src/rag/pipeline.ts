import type pg from 'pg';
import { appendSessionTurn, loadSessionHistory } from '../db/sessions.js';
import { checkGuardrailIn, verifyAnswerCitations } from '../guardrails/index.js';
import { createAgenticGraph } from './graph.js';
import { GENERATION_DEFAULTS, generateAnswer, redactQueryPii } from './llm.js';
import {
  buildUserPrompt,
  formatCitationLabel,
  loadSystemPrompt,
  type ConversationMessage,
} from './prompt.js';
import type { RetrievedChunk } from './reranker.js';
import { retrieveChunks, type RetrievalStrategy } from './retriever.js';

export type PipelineMode = 'baseline' | 'agentic';

export interface RagQueryInput {
  query: string;
  sessionId?: string;
  history?: ConversationMessage[];
  pipelineMode?: PipelineMode;
  strategy?: RetrievalStrategy;
  topK?: number;
  useReranker?: boolean;
  includeRepealed?: boolean;
}

export interface CitationItem {
  chunk_id: string;
  citation_label: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  bab: string | null;
  bagian: string | null;
  pasal: string;
  ayat: string | null;
  status_berlaku: string;
  section_type: string;
  url_sumber: string;
  text_raw: string;
  cited_in_answer: boolean;
}

export interface RagQueryResult {
  query: string;
  session_id: string | null;
  answer: string;
  citations: CitationItem[];
  retrieved_chunks: RetrievedChunk[];
  meta: {
    pipeline_mode: PipelineMode;
    strategy: RetrievalStrategy;
    use_reranker: boolean;
    top_k: number;
    include_repealed: boolean;
    latency_ms: number;
    tokens_in: number;
    tokens_out: number;
    cost_estimate_usd: number;
    provider: string;
    model: string;
    trace: string[];
    guardrail_flags: Record<string, unknown>;
  };
}

export function getDefaultPipelineMode(): PipelineMode {
  const raw = (process.env.PIPELINE_MODE ?? 'agentic').trim().toLowerCase();
  return raw === 'baseline' ? 'baseline' : 'agentic';
}

function isChunkCitedInAnswer(chunk: RetrievedChunk, answer: string): boolean {
  const lower = answer.toLowerCase();
  const pasalPattern = new RegExp(`pasal\\s+${chunk.pasal}\\b`, 'i');
  return pasalPattern.test(lower);
}

function buildCitations(chunks: RetrievedChunk[], answer: string): CitationItem[] {
  const items = chunks.map((c) => ({
    chunk_id: c.chunk_id,
    citation_label: formatCitationLabel(c),
    nama_peraturan: c.nama_peraturan,
    nomor: c.nomor,
    tahun: c.tahun,
    bab: c.bab,
    bagian: c.bagian,
    pasal: c.pasal,
    ayat: c.ayat,
    status_berlaku: c.status_berlaku,
    section_type: c.section_type,
    url_sumber: c.url_sumber,
    text_raw: c.text_raw,
    cited_in_answer: isChunkCitedInAnswer(c, answer),
  }));

  // Tampilkan pasal yang dirujuk langsung di jawaban pada urutan paling atas
  return items.sort((a, b) => Number(b.cited_in_answer) - Number(a.cited_in_answer));
}

async function logQueryExecution(
  pool: pg.Pool,
  query: string,
  chunks: RetrievedChunk[],
  latencyMs: number,
  tokensIn: number,
  tokensOut: number,
  costEstimateUsd: number,
  flags: Record<string, unknown>
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO query_logs (
         query_redacted, retrieved_ids, latency_ms,
         tokens_in, tokens_out, cost_estimate, guardrail_flags
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        redactQueryPii(query),
        chunks.map((c) => c.db_id),
        latencyMs,
        tokensIn,
        tokensOut,
        costEstimateUsd,
        JSON.stringify(flags),
      ]
    );
  } catch (err) {
    console.warn('[rag] Gagal mencatat query_logs:', err instanceof Error ? err.message : err);
  }
}

/**
 * Menjalankan RAG baseline (Soal 2A): retrieve -> prompt -> generate.
 */
export async function runBasicRag(
  pool: pg.Pool,
  input: RagQueryInput
): Promise<RagQueryResult> {
  const startMs = Date.now();
  const strategy = input.strategy ?? 'hybrid';
  const topK = input.topK ?? GENERATION_DEFAULTS.topK;
  const useReranker = input.useReranker ?? true;
  const includeRepealed = input.includeRepealed ?? false;

  const guardIn = checkGuardrailIn(input.query, (input.history ?? []).length > 0);
  if (!guardIn.allowed) {
    const latencyMs = Date.now() - startMs;
    const guardrailFlags = {
      pipeline_mode: 'baseline',
      ...guardIn.flags,
      reason: guardIn.reason,
    };
    await logQueryExecution(pool, input.query, [], latencyMs, 0, 0, 0, guardrailFlags);
    return {
      query: input.query,
      session_id: input.sessionId ?? null,
      answer: guardIn.message ?? 'tidak ditemukan di dokumen',
      citations: [],
      retrieved_chunks: [],
      meta: {
        pipeline_mode: 'baseline',
        strategy,
        use_reranker: useReranker,
        top_k: topK,
        include_repealed: includeRepealed,
        latency_ms: latencyMs,
        tokens_in: 0,
        tokens_out: 0,
        cost_estimate_usd: 0,
        provider: process.env.LLM_PROVIDER ?? 'gemini',
        model: process.env.LLM_MODEL ?? 'gemini-2.5-flash',
        trace: ['guardrail_in(blocked)'],
        guardrail_flags: guardrailFlags,
      },
    };
  }

  const chunks = await retrieveChunks(pool, input.query, {
    strategy,
    topK,
    useReranker,
    includeRepealed,
    followCrossRefs: true,
  });

  let answer = 'tidak ditemukan di dokumen';
  let tokensIn = 0;
  let tokensOut = 0;
  let costEstimateUsd = 0;
  let provider = process.env.LLM_PROVIDER ?? 'gemini';
  let model = process.env.LLM_MODEL ?? 'gemini-2.5-flash';
  let outputLeakBlocked = false;
  let verifyIssues: string[] = [];

  if (chunks.length > 0) {
    const systemPrompt = loadSystemPrompt();
    const userPrompt = buildUserPrompt(input.query, chunks, input.history ?? []);
    const llmRes = await generateAnswer({
      systemPrompt,
      userPrompt,
      temperature: GENERATION_DEFAULTS.temperature,
      maxTokens: GENERATION_DEFAULTS.maxTokens,
    });
    answer = llmRes.text || 'tidak ditemukan di dokumen';
    tokensIn = llmRes.tokensIn;
    tokensOut = llmRes.tokensOut;
    costEstimateUsd = llmRes.costEstimateUsd;
    provider = llmRes.provider;
    model = llmRes.model;

    const outCheck = verifyAnswerCitations(answer, chunks);
    if (outCheck.leakDetected) {
      outputLeakBlocked = true;
      answer = 'Permintaan ditolak: terdeteksi potensi kebocoran instruksi sistem pada respons.';
    }
    verifyIssues = outCheck.issues;
  }

  const latencyMs = Date.now() - startMs;
  const guardrailFlags = {
    pipeline_mode: 'baseline',
    ...guardIn.flags,
    strategy,
    use_reranker: useReranker,
    include_repealed: includeRepealed,
    no_context_refusal: chunks.length === 0,
    output_leak_blocked: outputLeakBlocked,
    verify_issues: verifyIssues,
  };

  await logQueryExecution(
    pool,
    input.query,
    chunks,
    latencyMs,
    tokensIn,
    tokensOut,
    costEstimateUsd,
    guardrailFlags
  );

  return {
    query: input.query,
    session_id: input.sessionId ?? null,
    answer,
    citations: chunks.length === 0 || /tidak ditemukan di dokumen/i.test(answer) ? [] : buildCitations(chunks, answer),
    retrieved_chunks: chunks,
    meta: {
      pipeline_mode: 'baseline',
      strategy,
      use_reranker: useReranker,
      top_k: topK,
      include_repealed: includeRepealed,
      latency_ms: latencyMs,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      cost_estimate_usd: costEstimateUsd,
      provider,
      model,
      trace: ['baseline_retrieve', chunks.length > 0 ? 'baseline_generate' : 'baseline_abstain'],
      guardrail_flags: guardrailFlags,
    },
  };
}

/**
 * Menjalankan RAG Agentic berbasis LangGraph.js (Soal 2B).
 */
export async function runAgenticRag(
  pool: pg.Pool,
  input: RagQueryInput
): Promise<RagQueryResult> {
  const startMs = Date.now();
  const topK = input.topK ?? GENERATION_DEFAULTS.topK;
  const useReranker = input.useReranker ?? true;
  const includeRepealed = input.includeRepealed ?? false;

  const graph = createAgenticGraph({
    retrieveFn: (q, opts) => retrieveChunks(pool, q, opts),
    generateFn: generateAnswer,
  });

  const finalState = await graph.invoke({
    sessionId: input.sessionId ?? 'ephemeral',
    originalQuery: input.query,
    history: input.history ?? [],
    workingQuery: input.query,
    subQueries: [input.query],
    route: 'hybrid',
    chunks: [],
    relevantChunks: [],
    answer: '',
    guardrailFlags: { pipeline_mode: 'agentic' },
    retryCount: 0,
    regenCount: 0,
    clarificationNeeded: false,
    abstained: false,
    verificationFeedback: null,
    tokensIn: 0,
    tokensOut: 0,
    costEstimateUsd: 0,
    provider: process.env.LLM_PROVIDER ?? 'gemini',
    model: process.env.LLM_MODEL ?? 'gemini-2.5-flash',
    trace: [],
    includeRepealed,
    topK,
    useReranker,
  });

  const latencyMs = Date.now() - startMs;
  const usedChunks =
    finalState.relevantChunks.length > 0 ? finalState.relevantChunks : finalState.chunks;

  // FIX: Ketika sistem abstain, jangan tampilkan citations agar tidak menyesatkan
  const citationsToShow = finalState.abstained ? [] : buildCitations(usedChunks, finalState.answer);

  await logQueryExecution(
    pool,
    input.query,
    usedChunks,
    latencyMs,
    finalState.tokensIn,
    finalState.tokensOut,
    finalState.costEstimateUsd,
    finalState.guardrailFlags
  );

  return {
    query: input.query,
    session_id: input.sessionId ?? null,
    answer: finalState.answer || 'tidak ditemukan di dokumen',
    citations: citationsToShow,
    retrieved_chunks: usedChunks,
    meta: {
      pipeline_mode: 'agentic',
      strategy: input.strategy ?? 'hybrid',
      use_reranker: useReranker,
      top_k: topK,
      include_repealed: finalState.includeRepealed,
      latency_ms: latencyMs,
      tokens_in: finalState.tokensIn,
      tokens_out: finalState.tokensOut,
      cost_estimate_usd: finalState.costEstimateUsd,
      provider: finalState.provider,
      model: finalState.model,
      trace: finalState.trace,
      guardrail_flags: finalState.guardrailFlags,
    },
  };
}

/**
 * Entrypoint terpadu dengan dukungan PIPELINE_MODE=baseline|agentic dan memori sesi Postgres.
 */
export async function runRagPipeline(
  pool: pg.Pool,
  input: RagQueryInput
): Promise<RagQueryResult> {
  const mode = input.pipelineMode ?? getDefaultPipelineMode();
  let history = input.history ?? [];

  if (input.sessionId && history.length === 0) {
    try {
      history = await loadSessionHistory(pool, input.sessionId, 6);
    } catch (err) {
      console.warn('[session] Gagal memuat riwayat sesi:', err instanceof Error ? err.message : err);
    }
  }

  const enrichedInput: RagQueryInput = { ...input, history, pipelineMode: mode };
  const result =
    mode === 'baseline'
      ? await runBasicRag(pool, enrichedInput)
      : await runAgenticRag(pool, enrichedInput);

  if (input.sessionId) {
    try {
      await appendSessionTurn(pool, input.sessionId, input.query, result.answer, {
        pipeline_mode: mode,
        trace: result.meta.trace,
      });
    } catch (err) {
      console.warn('[session] Gagal menyimpan pesan sesi:', err instanceof Error ? err.message : err);
    }
  }

  return result;
}
