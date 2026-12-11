# Dokumentasi Proyek - Index

## 📚 Dokumen Utama

### 1. [README.md](../README.md)
**Quick Start Guide**
- Setup dan instalasi
- Perintah-perintah utama
- Struktur repository
- Teknologi yang digunakan

### 2. [dokumentasi-teknis.md](dokumentasi-teknis.md) | [PDF](dokumentasi-teknis.pdf)
**Dokumentasi Teknis Lengkap** (untuk submission)
- Arsitektur sistem
- Pipeline data (Soal 1)
- Implementasi chatbot (Soal 2)
- Evaluasi reproducible (Soal 3)
- Hasil evaluasi
- Cara menjalankan
- Troubleshooting

### 3. [HASIL-EVALUASI.md](HASIL-EVALUASI.md)
**Analisis Mendalam Hasil Evaluasi**
- Perbandingan strategi (baseline vs agentic)
- Analisis per kategori pertanyaan
- Performance metrics & scalability
- Recommendations untuk improvement

---

## 📊 Data & Hasil

### Golden Test Set
- **File:** [`eval/golden_set.jsonl`](../eval/golden_set.jsonl)
- **Deskripsi:** 30 pertanyaan dengan ground truth untuk evaluasi
- **Format:** JSONL dengan fields: id, question, expected_answer, expected_citations, category, difficulty

### Dataset Hasil Cleaning
- **Lokasi:** `data/processed/`
- **Files:**
  - `chunks.jsonl` - Semua chunks yang telah diproses (~8000 chunks)
  - `*.cleaned.txt` - Text yang telah dibersihkan per dokumen
  - `quality-report.json` - Metrik kualitas cleaning
  - `dedup-report.json` - Laporan deduplikasi

### Hasil Evaluasi
- **Lokasi:** `eval/results/`
- **Latest:** `2026-12-11T06-10-35-offline-default/`
  - `results.json` - Raw results
  - `scores.csv` - **Tabel skor per pertanyaan** ⭐
  - `summary.md` - Ringkasan agregat ⭐

---

## 💻 Kode (Reproducible)

### Soal 1: Pipeline Data

**Fetch PDFs:**
- File: [`src/data/fetch.ts`](../src/data/fetch.ts)
- Run: `npm run data:fetch`
- Output: `data/raw/*.pdf` + `data/sources.json`

**Clean & Process:**
- File: [`src/data/pipeline.ts`](../src/data/pipeline.ts)
- Run: `npm run data:clean`
- Steps: Extract → Clean → Parse → Chunk → Dedup → Validate
- Output: `data/processed/chunks.jsonl`

**Index to Database:**
- File: [`src/data/index.ts`](../src/data/index.ts)
- Run: `npm run data:index`
- Steps: Generate embeddings → Build tsvector → Insert to PostgreSQL

### Soal 2: Chatbot Implementation

**Baseline RAG:**
- File: [`src/rag/baseline.ts`](../src/rag/baseline.ts)
- Mode: `PIPELINE_MODE=baseline`
- Features: Single-pass hybrid retrieval + LLM generation

**Agentic RAG:**
- File: [`src/rag/agentic.ts`](../src/rag/agentic.ts)
- Mode: `PIPELINE_MODE=agentic`
- Features: LangGraph with 4 nodes (query understanding, retrieval, synthesis, iteration)

**Guardrails:**
- File: [`src/rag/guardrails.ts`](../src/rag/guardrails.ts)
- Features: Input validation, hallucination detection, citation enforcement

**Web Server:**
- File: [`src/server/index.ts`](../src/server/index.ts)
- Run: `npm run dev`
- Access: http://localhost:3000

### Soal 3: Evaluasi Reproducible

**Evaluation Runner:**
- File: [`eval/run_eval.ts`](../eval/run_eval.ts)
- Run: `npm run eval` (online) atau `npm run eval -- --offline`
- Output: `eval/results/<timestamp>/`

**Metrics Computation:**
- File: [`eval/metrics.ts`](../eval/metrics.ts)
- Metrics: Recall@K, Precision@K, MRR, Hit Rate, LLM-as-judge scores

**Inter-Rater Agreement:**
- File: [`eval/agreement.ts`](../eval/agreement.ts)
- Run: `npm run eval:agreement -- <path/to/manual-judgments.csv>`
- Output: Cohen's Kappa, agreement rate, confusion matrix

---

## 📐 Diagram & Visualisasi

### Arsitektur Sistem
- **Mermaid:** [`diagrams/architecture.mmd`](diagrams/architecture.mmd)
- **PNG:** [`diagrams/architecture.png`](diagrams/architecture.png)

### Data Flow
- **Mermaid:** [`diagrams/data-flow.mmd`](diagrams/data-flow.mmd)
- **PNG:** [`diagrams/data-flow.png`](diagrams/data-flow.png)

### Query Flow
- **Mermaid:** [`diagrams/query-flow.mmd`](diagrams/query-flow.mmd)
- **PNG:** [`diagrams/query-flow.png`](diagrams/query-flow.png)

### Agentic RAG Graph
- **Mermaid:** [`diagrams/agentic-rag-graph.md`](diagrams/agentic-rag-graph.md)

---

## 📝 Chapter Drafts (untuk Thesis/Laporan)

### Bab 3: Data Preparation
- **File:** [`chapters/bab3-data-preparation.md`](chapters/bab3-data-preparation.md)
- **Isi:** Pipeline data, cleaning methodology, chunking strategy

### Bab 4: Modeling
- **File:** [`chapters/bab4-modeling.md`](chapters/bab4-modeling.md)
- **Isi:** RAG architecture, baseline vs agentic, retrieval & generation

---

## 🔧 Database

### Migrations
- **Lokasi:** `db/migrations/`
- **Files:**
  - `001_init.sql` - Initial schema + pgvector setup (384 dim untuk local embedding)
  - `002_sessions.sql` - Session tracking
  - `003_openai_embeddings.sql` - Alternative schema untuk 1536 dim (API embedding)

### Setup Scripts
- **Setup:** [`src/db/setup.ts`](../src/db/setup.ts) - Buat database + run migrations
- **Verify:** [`src/db/verify.ts`](../src/db/verify.ts) - Verifikasi schema & indexes
- **Monitor:** [`src/db/monitor.ts`](../src/db/monitor.ts) - Performance monitoring

---

## 🧪 Testing

### Unit Tests
- File: [`src/run-tests.ts`](../src/run-tests.ts)
- Run: `npm run test`
- Coverage: Cleaner, parser, RAG, guardrails, LangGraph

---

## 🎯 Checklist Submission

### ✅ Kode (Soal 1, 2, 3)
- [x] Pipeline data: `src/data/`
- [x] Chatbot: `src/rag/`, `src/server/`
- [x] Eval script: `eval/`

### ✅ Data
- [x] Dataset hasil cleaning: `data/processed/chunks.jsonl`
- [x] Golden test set: `eval/golden_set.jsonl`
- [x] Script untuk reproduce: `npm run data:clean`

### ✅ Hasil Evaluasi
- [x] Tabel skor per pertanyaan: `eval/results/.../scores.csv`
- [x] Ringkasan: `eval/results/.../summary.md` + `docs/HASIL-EVALUASI.md`

### ✅ Dokumentasi
- [x] Dokumentasi teknis Markdown: `docs/dokumentasi-teknis.md`
- [x] Dokumentasi teknis PDF: `docs/dokumentasi-teknis.pdf` (generate dengan `npm run docs:pdf`)
- [x] README singkat: `README.md`

---

## 📖 Cara Generate PDF

Lihat: [README-GENERATE-PDF.md](README-GENERATE-PDF.md)

**Quick command:**
```bash
npm run docs:pdf
```

Atau manual:
```bash
cd docs
pandoc dokumentasi-teknis.md -o dokumentasi-teknis.pdf --pdf-engine=xelatex -V geometry:margin=1in --toc
```

---

## 🔗 Useful Links

- **Pandoc:** https://pandoc.org/installing.html
- **pgvector:** https://github.com/pgvector/pgvector
- **LangGraph:** https://langchain-ai.github.io/langgraphjs/
- **Transformers.js:** https://huggingface.co/docs/transformers.js/

---

**Last Updated:** December 11, 2026  
**Version:** 0.1.0
