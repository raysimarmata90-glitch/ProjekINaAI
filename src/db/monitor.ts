/**
 * Database Monitoring Script
 * Menampilkan statistik lengkap tentang state database dan sistem RAG
 */

import { createPool } from './pool.js';

interface MetricRow {
  metric: string;
  value: string;
  description: string;
}

interface DocumentStats {
  id: number;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  jenis: string;
  status_berlaku: string;
  jumlah_chunks: string;
  chunks_with_embedding: string;
  avg_token_per_chunk: string;
}

interface QueryStats {
  total_queries: string;
  avg_latency_ms: string;
  min_latency_ms: string;
  max_latency_ms: string;
  avg_tokens_in: string;
  avg_tokens_out: string;
  total_cost: string;
}

interface StorageStats {
  schemaname: string;
  tablename: string;
  total_size: string;
  table_size: string;
  indexes_size: string;
}

async function runMonitoring(): Promise<void> {
  const pool = createPool();

  try {
    console.log('='.repeat(60));
    console.log('📊 DATABASE MONITORING REPORT');
    console.log('='.repeat(60));
    console.log('');

    // 1. Quick Health Check
    console.log('🏥 QUICK HEALTH CHECK');
    console.log('-'.repeat(60));
    
    const healthCheck = await pool.query<MetricRow>(`
      SELECT 
        'Chunks' as metric,
        COUNT(*)::TEXT as value,
        'Total chunks in database' as description
      FROM chunks
      UNION ALL
      SELECT 
        'Documents',
        COUNT(*)::TEXT,
        'Total documents indexed'
      FROM documents
      UNION ALL
      SELECT 
        'Embeddings',
        COUNT(*)::TEXT,
        'Chunks with embeddings'
      FROM chunks WHERE embedding IS NOT NULL
      UNION ALL
      SELECT 
        'TSVectors',
        COUNT(*)::TEXT,
        'Chunks with full-text vectors'
      FROM chunks WHERE tsv IS NOT NULL
      UNION ALL
      SELECT 
        'Queries Logged',
        COUNT(*)::TEXT,
        'Total user queries processed'
      FROM query_logs
      UNION ALL
      SELECT 
        'Total Cost',
        '$' || ROUND(SUM(cost_estimate)::NUMERIC, 6)::TEXT,
        'Cumulative API cost'
      FROM query_logs
    `);

    healthCheck.rows.forEach((row) => {
      console.log(`  ${row.metric.padEnd(20)} : ${row.value.padEnd(15)} (${row.description})`);
    });
    console.log('');

    // 2. Document Breakdown
    console.log('📄 DOCUMENT BREAKDOWN');
    console.log('-'.repeat(60));
    
    const documents = await pool.query<DocumentStats>(`
      SELECT 
        d.id,
        d.nama_peraturan,
        d.nomor,
        d.tahun,
        d.jenis,
        d.status_berlaku,
        COUNT(c.id)::TEXT as jumlah_chunks,
        COUNT(c.embedding)::TEXT as chunks_with_embedding,
        COALESCE(AVG(c.token_count)::INTEGER, 0)::TEXT as avg_token_per_chunk
      FROM documents d
      LEFT JOIN chunks c ON c.document_id = d.id
      GROUP BY d.id, d.nama_peraturan, d.nomor, d.tahun, d.jenis, d.status_berlaku
      ORDER BY d.tahun DESC, d.nomor
    `);

    documents.rows.forEach((doc) => {
      console.log(`  ${doc.nama_peraturan}`);
      console.log(`    Nomor         : ${doc.nomor} Tahun ${doc.tahun}`);
      console.log(`    Status        : ${doc.status_berlaku}`);
      console.log(`    Chunks        : ${doc.jumlah_chunks} (${doc.chunks_with_embedding} with embeddings)`);
      console.log(`    Avg Tokens    : ${doc.avg_token_per_chunk}`);
      console.log('');
    });

    // 3. Chunk Statistics
    console.log('📊 CHUNK STATISTICS');
    console.log('-'.repeat(60));
    
    const chunkStats = await pool.query<{
      min_tokens: number;
      max_tokens: number;
      avg_tokens: number;
      median_tokens: number;
    }>(`
      SELECT 
        MIN(token_count) as min_tokens,
        MAX(token_count) as max_tokens,
        AVG(token_count)::INTEGER as avg_tokens,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY token_count) as median_tokens
      FROM chunks
    `);

    if (chunkStats.rows[0]) {
      const stats = chunkStats.rows[0];
      console.log(`  Min tokens     : ${stats.min_tokens}`);
      console.log(`  Max tokens     : ${stats.max_tokens}`);
      console.log(`  Avg tokens     : ${stats.avg_tokens}`);
      console.log(`  Median tokens  : ${Math.round(stats.median_tokens)}`);
    }
    console.log('');

    // 4. Vector Dimensions Check
    console.log('🔍 VECTOR EMBEDDINGS HEALTH');
    console.log('-'.repeat(60));
    
    const vectorCheck = await pool.query<{
      total: string;
      correct_dimension: string;
      incorrect_dimension: string;
    }>(`
      SELECT 
        COUNT(*)::TEXT as total,
        COUNT(CASE WHEN vector_dims(embedding) = 1536 THEN 1 END)::TEXT as correct_dimension,
        COUNT(CASE WHEN vector_dims(embedding) != 1536 THEN 1 END)::TEXT as incorrect_dimension
      FROM chunks
      WHERE embedding IS NOT NULL
    `);

    if (vectorCheck.rows[0]) {
      const v = vectorCheck.rows[0];
      console.log(`  Total embeddings      : ${v.total}`);
      console.log(`  Correct dimension     : ${v.correct_dimension} (1536D)`);
      console.log(`  Incorrect dimension   : ${v.incorrect_dimension}`);
      
      if (parseInt(v.incorrect_dimension) > 0) {
        console.log('  ⚠️  WARNING: Some embeddings have wrong dimensions!');
      } else {
        console.log('  ✅ All embeddings have correct dimensions');
      }
    }
    console.log('');

    // 5. Query Logs Statistics
    console.log('📝 QUERY LOGS STATISTICS');
    console.log('-'.repeat(60));
    
    const queryStats = await pool.query<QueryStats>(`
      SELECT 
        COUNT(*)::TEXT as total_queries,
        COALESCE(AVG(latency_ms)::INTEGER, 0)::TEXT as avg_latency_ms,
        COALESCE(MIN(latency_ms), 0)::TEXT as min_latency_ms,
        COALESCE(MAX(latency_ms), 0)::TEXT as max_latency_ms,
        COALESCE(AVG(tokens_in)::INTEGER, 0)::TEXT as avg_tokens_in,
        COALESCE(AVG(tokens_out)::INTEGER, 0)::TEXT as avg_tokens_out,
        COALESCE(SUM(cost_estimate), 0)::TEXT as total_cost
      FROM query_logs
    `);

    if (queryStats.rows[0]) {
      const q = queryStats.rows[0];
      console.log(`  Total queries        : ${q.total_queries}`);
      
      if (parseInt(q.total_queries) > 0) {
        console.log(`  Avg latency          : ${q.avg_latency_ms}ms`);
        console.log(`  Min latency          : ${q.min_latency_ms}ms`);
        console.log(`  Max latency          : ${q.max_latency_ms}ms`);
        console.log(`  Avg tokens in        : ${q.avg_tokens_in}`);
        console.log(`  Avg tokens out       : ${q.avg_tokens_out}`);
        console.log(`  Total cost           : $${q.total_cost}`);
      } else {
        console.log('  No queries logged yet. Try using the chatbot!');
      }
    }
    console.log('');

    // 6. Latest Queries
    const latestQueries = await pool.query<{
      created_at: Date;
      query_redacted: string;
      latency_ms: number;
      cost_estimate: string;
    }>(`
      SELECT 
        created_at,
        query_redacted,
        latency_ms,
        cost_estimate::TEXT
      FROM query_logs
      ORDER BY created_at DESC
      LIMIT 5
    `);

    if (latestQueries.rows.length > 0) {
      console.log('🕐 LATEST QUERIES (Last 5)');
      console.log('-'.repeat(60));
      latestQueries.rows.forEach((q, i) => {
        console.log(`  ${i + 1}. [${q.created_at.toISOString()}]`);
        console.log(`     Query: ${q.query_redacted}`);
        console.log(`     Latency: ${q.latency_ms}ms | Cost: $${q.cost_estimate}`);
        console.log('');
      });
    }

    // 7. Storage Statistics
    console.log('💾 STORAGE STATISTICS');
    console.log('-'.repeat(60));
    
    const storage = await pool.query<StorageStats>(`
      SELECT 
        schemaname,
        tablename,
        pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS total_size,
        pg_size_pretty(pg_relation_size(schemaname||'.'||tablename)) AS table_size,
        pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename) - pg_relation_size(schemaname||'.'||tablename)) AS indexes_size
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC
    `);

    storage.rows.forEach((s) => {
      console.log(`  ${s.tablename.padEnd(20)} : ${s.total_size.padEnd(10)} (table: ${s.table_size}, indexes: ${s.indexes_size})`);
    });
    console.log('');

    console.log('='.repeat(60));
    console.log('✅ Monitoring complete!');
    console.log('='.repeat(60));

  } catch (err) {
    console.error('❌ Monitoring failed:', err);
    throw err;
  } finally {
    await pool.end();
  }
}

// Run monitoring
runMonitoring().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[monitor] Error: ${message}`);
  process.exit(1);
});
