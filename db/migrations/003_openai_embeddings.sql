-- Migration 003: Support OpenAI embeddings (1536 dimensions)
-- Mengubah kolom embedding dari vector(384) ke vector(1536)
-- untuk mendukung text-embedding-3-small sebagai fallback saat Node.js 32-bit

-- Drop index HNSW yang ada (bergantung pada dimensi vector)
DROP INDEX IF EXISTS idx_chunks_embedding_hnsw;

-- Alter kolom embedding ke dimensi 1536
ALTER TABLE chunks ALTER COLUMN embedding TYPE vector(1536);

-- Buat ulang index HNSW dengan dimensi baru
CREATE INDEX idx_chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Catatan: Data existing akan null untuk embedding column setelah ALTER TYPE.
-- Jalankan npm run data:index untuk re-generate embeddings.
