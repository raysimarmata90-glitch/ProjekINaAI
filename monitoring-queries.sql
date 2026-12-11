-- ============================================
-- Database Monitoring Queries
-- Inaai - Chatbot Regulasi Dikti
-- ============================================

-- 1. OVERVIEW STATISTICS
-- ============================================

-- Jumlah total chunks
SELECT COUNT(*) as total_chunks FROM chunks;

-- Jumlah total dokumen
SELECT COUNT(*) as total_documents FROM documents;

-- Jumlah chunks dengan embeddings
SELECT COUNT(*) as chunks_with_embeddings 
FROM chunks 
WHERE embedding IS NOT NULL;

-- Jumlah chunks tanpa embeddings (should be 0)
SELECT COUNT(*) as chunks_without_embeddings 
FROM chunks 
WHERE embedding IS NULL;


-- 2. DOCUMENT BREAKDOWN
-- ============================================

-- Daftar dokumen dengan jumlah chunks masing-masing
SELECT 
    d.id,
    d.nama_peraturan,
    d.nomor,
    d.tahun,
    d.jenis,
    d.status_berlaku,
    COUNT(c.id) as jumlah_chunks,
    COUNT(c.embedding) as chunks_with_embedding,
    AVG(c.token_count) as avg_token_per_chunk
FROM documents d
LEFT JOIN chunks c ON c.document_id = d.id
GROUP BY d.id, d.nama_peraturan, d.nomor, d.tahun, d.jenis, d.status_berlaku
ORDER BY d.tahun DESC, d.nomor;


-- 3. CHUNK STATISTICS
-- ============================================

-- Distribusi panjang chunks (token count)
SELECT 
    MIN(token_count) as min_tokens,
    MAX(token_count) as max_tokens,
    AVG(token_count)::INTEGER as avg_tokens,
    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY token_count) as median_tokens
FROM chunks;

-- Top 10 chunks terpanjang
SELECT 
    c.id,
    d.nama_peraturan,
    c.pasal,
    c.judul_pasal,
    c.token_count,
    LEFT(c.text, 100) || '...' as preview
FROM chunks c
JOIN documents d ON d.id = c.document_id
ORDER BY c.token_count DESC
LIMIT 10;


-- 4. STRUCTURAL ANALYSIS
-- ============================================

-- Distribusi chunks per BAB
SELECT 
    bab,
    COUNT(*) as jumlah_chunks,
    AVG(token_count)::INTEGER as avg_tokens
FROM chunks
WHERE bab IS NOT NULL
GROUP BY bab
ORDER BY bab;

-- Jumlah chunks dengan rujukan pasal
SELECT 
    COUNT(*) as chunks_with_references,
    COUNT(*) * 100.0 / (SELECT COUNT(*) FROM chunks) as percentage
FROM chunks
WHERE array_length(rujukan_pasal, 1) > 0;

-- Top 10 pasal yang paling banyak dirujuk
SELECT 
    UNNEST(rujukan_pasal) as pasal_rujukan,
    COUNT(*) as jumlah_rujukan
FROM chunks
WHERE array_length(rujukan_pasal, 1) > 0
GROUP BY pasal_rujukan
ORDER BY jumlah_rujukan DESC
LIMIT 10;


-- 5. QUERY LOGS ANALYSIS
-- ============================================

-- Total queries yang sudah dilakukan
SELECT COUNT(*) as total_queries FROM query_logs;

-- Latest 10 queries dengan detail
SELECT 
    id,
    created_at,
    query_redacted,
    latency_ms,
    tokens_in,
    tokens_out,
    cost_estimate,
    array_length(retrieved_ids, 1) as chunks_retrieved
FROM query_logs
ORDER BY created_at DESC
LIMIT 10;

-- Query statistics (jika ada data)
SELECT 
    COUNT(*) as total_queries,
    AVG(latency_ms)::INTEGER as avg_latency_ms,
    MIN(latency_ms) as min_latency_ms,
    MAX(latency_ms) as max_latency_ms,
    AVG(tokens_in)::INTEGER as avg_tokens_in,
    AVG(tokens_out)::INTEGER as avg_tokens_out,
    SUM(cost_estimate) as total_cost
FROM query_logs;

-- Queries dengan latency tertinggi
SELECT 
    created_at,
    query_redacted,
    latency_ms,
    cost_estimate
FROM query_logs
ORDER BY latency_ms DESC
LIMIT 10;

-- Daily query volume (jika ada data)
SELECT 
    DATE(created_at) as date,
    COUNT(*) as queries,
    AVG(latency_ms)::INTEGER as avg_latency,
    SUM(cost_estimate) as daily_cost
FROM query_logs
GROUP BY DATE(created_at)
ORDER BY date DESC;


-- 6. INDEX HEALTH CHECK
-- ============================================

-- Check all indexes
SELECT 
    schemaname,
    tablename,
    indexname,
    indexdef
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY tablename, indexname;

-- Index usage statistics (requires pg_stat_user_indexes)
SELECT 
    schemaname,
    tablename,
    indexname,
    idx_scan as times_used,
    idx_tup_read as tuples_read,
    idx_tup_fetch as tuples_fetched
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan DESC;


-- 7. VECTOR SEARCH HEALTH
-- ============================================

-- Check vector dimensions consistency
SELECT 
    COUNT(*) as total,
    COUNT(CASE WHEN vector_dims(embedding) = 1536 THEN 1 END) as correct_dimension,
    COUNT(CASE WHEN vector_dims(embedding) != 1536 THEN 1 END) as incorrect_dimension
FROM chunks
WHERE embedding IS NOT NULL;

-- Sample vector magnitudes (untuk check normalization)
SELECT 
    id,
    document_id,
    pasal,
    vector_dims(embedding) as dimensions,
    (embedding <-> '[0,0,0]'::vector) as magnitude_proxy
FROM chunks
WHERE embedding IS NOT NULL
LIMIT 10;


-- 8. FULL-TEXT SEARCH HEALTH
-- ============================================

-- Chunks dengan tsv populated
SELECT 
    COUNT(*) as total_chunks,
    COUNT(tsv) as chunks_with_tsv,
    COUNT(*) - COUNT(tsv) as chunks_without_tsv
FROM chunks;

-- Sample tsv content
SELECT 
    id,
    pasal,
    LEFT(text, 50) as text_preview,
    to_tsvector('indonesian', text) as tsv_sample
FROM chunks
LIMIT 5;


-- 9. STORAGE ANALYSIS
-- ============================================

-- Table sizes
SELECT 
    schemaname,
    tablename,
    pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS total_size,
    pg_size_pretty(pg_relation_size(schemaname||'.'||tablename)) AS table_size,
    pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename) - pg_relation_size(schemaname||'.'||tablename)) AS indexes_size
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC;


-- 10. QUICK HEALTH CHECK (RUN THIS FIRST)
-- ============================================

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
    'Chunks with embeddings (should equal Chunks)'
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
    '$' || ROUND(SUM(cost_estimate)::NUMERIC, 4)::TEXT,
    'Cumulative API cost'
FROM query_logs;
