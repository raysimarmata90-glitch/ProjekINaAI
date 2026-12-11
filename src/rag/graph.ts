import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import {
  checkAmbiguityForClarify,
  checkGuardrailIn,
  verifyAnswerCitations,
} from '../guardrails/index.js';
import {
  GENERATION_DEFAULTS,
  generateAnswer,
  type LlmGenerateRequest,
  type LlmGenerateResponse,
} from './llm.js';
import { buildUserPrompt, loadSystemPrompt, type ConversationMessage } from './prompt.js';
import { tokenizeContent, type RetrievedChunk } from './reranker.js';
import {
  extractExplicitPasalRef,
  type RetrieveOptions,
} from './retriever.js';

export type AgenticRoute = 'exact_lookup_hybrid' | 'hybrid' | 'multi_hop';

export interface GraphDeps {
  retrieveFn: (query: string, options: RetrieveOptions) => Promise<RetrievedChunk[]>;
  generateFn?: (req: LlmGenerateRequest) => Promise<LlmGenerateResponse>;
}

const AgenticState = Annotation.Root({
  sessionId: Annotation<string>(),
  originalQuery: Annotation<string>(),
  history: Annotation<ConversationMessage[]>(),
  workingQuery: Annotation<string>(),
  subQueries: Annotation<string[]>(),
  route: Annotation<AgenticRoute>(),
  chunks: Annotation<RetrievedChunk[]>(),
  relevantChunks: Annotation<RetrievedChunk[]>(),
  answer: Annotation<string>(),
  guardrailFlags: Annotation<Record<string, unknown>>(),
  retryCount: Annotation<number>(),
  regenCount: Annotation<number>(),
  clarificationNeeded: Annotation<boolean>(),
  abstained: Annotation<boolean>(),
  verificationFeedback: Annotation<string | null>(),
  tokensIn: Annotation<number>(),
  tokensOut: Annotation<number>(),
  costEstimateUsd: Annotation<number>(),
  provider: Annotation<string>(),
  model: Annotation<string>(),
  trace: Annotation<string[]>(),
  includeRepealed: Annotation<boolean>(),
  topK: Annotation<number>(),
  useReranker: Annotation<boolean>(),
});

export type AgenticStateType = typeof AgenticState.State;

const TERM_EXPANSIONS: Array<[RegExp, string]> = [
  [/\bS1\b/gi, 'program sarjana'],
  [/\bS2\b/gi, 'program magister'],
  [/\bS3\b/gi, 'program doktor'],
  [/\bD1\b/gi, 'program diploma satu'],
  [/\bD2\b/gi, 'program diploma dua'],
  [/\bD3\b/gi, 'program diploma tiga'],
  [/\bD4\b/gi, 'program sarjana terapan'],
  [/\bSKS\b/gi, 'satuan kredit semester beban belajar'],
  [/\bmaksimal\b/gi, 'paling lama tidak melebihi'],
  [/\bminimal\b/gi, 'paling sedikit'],
];

export function expandLegalSynonyms(query: string): string {
  let out = query;
  for (const [pattern, replacement] of TERM_EXPANSIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Mengubah pertanyaan lanjutan multi-turn menjadi pertanyaan mandiri secara deterministik
 * bila pertanyaan pendek atau merujuk percakapan sebelumnya (mis. "Kalau S2?").
 * 
 * STRATEGI PERBAIKAN:
 * 1. Deteksi lebih akurat pertanyaan follow-up (kalau/untuk/bagaimana dengan)
 * 2. Ekstrak topik utama dari pertanyaan sebelumnya (SKS minimal, lama studi, dll)
 * 3. Ganti hanya entitas yang berbeda (S1→S2) sambil mempertahankan topik
 * 4. Fallback ke konteks penuh jika pola tidak cocok
 */
export function rewriteFollowUpDeterministic(
  query: string,
  history: ConversationMessage[]
): string {
  const trimmed = query.trim();
  if (history.length === 0) return trimmed;

  const wordCount = trimmed.split(/\s+/).length;
  const jenjangPattern =
    /\b(d1|d2|d3|d4|diploma\s+\w+|sarjana(?:\s+terapan)?|s1|magister(?:\s+terapan)?|s2|doktor(?:\s+terapan)?|s3)\b/i;

  // Jangan mencemari pertanyaan panjang yang sudah lengkap dan menyebut jenjang sendiri (mis. q-13),
  // kecuali jika mengandung kata rujukan eksplisit seperti "rinciannya" (mis. q-12)
  if (wordCount >= 8 && jenjangPattern.test(trimmed) && !/\b(rinciannya|nya\b|tersebut)\b/i.test(trimmed)) {
    return trimmed;
  }

  // Deteksi apakah ini follow-up question
  const isFollowUp =
    /^(kalau|jika|lalu|terus|bagaimana|dan\s+untuk|untuk|gimana)/i.test(trimmed) ||
    /\b(rinciannya|nya\b|tersebut|itu)\b/i.test(trimmed) ||
    wordCount <= 7;

  if (!isFollowUp) return trimmed;

  // Ambil percakapan sebelumnya (user dan assistant untuk konteks lengkap)
  const prevUserMsgs = history.filter((m) => m.role === 'user');
  const lastUser = prevUserMsgs[prevUserMsgs.length - 1]?.content?.trim();
  if (!lastUser) return trimmed;

  // === POLA 1: Substitusi jenjang sederhana ===
  // Contoh: "Berapa SKS minimal S1?" → "Kalau S2?" atau "Kalau untuk S2?"
  const simpleJenjangSwap = trimmed.match(
    /^(?:kalau|untuk|bagaimana\s+(?:dengan|kalau|rinciannya\s+untuk)?|lalu|gimana)\s+(?:untuk\s+)?(?:program\s+)?(d1|d2|d3|d4|diploma\s+\w+|sarjana(?:\s+terapan)?|s1|magister(?:\s+terapan)?|s2|doktor(?:\s+terapan)?|s3)(?:\s+atau\s+[^?]+)?\??$/i
  );

  if (simpleJenjangSwap) {
    const newJenjang = simpleJenjangSwap[1]!;
    const prevJenjangMatch = lastUser.match(jenjangPattern);

    if (prevJenjangMatch) {
      // Ganti jenjang lama dengan jenjang baru
      const rewritten = lastUser.replace(jenjangPattern, newJenjang);
      if (rewritten !== lastUser) {
        return rewritten;
      }
    }

    // Fallback: jika tidak ada jenjang di pertanyaan sebelumnya, 
    // ekstrak topik utama (kata kerja/kata benda utama)
    const topicMatch = lastUser.match(/\b(berapa|apa|bagaimana|sebutkan|jelaskan)\s+(.+?)\s*(?:untuk|bagi|pada|s1|s2|s3|d\d|\?|$)/i);
    if (topicMatch && topicMatch[2]) {
      const topic = topicMatch[2].trim();
      return `${topicMatch[1]} ${topic} untuk ${newJenjang}?`;
    }
  }

  // === POLA 2: Referensi dengan kata ganti (itu/tersebut/nya) ===
  // Contoh: "Bagaimana rinciannya?" setelah pertanyaan tentang S1
  if (/\b(rinciannya|nya\b|tersebut|itu)\b/i.test(trimmed)) {
    // Deteksi jenjang di pertanyaan baru (jika ada)
    const newJenjangMatch = trimmed.match(jenjangPattern);

    if (newJenjangMatch) {
      // Ada jenjang baru disebutkan: "Bagaimana rinciannya untuk S2?"
      const newJenjang = newJenjangMatch[1]!;
      const replaced = lastUser.replace(jenjangPattern, newJenjang);
      if (replaced !== lastUser) return replaced;
    }

    // Tidak ada jenjang baru: pertahankan jenjang dari pertanyaan sebelumnya
    // "Bagaimana rinciannya?" → gunakan pertanyaan sebelumnya langsung
    return lastUser;
  }

  // === POLA 3: Pertanyaan sangat pendek (≤ 5 kata) ===
  // Contoh: "Kalau S2?", "Untuk magister?", "Bagaimana dengan D3?"
  if (wordCount <= 5) {
    const newJenjangMatch = trimmed.match(jenjangPattern);

    if (newJenjangMatch) {
      const newJenjang = newJenjangMatch[1]!;

      // Coba ganti jenjang di pertanyaan sebelumnya
      if (jenjangPattern.test(lastUser)) {
        return lastUser.replace(jenjangPattern, newJenjang);
      }

      // Jika tidak ada jenjang di pertanyaan sebelumnya, tambahkan jenjang baru
      // "Berapa SKS minimal?" → "Berapa SKS minimal untuk S2?"
      const questionCore = lastUser.replace(/\?$/, '').trim();
      return `${questionCore} untuk ${newJenjang}?`;
    }
  }

  // === FALLBACK: Gabungkan dengan konteks ===
  // Untuk kasus yang tidak cocok pola di atas
  return `${trimmed} (konteks: ${lastUser})`;
}

/**
 * Memecah pertanyaan multi-hop / komparatif menjadi 2-3 sub-query terfokus.
 */
export function decomposeMultiHopQuery(query: string): string[] {
  const normalized = query.trim();

  // Kasus komparasi peraturan 53/2023 vs 39/2025
  if (/53\/2023|53\s+tahun\s+2023/i.test(normalized) && /39\/2025|39\s+tahun\s+2025/i.test(normalized)) {
    const topic = normalized.replace(/antara\s+.*$/i, '').trim() || normalized;
    return [
      `${topic} menurut Permendikbudristek Nomor 53 Tahun 2023`,
      `${topic} menurut Permendiktisaintek Nomor 39 Tahun 2025`,
    ];
  }

  // Pecah berdasarkan konjungsi komparatif/multi-topik ("serta", "dan peran", "sekaligus")
  const parts = normalized
    .split(/\s+(?:serta|sekaligus)\s+|,\s+dan\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 12);

  if (parts.length >= 2) {
    return parts.slice(0, 3);
  }

  return [normalized];
}

const GENERIC_LEGAL_NOISE_TOKENS = new Set([
  'tahun',
  'nomor',
  'pasal',
  'ayat',
  'peraturan',
  'undang',
  'menteri',
  'pemerintah',
  'indonesia',
  'republik',
  'ketentuan',
  'pendidikan',
  'tinggi',
  'perguruan',
  'universitas',
]);

/**
 * Menilai relevansi setiap chunk hasil retrieval secara cepat dan deterministik.
 * - Jika query menyebut Pasal N eksplisit, prioritaskan exact match metadata pasal, 
 *   TAPI juga pertahankan chunk dengan skor tinggi (dense/rrf/lexical) untuk mencegah false negative.
 * - Untuk query umum, menyaring kata boilerplate umum ("tahun", "indonesia", "peraturan") agar tidak memicu false positive.
 */
export function gradeChunksRelevance(
  query: string,
  chunks: RetrievedChunk[]
): RetrievedChunk[] {
  if (chunks.length === 0) return [];
  const explicit = extractExplicitPasalRef(query);

  if (explicit) {
    // Filter dengan 2 kriteria:
    // 1. Exact match pada metadata pasal
    // 2. ATAU skor retrieval tinggi (dense >= 0.4, rrf >= 0.02, lexical >= 0.08) untuk menghindari false negative dari parsing metadata
    return chunks.filter((chunk) => {
      const exactMatch = chunk.pasal.toUpperCase() === explicit.pasal.toUpperCase();
      const crossRef = chunk.match_source === 'cross_ref_1hop';
      const highScore =
        (chunk.dense_score ?? 0) >= 0.4 ||
        (chunk.rrf_score ?? 0) >= 0.02 ||
        (chunk.lexical_score ?? 0) >= 0.08;

      return exactMatch || crossRef || highScore;
    });
  }

  const allTokens = tokenizeContent(expandLegalSynonyms(query));
  const specificTokens = allTokens.filter((t) => !GENERIC_LEGAL_NOISE_TOKENS.has(t));
  const qTokens = new Set(specificTokens.length > 0 ? specificTokens : allTokens);

  return chunks.filter((chunk) => {
    const docLower = chunk.text.toLowerCase();
    let hits = 0;
    for (const tok of qTokens) {
      if (docLower.includes(tok)) hits += 1;
    }
    const overlap = qTokens.size > 0 ? hits / qTokens.size : 0;

    const strongDense = (chunk.dense_score ?? 0) >= 0.40;
    const strongRrf = (chunk.rrf_score ?? 0) >= 0.022;
    const strongLexical = (chunk.lexical_score ?? 0) >= 0.08;

    return (
      (hits >= 2 && overlap >= 0.25) ||
      (hits >= 1 && (strongDense || strongRrf || strongLexical)) ||
      (chunk.dense_score ?? 0) >= 0.45
    );
  });
}

function detectVersionQuery(query: string): boolean {
  return /\b(53\/2023|53\s+tahun\s+2023|3\/2020|3\s+tahun\s+2020|62\/2016|dicabut|masih\s+berlaku|peraturan\s+lama|perbedaan\s+.*?\s+2023)\b/i.test(
    query
  );
}

/**
 * Membangun dan mengompilasi graf agentic LangGraph.js untuk RAG Regulasi Dikti.
 */
export function createAgenticGraph(deps: GraphDeps) {
  const generateFn = deps.generateFn ?? generateAnswer;

  const workflow = new StateGraph(AgenticState)
    .addNode('guardrail_in', (state) => {
      const check = checkGuardrailIn(state.originalQuery, state.history.length > 0);
      if (!check.allowed) {
        return {
          answer: check.message ?? 'tidak ditemukan di dokumen',
          abstained: true,
          guardrailFlags: { ...state.guardrailFlags, ...check.flags, reason: check.reason },
          trace: [...state.trace, 'guardrail_in(blocked)'],
        };
      }
      return {
        guardrailFlags: { ...state.guardrailFlags, ...check.flags },
        trace: [...state.trace, 'guardrail_in'],
      };
    })

    .addNode('rewrite_query', (state) => {
      const rewritten = rewriteFollowUpDeterministic(state.originalQuery, state.history);
      return {
        workingQuery: rewritten,
        trace: [...state.trace, 'rewrite_query'],
      };
    })

    .addNode('clarify', (state) => {
      const check = checkAmbiguityForClarify(state.workingQuery, state.history);
      return {
        clarificationNeeded: true,
        answer: check.clarifyQuestion ?? 'Mohon perjelas jenjang program yang Anda maksud.',
        guardrailFlags: { ...state.guardrailFlags, clarified: true },
        trace: [...state.trace, 'clarify'],
      };
    })

    .addNode('router', (state) => {
      const explicit = extractExplicitPasalRef(state.workingQuery);
      const needsRepealed = state.includeRepealed || detectVersionQuery(state.workingQuery);

      let route: AgenticRoute = 'hybrid';
      let subQueries = [state.workingQuery];

      if (explicit) {
        route = 'exact_lookup_hybrid';
      } else {
        const decomposed = decomposeMultiHopQuery(state.workingQuery);
        const isMultiHopKeyword =
          /\b(perbedaan|hubungan|bandingkan|sekaligus|serta)\b/i.test(state.workingQuery);
        if (decomposed.length > 1 || isMultiHopKeyword) {
          route = 'multi_hop';
          subQueries = decomposed;
        }
      }

      return {
        route,
        subQueries,
        includeRepealed: needsRepealed,
        trace: [...state.trace, `router(${route})`],
      };
    })

    .addNode('retrieve', async (state) => {
      const queries = state.subQueries.length > 0 ? state.subQueries : [state.workingQuery];
      const merged = new Map<number, RetrievedChunk>();

      const perQueryResults = await Promise.all(
        queries.map((q) =>
          deps.retrieveFn(q, {
            strategy: 'hybrid',
            topK: state.topK,
            useReranker: state.useReranker,
            includeRepealed: state.includeRepealed,
            followCrossRefs: true,
          })
        )
      );

      // Interleave (round-robin) hasil antar sub-query agar semua sumber multi-hop terwakili di top-K
      const maxLen = Math.max(...perQueryResults.map((l) => l.length), 0);
      for (let i = 0; i < maxLen; i++) {
        for (const list of perQueryResults) {
          const chunk = list[i];
          if (chunk && !merged.has(chunk.db_id)) {
            merged.set(chunk.db_id, chunk);
          }
        }
      }

      return {
        chunks: [...merged.values()].slice(0, Math.max(state.topK + 2, 8)),
        trace: [...state.trace, 'retrieve'],
      };
    })

    .addNode('grade_documents', (state) => {
      const relevant = gradeChunksRelevance(state.workingQuery, state.chunks);
      const explicit = extractExplicitPasalRef(state.workingQuery);

      // Bila minimal 1 chunk lolos gate relevansi (dan bukan query Pasal eksplisit),
      // pertahankan top-K kandidat reranked agar konteks antar-ayat/antar-pasal tidak terbuang.
      let finalRelevant: RetrievedChunk[] = [];

      if (relevant.length > 0) {
        finalRelevant = explicit ? relevant : state.chunks.slice(0, state.topK);
      } else if (explicit) {
        // FIX: Untuk explicit pasal, jika gradeChunksRelevance() gagal, 
        // pertahankan chunks dengan skor tinggi sebagai fallback untuk menghindari false negative.
        finalRelevant = state.chunks
          .filter(
            (c) =>
              c.pasal.toUpperCase() === explicit.pasal.toUpperCase() ||
              (c.dense_score ?? 0) >= 0.35 ||
              (c.rrf_score ?? 0) >= 0.015
          )
          .slice(0, state.topK);
      } else {
        finalRelevant = state.chunks.filter((c) => (c.dense_score ?? 0) >= 0.35).slice(0, 3);
      }

      return {
        relevantChunks: finalRelevant,
        trace: [...state.trace, `grade_documents(${finalRelevant.length}/${state.chunks.length})`],
      };
    })

    .addNode('rewrite_retry', (state) => {
      const expanded = expandLegalSynonyms(state.workingQuery);
      const nextQuery =
        state.retryCount === 0
          ? expanded !== state.workingQuery
            ? expanded
            : `${state.workingQuery} ketentuan peraturan pendidikan tinggi`
          : tokenizeContent(expanded).slice(0, 6).join(' ');

      return {
        workingQuery: nextQuery,
        subQueries: [nextQuery],
        retryCount: state.retryCount + 1,
        trace: [...state.trace, `rewrite_retry(${state.retryCount + 1})`],
      };
    })

    .addNode('generate', async (state) => {
      const systemPrompt = loadSystemPrompt();
      let userPrompt = buildUserPrompt(state.originalQuery, state.relevantChunks, state.history);
      if (state.verificationFeedback) {
        userPrompt += `\n\nPERBAIKAN WAJIB ATAS JAWABAN SEBELUMNYA:\n${state.verificationFeedback}\nPastikan HANYA mengutip nomor Pasal yang benar-benar ada di KONTEKS REGULASI.`;
      }

      const llmRes = await generateFn({
        systemPrompt,
        userPrompt,
        temperature: GENERATION_DEFAULTS.temperature,
        maxTokens: GENERATION_DEFAULTS.maxTokens,
      });

      return {
        answer: llmRes.text || 'tidak ditemukan di dokumen',
        tokensIn: state.tokensIn + llmRes.tokensIn,
        tokensOut: state.tokensOut + llmRes.tokensOut,
        costEstimateUsd: Number((state.costEstimateUsd + llmRes.costEstimateUsd).toFixed(6)),
        provider: llmRes.provider,
        model: llmRes.model,
        trace: [...state.trace, 'generate'],
      };
    })

    .addNode('verify_answer', (state) => {
      const check = verifyAnswerCitations(state.answer, state.relevantChunks);
      if (check.leakDetected) {
        return {
          answer:
            'Permintaan ditolak: terdeteksi potensi kebocoran instruksi sistem pada respons.',
          abstained: true,
          verificationFeedback: null,
          guardrailFlags: {
            ...state.guardrailFlags,
            verify_passed: false,
            output_leak_blocked: true,
            verify_issues: check.issues,
          },
          trace: [...state.trace, 'verify_answer(leak_blocked)'],
        };
      }
      if (check.passed) {
        return {
          verificationFeedback: null,
          guardrailFlags: { ...state.guardrailFlags, verify_passed: true },
          trace: [...state.trace, 'verify_answer(ok)'],
        };
      }
      return {
        regenCount: state.regenCount + 1,
        verificationFeedback: check.issues.join(' '),
        guardrailFlags: {
          ...state.guardrailFlags,
          verify_passed: false,
          verify_issues: check.issues,
        },
        trace: [...state.trace, `verify_answer(fail:${check.issues.length})`],
      };
    })

    .addNode('abstain', (state) => ({
      answer: 'tidak ditemukan di dokumen',
      abstained: true,
      guardrailFlags: { ...state.guardrailFlags, abstained: true },
      trace: [...state.trace, 'abstain'],
    }))

    // Edges
    .addEdge(START, 'guardrail_in')
    .addConditionalEdges('guardrail_in', (state) =>
      state.guardrailFlags.blocked === true ? END : 'rewrite_query'
    )
    .addConditionalEdges('rewrite_query', (state) => {
      const clarifyCheck = checkAmbiguityForClarify(state.workingQuery, state.history);
      return clarifyCheck.needsClarification ? 'clarify' : 'router';
    })
    .addEdge('clarify', END)
    .addEdge('router', 'retrieve')
    .addEdge('retrieve', 'grade_documents')
    .addConditionalEdges('grade_documents', (state) => {
      if (state.relevantChunks.length > 0) return 'generate';
      if (state.retryCount < 2) return 'rewrite_retry';
      return 'abstain';
    })
    .addEdge('rewrite_retry', 'retrieve')
    .addEdge('generate', 'verify_answer')
    .addConditionalEdges('verify_answer', (state) => {
      if (state.verificationFeedback === null) return END;
      if (state.regenCount <= 1) return 'generate';
      return 'abstain';
    })
    .addEdge('abstain', END);

  return workflow.compile();
}
