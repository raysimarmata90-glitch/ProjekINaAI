import { createPool } from '../db/pool.js';
import { getDefaultPipelineMode, runRagPipeline, type PipelineMode } from './pipeline.js';
import type { RetrievalStrategy } from './retriever.js';

const DEFAULT_DEMO_QUERY = 'Berapa masa studi maksimal program sarjana?';

async function main(): Promise<void> {
  const strategyArg = process.argv.find((a) => a.startsWith('--strategy='))?.split('=')[1];
  const strategy: RetrievalStrategy =
    strategyArg === 'dense' || strategyArg === 'lexical' || strategyArg === 'hybrid'
      ? strategyArg
      : 'hybrid';

  const modeArg = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1];
  const pipelineMode: PipelineMode =
    modeArg === 'baseline' || modeArg === 'agentic' ? modeArg : getDefaultPipelineMode();

  const sessionId = process.argv.find((a) => a.startsWith('--session='))?.split('=')[1];
  const queryArg = process.argv.find((a) => !a.startsWith('-') && !a.endsWith('.ts'));
  const query = queryArg || DEFAULT_DEMO_QUERY;

  const pool = createPool();
  try {
    console.log(`[demo] Query: "${query}" (mode=${pipelineMode}, strategy=${strategy})`);
    const res = await runRagPipeline(pool, { query, strategy, pipelineMode, sessionId });

    console.log('\n=== Retrieved Chunks ===');
    for (const [idx, ch] of res.retrieved_chunks.entries()) {
      console.log(
        `[${idx + 1}] ${ch.chunk_id} | source=${ch.match_source} | status=${ch.status_berlaku} | rrf=${ch.rrf_score?.toFixed(4) ?? '-'} | rerank=${ch.rerank_score?.toFixed(4) ?? '-'}`
      );
      console.log(ch.text_raw);
      console.log('---');
    }

    console.log('\n=== Jawaban Chatbot ===');
    console.log(res.answer);
    console.log('\n=== Meta ===');
    console.log(res.meta);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[demo] Gagal: ${message}`);
  process.exit(1);
});
