/**
 * Script diagnosis bug: Query Pasal 35 mendapat abstain meskipun chunk berhasil di-retrieve.
 * Menjalankan query melalui pipeline agentic dan menampilkan trace node demi node.
 */

import 'dotenv/config';
import { createPool } from '../src/db/pool.js';
import { runAgenticRag } from '../src/rag/pipeline.js';

async function main() {
  const pool = createPool();

  console.log('='.repeat(80));
  console.log('DIAGNOSIS BUG: Query Pasal 35 UU 12/2012');
  console.log('='.repeat(80));
  console.log('');

  const testQuery = 'Apa saja mata kuliah wajib kurikulum sarjana menurut Pasal 35 UU 12/2012?';

  console.log(`Query: "${testQuery}"`);
  console.log('');
  console.log('-'.repeat(80));
  console.log('Menjalankan pipeline agentic...');
  console.log('-'.repeat(80));
  console.log('');

  const result = await runAgenticRag(pool, {
    query: testQuery,
    history: [],
    includeRepealed: false,
  });

  console.log('=== HASIL EKSEKUSI ===');
  console.log('');
  console.log(`Answer: ${result.answer}`);
  console.log(`Abstained: ${result.abstained}`);
  console.log('');
  console.log(`Jumlah chunks retrieved: ${result.chunks.length}`);
  console.log('');

  // Tampilkan detail setiap chunk
  if (result.chunks.length > 0) {
    console.log('=== CHUNKS RETRIEVED ===');
    result.chunks.forEach((chunk, idx) => {
      console.log('');
      console.log(`Chunk ${idx + 1}:`);
      console.log(`  DB ID: ${chunk.db_id}`);
      console.log(`  Document: ${chunk.document_id}`);
      console.log(`  Pasal: ${chunk.pasal_normalized || 'N/A'}`);
      console.log(`  Ayat: ${chunk.ayat_normalized || 'N/A'}`);
      console.log(`  Dense Score: ${chunk.dense_score?.toFixed(4) || 'N/A'}`);
      console.log(`  Lexical Score: ${chunk.lexical_score?.toFixed(4) || 'N/A'}`);
      console.log(`  Text (first 200 chars): ${chunk.text_raw.substring(0, 200).replace(/\n/g, ' ')}...`);
    });
  }

  console.log('');
  console.log('=== TRACE NODE-BY-NODE ===');
  console.log('');
  result.metadata.trace.forEach((node, idx) => {
    console.log(`${idx + 1}. ${node}`);
  });

  console.log('');
  console.log('=== GUARDRAIL FLAGS ===');
  console.log(JSON.stringify(result.metadata.guardrail_flags, null, 2));

  console.log('');
  console.log('=== METADATA ===');
  console.log(`Tokens In: ${result.metadata.tokens_in}`);
  console.log(`Tokens Out: ${result.metadata.tokens_out}`);
  console.log(`Cost: $${result.metadata.cost_estimate}`);
  console.log(`Provider: ${result.metadata.provider}`);
  console.log(`Model: ${result.metadata.model}`);

  console.log('');
  console.log('='.repeat(80));
  console.log('NODE PERTAMA YANG MENYEBABKAN ABSTAIN:');
  console.log('='.repeat(80));

  // Analisis trace untuk menemukan node penyebab abstain
  const trace = result.metadata.trace;
  let causeNode = 'UNKNOWN';

  if (result.abstained) {
    // Cek apakah ada node abstain eksplisit
    const abstainNode = trace.find(t => t.includes('abstain'));
    if (abstainNode) {
      causeNode = abstainNode;
      console.log(`\n⚠️ Node: ${causeNode}`);

      // Analisis penyebab berdasarkan trace sebelumnya
      const gradeNode = trace.find(t => t.includes('grade_documents'));
      if (gradeNode) {
        console.log(`   Setelah: ${gradeNode}`);
        const match = gradeNode.match(/grade_documents\((\d+)\/(\d+)\)/);
        if (match) {
          const relevant = parseInt(match[1] || '0');
          const total = parseInt(match[2] || '0');
          console.log(`   Relevant chunks: ${relevant} dari ${total}`);
          if (relevant === 0) {
            console.log(`   ❌ PENYEBAB: grade_documents memfilter semua chunks (0 relevant)`);
          }
        }
      }

      const verifyNode = trace.find(t => t.includes('verify_answer'));
      if (verifyNode && verifyNode.includes('fail')) {
        console.log(`   ❌ PENYEBAB: verify_answer gagal, regenerasi mencapai limit`);
        console.log(`   Verify issues: ${JSON.stringify(result.metadata.guardrail_flags.verify_issues)}`);
      }
    }

    // Cek guardrail_in blocked
    if (trace.includes('guardrail_in(blocked)')) {
      causeNode = 'guardrail_in(blocked)';
      console.log(`\n❌ Node: ${causeNode}`);
      console.log(`   Reason: ${result.metadata.guardrail_flags.reason}`);
    }
  }

  console.log('');
  console.log('='.repeat(80));
  console.log('DIAGNOSIS SELESAI');
  console.log('='.repeat(80));

  await pool.end();
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
