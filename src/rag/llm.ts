import 'dotenv/config';

export type LlmProvider = 'gemini' | 'openai' | 'anthropic' | 'ollama';

export interface LlmGenerateRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LlmGenerateResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  costEstimateUsd: number;
  provider: LlmProvider;
  model: string;
}

export const GENERATION_DEFAULTS = {
  /**
   * Temperature rendah (0.1) menekan sampling stokastik agar angka (144 SKS, 45 jam, 2x Masa Tempuh)
   * dan penolakan "tidak ditemukan di dokumen" konsisten & deterministik.
   */
  temperature: 0.1,
  maxTokens: 700,
  topK: 6,
} as const;

export function getLlmConfig(): {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  ollamaBaseUrl: string;
} {
  const providerRaw = (process.env.LLM_PROVIDER ?? 'gemini').trim().toLowerCase();
  const provider: LlmProvider =
    providerRaw === 'openai' ||
    providerRaw === 'anthropic' ||
    providerRaw === 'ollama' ||
    providerRaw === 'gemini'
      ? providerRaw
      : 'gemini';

  const apiKey = (process.env.LLM_API_KEY ?? '').trim();
  const model = (process.env.LLM_MODEL ?? 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
  const ollamaBaseUrl = (process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434').trim();

  return { provider, apiKey, model, ollamaBaseUrl };
}

/**
 * Menyamarkan PII umum (NIK 16 digit, email, nomor HP) sebelum dicatat ke query_logs.
 */
export function redactQueryPii(query: string): string {
  return query
    .replace(/\b\d{16}\b/g, '[NIK_REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_REDACTED]')
    .replace(/(?:\+62|62|0)8[1-9][0-9]{6,10}\b/g, '[PHONE_REDACTED]');
}

function estimateCostUsd(provider: LlmProvider, tokensIn: number, tokensOut: number): number {
  if (provider === 'ollama') return 0;
  // Estimasi kasar tarif model kelas flash/mini untuk observabilitas hackathon
  return Number(((tokensIn * 0.15 + tokensOut * 0.6) / 1_000_000).toFixed(6));
}

/**
 * Adapter LLM provider-agnostic (Gemini, OpenAI, Anthropic, Ollama) berbasis fetch standar Node 20+.
 */
export async function generateAnswer(req: LlmGenerateRequest): Promise<LlmGenerateResponse> {
  const cfg = getLlmConfig();
  const temperature = Math.min(0.2, Math.max(0, req.temperature ?? GENERATION_DEFAULTS.temperature));
  const maxTokens = req.maxTokens ?? GENERATION_DEFAULTS.maxTokens;

  if (cfg.provider !== 'ollama' && !cfg.apiKey) {
    throw new Error(
      `LLM_API_KEY belum diisi di .env untuk provider "${cfg.provider}". Isi LLM_API_KEY atau gunakan LLM_PROVIDER=ollama.`
    );
  }

  if (cfg.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const tokensIn = data.usageMetadata?.promptTokenCount ?? 0;
    const tokensOut = data.usageMetadata?.candidatesTokenCount ?? 0;
    return {
      text: text.trim(),
      tokensIn,
      tokensOut,
      costEstimateUsd: estimateCostUsd('gemini', tokensIn, tokensOut),
      provider: 'gemini',
      model: cfg.model,
    };
  }

  if (cfg.provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    const tokensIn = data.usage?.prompt_tokens ?? 0;
    const tokensOut = data.usage?.completion_tokens ?? 0;
    return {
      text: text.trim(),
      tokensIn,
      tokensOut,
      costEstimateUsd: estimateCostUsd('openai', tokensIn, tokensOut),
      provider: 'openai',
      model: cfg.model,
    };
  }

  if (cfg.provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.model,
        system: req.systemPrompt,
        temperature,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: req.userPrompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = data.content?.map((c) => c.text ?? '').join('') ?? '';
    const tokensIn = data.usage?.input_tokens ?? 0;
    const tokensOut = data.usage?.output_tokens ?? 0;
    return {
      text: text.trim(),
      tokensIn,
      tokensOut,
      costEstimateUsd: estimateCostUsd('anthropic', tokensIn, tokensOut),
      provider: 'anthropic',
      model: cfg.model,
    };
  }

  // Ollama local
  const res = await fetch(`${cfg.ollamaBaseUrl.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: cfg.model,
      stream: false,
      options: { temperature, num_predict: maxTokens },
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`Ollama API error (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  return {
    text: (data.message?.content ?? '').trim(),
    tokensIn: data.prompt_eval_count ?? 0,
    tokensOut: data.eval_count ?? 0,
    costEstimateUsd: 0,
    provider: 'ollama',
    model: cfg.model,
  };
}
