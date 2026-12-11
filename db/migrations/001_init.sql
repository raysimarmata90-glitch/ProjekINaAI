-- Migration 001: Initial schema for Indonesian Higher Education Regulations RAG
-- Memerlukan ekstensi pgvector untuk penyimpanan dan pencarian semantic embedding.

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Tabel metadata dokumen peraturan
CREATE TABLE IF NOT EXISTS documents (
  id BIGSERIAL PRIMARY KEY,
  nama_peraturan TEXT NOT NULL,
  nomor TEXT NOT NULL,
  tahun INTEGER NOT NULL CHECK (tahun >= 1945 AND tahun <= 2100),
  jenis TEXT NOT NULL,
  status_berlaku TEXT NOT NULL DEFAULT 'berlaku'
    CHECK (status_berlaku IN ('berlaku', 'diubah', 'dicabut')),
  url_sumber TEXT NOT NULL,
  tanggal_diambil TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lisensi TEXT NOT NULL,
  hash_file TEXT NOT NULL,
  UNIQUE (nama_peraturan, nomor, tahun)
);

-- 2. Tabel chunks berbasis struktur hukum (Bab/Bagian/Pasal/Ayat)
-- Dimensi vector(384) disesuaikan dengan default model Xenova/multilingual-e5-small.
CREATE TABLE IF NOT EXISTS chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  bab TEXT,
  bagian TEXT,
  pasal TEXT,
  ayat TEXT,
  judul_pasal TEXT,
  text TEXT NOT NULL,
  text_raw TEXT NOT NULL,
  token_count INTEGER NOT NULL CHECK (token_count >= 0),
  embedding vector(384),
  tsv tsvector,
  rujukan_pasal TEXT[] NOT NULL DEFAULT '{}',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 3. Tabel log kueri untuk observabilitas, evaluasi latensi/biaya, dan audit guardrail
CREATE TABLE IF NOT EXISTS query_logs (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  query_redacted TEXT NOT NULL,
  retrieved_ids BIGINT[] NOT NULL DEFAULT '{}',
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  tokens_in INTEGER NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
  tokens_out INTEGER NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
  cost_estimate NUMERIC(12, 6) NOT NULL DEFAULT 0,
  guardrail_flags JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Index pencarian hybrid & relasional:
-- HNSW dipilih dibanding IVFFlat karena tidak butuh training centroids pada tabel kosong
-- (reproducible saat db:setup dijalankan sebelum data:index) dan recall tinggi pada korpus regulasi.
CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- GIN index untuk pencarian full-text / keyword exact (nomor pasal, istilah akreditasi, SKS, dll.)
CREATE INDEX IF NOT EXISTS idx_chunks_tsv_gin
  ON chunks USING gin (tsv);

-- B-tree index untuk join dan filter dokumen/pasal
CREATE INDEX IF NOT EXISTS idx_chunks_document_id
  ON chunks (document_id);

CREATE INDEX IF NOT EXISTS idx_chunks_pasal
  ON chunks (pasal);
