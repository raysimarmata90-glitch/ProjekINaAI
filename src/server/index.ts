import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool } from '../db/pool.js';
import { loadSessionHistory } from '../db/sessions.js';
import {
  getDefaultPipelineMode,
  runRagPipeline,
  type PipelineMode,
} from '../rag/pipeline.js';
import type { RetrievalStrategy } from '../rag/retriever.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_DIR = fs.existsSync(path.resolve(__dirname, '../ui/index.html'))
  ? path.resolve(__dirname, '../ui')
  : path.resolve(process.cwd(), 'src/ui');

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

async function startServer(): Promise<void> {
  const pool = createPool();
  const app = express();

  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(UI_DIR));

  app.get('/api/health', async (_req, res) => {
    try {
      const dbRes = await pool.query<{ chunks_count: string }>(
        'SELECT COUNT(*) AS chunks_count FROM chunks'
      );
      res.json({
        ok: true,
        chunks_indexed: Number(dbRes.rows[0]?.chunks_count ?? 0),
        pipeline_mode: getDefaultPipelineMode(),
        llm_provider: process.env.LLM_PROVIDER ?? 'gemini',
        llm_model: process.env.LLM_MODEL ?? 'gemini-2.5-flash',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/sessions/:sessionId', async (req, res) => {
    try {
      const messages = await loadSessionHistory(pool, req.params.sessionId, 20);
      res.json({ session_id: req.params.sessionId, messages });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const body = req.body as {
        query?: string;
        sessionId?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        pipelineMode?: PipelineMode;
        strategy?: RetrievalStrategy;
        topK?: number;
        useReranker?: boolean;
        includeRepealed?: boolean;
      };

      const query = body.query?.trim();
      if (!query) {
        res.status(400).json({ error: 'Field "query" wajib diisi.' });
        return;
      }

      const strategy: RetrievalStrategy =
        body.strategy === 'dense' || body.strategy === 'lexical' || body.strategy === 'hybrid'
          ? body.strategy
          : 'hybrid';

      const pipelineMode: PipelineMode | undefined =
        body.pipelineMode === 'baseline' || body.pipelineMode === 'agentic'
          ? body.pipelineMode
          : undefined;

      const result = await runRagPipeline(pool, {
        query,
        sessionId: body.sessionId?.trim() || undefined,
        history: Array.isArray(body.history) ? body.history : undefined,
        pipelineMode,
        strategy,
        topK: typeof body.topK === 'number' ? Math.min(12, Math.max(1, body.topK)) : 6,
        useReranker: body.useReranker !== false,
        includeRepealed: body.includeRepealed === true,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  app.listen(PORT, () => {
    console.log(
      `[server] Chatbot Regulasi Dikti berjalan di http://localhost:${PORT} (mode=${getDefaultPipelineMode()})`
    );
  });
}

startServer().catch((err: unknown) => {
  console.error('[server] Gagal start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
