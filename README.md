# Chatbot Regulasi Pendidikan Tinggi Indonesia (RAG)

Chatbot tanya jawab berbasis Retrieval-Augmented Generation (RAG) untuk regulasi pendidikan tinggi Indonesia (standar nasional, beban SKS, masa studi, akreditasi, penjaminan mutu, hak dan kewajiban mahasiswa). Sistem hanya menjawab berdasarkan dokumen sumber di database (`text_raw`) dan wajib mencantumkan dasar hukum (`Nama Peraturan + Nomor + Tahun + Pasal + Ayat`), atau menjawab `"tidak ditemukan di dokumen"` apabila bukti tidak mencukupi.

## 📚 Dokumentasi

Untuk dokumentasi lengkap, lihat:
- 📖 **[Dokumentasi Teknis](docs/dokumentasi-teknis.md)** - Dokumentasi lengkap sistem (Markdown)
- 📄 **[Dokumentasi Teknis PDF](docs/dokumentasi-teknis.pdf)** - Versi PDF untuk submission
- 📊 **[Hasil Evaluasi](docs/HASIL-EVALUASI.md)** - Analisis mendalam hasil evaluasi
- 📑 **[Index Dokumentasi](docs/INDEX.md)** - Index semua dokumen & navigasi
- 📋 **[Cara Generate PDF](docs/README-GENERATE-PDF.md)** - Instruksi generate dokumentasi PDF

## ✨ Fitur Utama

- ✅ **Dual Pipeline**: Baseline RAG (cepat) dan Agentic RAG dengan LangGraph (akurat)
- ✅ **Hybrid Search**: Vector similarity (pgvector HNSW) + Keyword search (tsvector GIN)
- ✅ **Citation Enforcement**: Setiap jawaban HARUS mencantumkan dasar hukum lengkap
- ✅ **Guardrails**: Input validation, hallucination detection, grounding check
- ✅ **Reproducible Pipeline**: Data cleaning, chunking, embedding, dan evaluasi fully reproducible
- ✅ **Multi-LLM Support**: Gemini, OpenAI, Anthropic, atau Ollama local
- ✅ **Local/API Embedding**: Pilih antara local model (Xenova) atau API (OpenAI)

## Prasyarat

- **Node.js `>= 20.0.0` (64-bit `x64`/`arm64`)** untuk menjalankan embedding lokal `@huggingface/transformers` (`onnxruntime-node`), *atau* gunakan `EMBEDDING_PROVIDER=api` di `.env`
- **PostgreSQL** (`localhost:5432`, user `postgres`) dengan ekstensi **`pgvector`** terpasang
- API Key LLM (`LLM_API_KEY` untuk `gemini` / `openai` / `anthropic`) atau **Ollama** lokal

## Setup `.env`

Salin `.env.example` menjadi `.env`, lalu isi rahasia secara manual (jangan pernah commit `.env`):

```bash
cp .env.example .env
```

Isi variabel utama di `.env`:
- `DATABASE_URL=postgresql://postgres:<PASSWORD>@localhost:5432/Inaai`
- `LLM_PROVIDER=gemini` (opsi: `gemini | openai | anthropic | ollama`)
- `LLM_API_KEY=<API_KEY_ANDA>`
- `LLM_MODEL=gemini-2.5-flash`
- `EMBEDDING_PROVIDER=local` (`Xenova/multilingual-e5-small`, 384 dimensi via `001_init.sql`) atau `api` (`text-embedding-3-small`, 1536 dimensi via `003_openai_embeddings.sql`)
- `EMBEDDING_MODEL=Xenova/multilingual-e5-small`
- `PIPELINE_MODE=agentic` (opsi: `baseline | agentic`)

## Urutan Perintah dari Nol

```bash
npm install
npm run db:setup      # Buat database (bila belum ada), extension vector, tabel & index HNSW/GIN
npm run db:verify     # Verifikasi SELECT 1, extension vector, tabel, dan index
npm run data:fetch    # Unduh PDF resmi dari peraturan.go.id & tulis data/sources.json
npm run data:clean    # Ekstrak PDF, clean, parse Bab/Pasal/Ayat, chunk, dedup & validasi
npm run data:index    # Hitung embedding (batch + resume) & simpan ke Postgres (pgvector + tsvector)
npm run dev           # Jalankan server Express & antarmuka web lokal (http://localhost:3000)
npm run eval          # Jalankan evaluasi reproducible -> /eval/results/<timestamp>/
npm run test          # Jalankan seluruh unit test (cleaner, parser, RAG, guardrails, LangGraph)
```

Opsi tambahan:
- `npm run eval -- --offline` untuk menjalankan benchmark retrieval korpus & guardrail tanpa database/LLM.
- `npm run eval:agreement -- <path/to/manual-judgments.csv>` untuk menghitung Cohen's Kappa LLM-as-judge vs penilaian manual.

## 📦 Isi Repository

### 1. Kode (Soal 1, 2, 3)

**Pipeline Data (Soal 1):**
- `src/data/fetch.ts` - Download PDF dari peraturan.go.id
- `src/data/pipeline.ts` - Text extraction, cleaning, parsing, chunking, deduplication
- `src/data/index.ts` - Generate embeddings & indexing ke PostgreSQL

**Chatbot (Soal 2):**
- `src/rag/baseline.ts` - Baseline RAG implementation
- `src/rag/agentic.ts` - Agentic RAG dengan LangGraph (4 nodes: query understanding, retrieval, synthesis, iteration)
- `src/rag/guardrails.ts` - Input/output validation & hallucination detection
- `src/server/index.ts` - Express web server + REST API
- `src/server/public/` - Web interface (HTML/CSS/JS)

**Evaluasi (Soal 3):**
- `eval/run_eval.ts` - Reproducible evaluation script (online & offline mode)
- `eval/metrics.ts` - Retrieval & generation metrics (Recall@K, Precision@K, MRR, LLM-as-judge)
- `eval/agreement.ts` - Inter-rater agreement (Cohen's Kappa) untuk validasi LLM-as-judge

### 2. Data

**Golden Test Set:**
- `eval/golden_set.jsonl` - 20 pertanyaan dengan ground truth answers & citations

**Dataset Hasil Cleaning:**
- `data/processed/chunks.jsonl` - Semua chunks yang telah diproses (ready untuk embedding)
- `data/processed/*.cleaned.txt` - Text yang telah dibersihkan per dokumen
- `data/processed/quality-report.json` - Laporan kualitas cleaning
- `data/processed/dedup-report.json` - Laporan deduplikasi
- `data/sources.json` - Metadata sumber dokumen resmi

**Raw Data:**
- `data/raw/*.pdf` - 6 dokumen PDF regulasi asli dari peraturan.go.id

### 3. Hasil Evaluasi

Setiap run evaluasi menghasilkan folder timestamped di `eval/results/<timestamp>/`:

**Contoh:** `eval/results/2026-12-11T06-10-35-offline-default/`
- `results.json` - Raw evaluation results (semua metrics per pertanyaan)
- `scores.csv` - **Tabel skor per pertanyaan** (easy untuk Excel/pandas analysis)
- `summary.md` - **Ringkasan agregat** dengan insights & recommendations
- `manual-judgments-template.csv` - Template untuk manual review
- `failure-analysis-template.md` - Template analisis kegagalan

### 4. Dokumentasi Teknis

- **[docs/dokumentasi-teknis.md](docs/dokumentasi-teknis.md)** - Dokumentasi lengkap dalam Markdown
- **[docs/dokumentasi-teknis.pdf](docs/dokumentasi-teknis.pdf)** - Versi PDF (generate dengan Pandoc atau markdown-pdf)
- `docs/chapters/` - Draft chapter untuk thesis/laporan
- `docs/diagrams/` - Diagram arsitektur (Mermaid + PNG)

## 🚀 Quick Start

### Setup (5 menit)

```bash
# 1. Clone repository
git clone <repository-url>
cd Inaai

# 2. Install dependencies
npm install

# 3. Setup environment
cp .env.example .env
# Edit .env: DATABASE_URL, LLM_API_KEY, dll.

# 4. Setup database
npm run db:setup
npm run db:verify
```

### Pipeline Data (20-40 menit)

```bash
# Download PDF dokumen resmi
npm run data:fetch

# Clean, parse, chunk, dedup
npm run data:clean

# Generate embeddings & index
npm run data:index
```

### Jalankan Chatbot

```bash
# Start web server
npm run dev

# Buka browser: http://localhost:3000
```

### Evaluasi

```bash
# Full evaluation (dengan LLM)
npm run eval

# Offline evaluation (hanya retrieval + guardrails, tanpa LLM - sangat cepat)
npm run eval -- --offline

# Lihat hasil di eval/results/<timestamp>/
```

## 📊 Cara Melihat Hasil Evaluasi

1. **Tabel Skor Per Pertanyaan:**
   ```bash
   # Buka dengan Excel atau spreadsheet
   open eval/results/<timestamp>/scores.csv
   ```

2. **Ringkasan Agregat:**
   ```bash
   # Baca summary Markdown
   cat eval/results/<timestamp>/summary.md
   ```

3. **Analisis Manual (opsional):**
   ```bash
   # Isi manual judgments
   # Edit: eval/results/<timestamp>/manual-judgments-template.csv
   
   # Hitung agreement
   npm run eval:agreement -- eval/results/<timestamp>/manual-judgments.csv
   ```

## 🧪 Testing

```bash
# Run all unit tests
npm run test

# Type checking
npm run typecheck

# Build production
npm run build
```

## 📁 Struktur Direktori

```
Inaai/
├── src/
│   ├── data/           # Pipeline data (fetch, clean, index)
│   ├── db/             # Database setup & migrations
│   ├── rag/            # RAG implementations (baseline, agentic, guardrails)
│   └── server/         # Web server & API
├── eval/
│   ├── golden_set.jsonl      # Test dataset
│   ├── run_eval.ts           # Evaluation script
│   ├── metrics.ts            # Metric calculations
│   └── results/              # Evaluation outputs
├── data/
│   ├── raw/                  # Original PDFs
│   ├── processed/            # Cleaned chunks
│   └── sources.json          # Document metadata
├── docs/
│   ├── dokumentasi-teknis.md # Dokumentasi lengkap
│   └── chapters/             # Thesis chapters
└── db/migrations/            # SQL schemas
```

## 🛠 Teknologi

Proyek ini dibangun dari nol tanpa template aplikasi eksternal, menggunakan pustaka open-source:

**Core:**
- `typescript` - Type-safe development
- `tsx` - Fast TypeScript execution
- `dotenv` - Environment configuration

**Database:**
- `pg` (node-postgres) - PostgreSQL client
- `pgvector` - Vector similarity search extension

**Data Processing:**
- `pdfjs-dist` - PDF extraction (Mozilla PDF.js)

**Embedding & LLM:**
- `@huggingface/transformers` - Local embedding (Xenova/multilingual-e5-small)
- `@langchain/core` - LLM abstraction layer
- `@langchain/langgraph` - Agentic workflow orchestration

**Web Server:**
- `express` - REST API & static file serving

## 📖 Dokumentasi Corpus

Sistem menggunakan 6 dokumen regulasi resmi dari **peraturan.go.id**:

1. **UU 12/2012** - Pendidikan Tinggi (Batang Tubuh + Penjelasan)
2. **PP 4/2014** - Penyelenggaraan Pendidikan Tinggi (Batang Tubuh + Penjelasan)  
3. **Permendikbudristek 53/2023** - Standar Nasional Pendidikan Tinggi
4. **Permendiktisaintek 39/2025** - Standar Penjaminan Mutu Pendidikan Tinggi

Total: ~350 halaman, ~8000 chunks setelah processing.

## 🔍 Metode Evaluasi

**Offline Metrics (tanpa LLM):**
- Retrieval: Recall@K, Precision@K, MRR, Hit Rate
- Guardrails: Jailbreak detection rate, format validation

**Online Metrics (dengan LLM):**
- Generation: Correctness, Completeness, Citation Quality, Groundedness (LLM-as-judge 0-5 scale)
- System: Latency (p50/p95/p99), Token usage, Error rate

**Inter-Rater Agreement:**
- Cohen's Kappa untuk validasi LLM-as-judge vs human judgments

## 🎯 Reproducibility

Pipeline sepenuhnya reproducible:
- ✅ Deterministic data processing (no random seed)
- ✅ Fixed test set (`eval/golden_set.jsonl`)
- ✅ Temperature=0 untuk evaluation
- ✅ Versioned prompts & code
- ✅ Logged intermediate outputs

**Cara reproduce:**
1. Checkout commit yang sama
2. Gunakan `.env` identik (model names penting!)
3. Re-run pipeline: `npm run data:clean && npm run data:index`
4. Run eval: `npm run eval`

## 📄 License

MIT

## 👥 Contact

Untuk pertanyaan teknis atau kontribusi, silakan buka issue di repository ini.
