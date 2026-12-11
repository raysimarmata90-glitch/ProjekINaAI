# Bab 4 — Modeling: Indexing, Retrieval, Prompting, dan Generasi

Dokumen ini mencatat seluruh keputusan desain tahap **Soal 2A (Indexing dan RAG Dasar)** agar dapat dipertanggungjawabkan secara teknis saat Live Defense.

---

## 1. Embedding & Indexing (`npm run data:index` — [embeddings.ts](file:///C:/Semester%207/Inaai/src/rag/embeddings.ts), [index.ts](file:///C:/Semester%207/Inaai/src/data/index.ts))

- **Model Default**: `Xenova/multilingual-e5-small` (384 dimensi) dijalankan lokal via `@huggingface/transformers` (`dtype: 'q8'`, `pooling: 'mean'`, `normalize: true`), serta mendukung mode API (`EMBEDDING_PROVIDER=api`).
- **Prefix Asimetris E5**:
  - Chunk saat indexing diberi prefix `"passage: "` (`embedPassages`).
  - Pertanyaan pengguna saat retrieval diberi prefix `"query: "` (`embedQuery`).
  - *Alasan*: Keluarga model `multilingual-e5` dilatih menggunakan *contrastive asymmetric prefixes*; menghilangkan prefix menurunkan akurasi cosine retrieval secara signifikan.
- **Batching, Idempotency, & Resume**:
  - Proses indexing berjalan per batch (`BATCH_SIZE = 16`) dalam transaksi PostgreSQL.
  - Setiap chunk menyimpan `chunk_id` dan `hash` SHA-256 pada `metadata`. Saat dijalankan ulang (atau setelah terhenti di tengah jalan), chunk dengan `chunk_id` + `hash` sama yang sudah memiliki `embedding IS NOT NULL` otomatis dilewati (*skip*), dan hanya chunk baru/berubah yang di-embed ulang.
- **Konfigurasi `tsvector`**:
  - Kolom `tsv` menggunakan pembobotan dual-config:
    - **Bobot A (`'simple'`)**: untuk identitas peraturan & nomor pasal (`Permendiktisaintek Nomor 39 Tahun 2025 Pasal 18`), sehingga nomor alfanumerik (`12A`) dan akronim (`BAN-PT`, `SKS`, `SPMI`) tidak dirusak oleh stemmer.
    - **Bobot B (`'indonesian'`, default `TSV_CONFIG=indonesian`)**: untuk teks isi pasal agar variasi imbuhan Bahasa Indonesia (`akreditasi`/`terakreditasi`/`mengakreditasi`) tetap cocok saat pencarian leksikal.

---

## 2. Arsitektur Retriever ([retriever.ts](file:///C:/Semester%207/Inaai/src/rag/retriever.ts), [reranker.ts](file:///C:/Semester%207/Inaai/src/rag/reranker.ts))

Mendukung 3 strategi yang dapat dibandingkan langsung melalui parameter `strategy`:
1. **`dense`**: Pencarian kemiripan vektor `1 - (embedding <=> query_vec)` menggunakan index HNSW `pgvector`. Menangkap sinonim/parafrase (mis. `"maksimal"` <-> `"tidak melebihi"`).
2. **`lexical`**: `ts_rank_cd(tsv, to_tsquery('indonesian', ...), 32)`. Pertanyaan natural dibersihkan dari kata tanya/stopword (*"berapa"*, *"apa"*) lalu digabung operator `OR` (`|`) agar query panjang tidak gagal total hanya karena satu kata tanya tidak muncul di teks hukum.
3. **`hybrid` (Default)**: Menggabungkan hasil `dense` dan `lexical` dengan **Reciprocal Rank Fusion (RRF)**:
   $$\text{RRF}(d) = \frac{1}{60 + r_{\text{dense}}(d)} + \frac{1}{60 + r_{\text{lexical}}(d)}$$
   *Alasan RRF ($k=60$)*: Skor cosine similarity dan skor `ts_rank_cd` tidak berada pada skala yang sama; RRF berbasis peringkat bebas dari masalah kalibrasi skala (*scale-invariant*) dan terbukti kuat di berbagai benchmark IR.

### Fitur Khusus Regulasi Indonesia
- **Filter Default `status_berlaku = 'berlaku'`**: Mencegah pasal dari peraturan yang sudah dicabut (mis. Permendikbudristek 53/2023) muncul sebagai rujukan utama kecuali flag `includeRepealed=true` diaktifkan secara sadar.
- **Exact-Match `Pasal N` Lookup**: Jika pertanyaan menyebut `"Pasal 18 ayat (2)"` atau `"Pasal 12A"` secara eksplisit, retriever melakukan *metadata lookup* langsung ke kolom `c.pasal` (serta nomor/tahun bila disebutkan) dan menggabungkannya dengan hasil retrieval.
- **Ekspansi `rujukan_pasal` 1 Hop**: Mengambil hingga 2 pasal rujukan dari kolom `rujukan_pasal` chunk teratas dalam dokumen yang sama (mis. Pasal 16 merujuk Pasal 15 ayat (4)), agar aturan prasyarat tidak terputus.
- **Reranker Opsional (`useReranker = true`)**: Menggabungkan skor base RRF (0.50), cakupan unigram token konten (0.20), cakupan bigram frasa hukum (0.10), bonus kecocokan metadata `Pasal`/`Ayat` (0.15), dan prioritas `batang_tubuh` dibanding `penjelasan` (0.05).

---

## 3. Prompt Builder & System Prompt ([system-prompt.md](file:///C:/Semester%207/Inaai/src/rag/system-prompt.md), [prompt.ts](file:///C:/Semester%207/Inaai/src/rag/prompt.ts))

- System prompt disimpan pada berkas terpisah (`src/rag/system-prompt.md`) agar dapat diaudit langsung tanpa membaca logika TypeScript.
- Mewajibkan:
  1. Menjawab **hanya** dari `KONTEKS REGULASI`.
  2. Format sitasi wajib `[Nama Peraturan, Nomor X Tahun Y, Pasal Z (ayat W)]`.
  3. Mengembalikan `"tidak ditemukan di dokumen"` jika bukti konteks tidak mencukupi.
  4. Bahasa Indonesia formal namun mudah dipahami, disertai batasan bahwa sistem adalah alat bantu informasi dan bukan pengganti rujukan hukum resmi.

---

## 4. Parameter Generasi ([llm.ts](file:///C:/Semester%207/Inaai/src/rag/llm.ts))

| Parameter | Nilai Default | Alasan Teknis |
|---|---|---|
| `temperature` | `0.1` (batas keras `0..0.2`) | Menekan kreativitas/sampling stokastik agar angka krusial (`144 SKS`, `2x Masa Tempuh Kurikulum`, `45 jam`) serta penolakan `"tidak ditemukan di dokumen"` tetap deterministik dan patuh konteks. |
| `maxTokens` | `700` | Cukup untuk jawaban terstruktur + sitasi pasal + batasan hukum tanpa memberi ruang bagi model bertele-tele atau mengarang klausul tambahan. |
| `topK` | `6` (+ maks `2` chunk 1-hop) | Menjaga keseimbangan *recall* untuk pertanyaan multi-ayat/multi-hop sambil mempertahankan total panjang prompt (~2.000–2.500 token) agar terhindar dari degradasi *lost-in-the-middle*. |

---

## 5. Antarmuka Lokal & Uji Demo

- Server Express ([server/index.ts](file:///C:/Semester%207/Inaai/src/server/index.ts)) + UI statis ([ui/index.html](file:///C:/Semester%207/Inaai/src/ui/index.html), [ui/app.js](file:///C:/Semester%207/Inaai/src/ui/app.js)) dijalankan melalui `npm run dev`.
- Panel Sitasi menampilkan **`text_raw` persis dari PostgreSQL**, terpisah dari jawaban LLM, serta menampilkan tab chunk dan skor retrieval (`dense`, `lexical`, `rrf`, `rerank`, `match_source`).
- **Status Uji Demo Langsung**:
  - Kompilasi TypeScript (`npm run typecheck`) dan seluruh unit test (`npm run test`) lulus.
  - Eksekusi `npm run data:index` dan uji demo langsung (`npm run demo` / `npm run dev` dengan pertanyaan `"Berapa masa studi maksimal program sarjana?"`) **tertahan oleh 3 prasyarat lingkungan lokal** yang perlu dilengkapi pemilik proyek:
    1. Ekstensi `pgvector` belum terpasang di PostgreSQL 18 lokal (`extension "vector" is not available`), sehingga `db:setup` belum membentuk tabel `documents` / `chunks`.
    2. Node.js aktif adalah 32-bit (`win32/ia32` di `C:\Program Files (x86)\nodejs\node.exe`), sedangkan `@huggingface/transformers` (`onnxruntime-node`) membutuhkan Node.js 64-bit (`x64`) untuk embedding lokal (atau set `EMBEDDING_PROVIDER=api` di `.env`).
    3. `LLM_API_KEY` pada `.env` masih kosong (dan Ollama tidak berjalan di `localhost:11434`).

---

## 6. Orkestrasi Agentic dengan LangGraph.js (`PIPELINE_MODE=baseline|agentic`)

Implementasi graf agentic berada di [graph.ts](file:///C:/Semester%207/Inaai/src/rag/graph.ts), modul guardrail di [guardrails/index.ts](file:///C:/Semester%207/Inaai/src/guardrails/index.ts), memori sesi Postgres di [002_sessions.sql](file:///C:/Semester%207/Inaai/db/migrations/002_sessions.sql) + [sessions.ts](file:///C:/Semester%207/Inaai/src/db/sessions.ts), serta diagram Mermaid di [agentic-rag-graph.md](file:///C:/Semester%207/Inaai/docs/diagrams/agentic-rag-graph.md).

- **Prinsip Efisiensi**: Node `guardrail_in`, `clarify`, `router`, `grade_documents`, dan `verify_answer` menggunakan logika deterministik berlatensi rendah sehingga tidak menambah panggilan LLM yang mahal kecuali benar-benar diperlukan (mis. regenerasi saat `verify_answer` gagal).
- **Alur Node**:
  1. `guardrail_in`: Menolak *prompt injection* (`"abaikan instruksi..."`, `"tampilkan system prompt"`) dan permintaan di luar domain (`"buatkan puisi"`, pajak, tilang, SMA).
  2. `rewrite_query`: Mengubah pertanyaan lanjutan multi-turn (`"Kalau S2?"` setelah `"Berapa SKS minimal S1?"`) menjadi query mandiri.
  3. `clarify`: Meminta klarifikasi jenjang apabila pertanyaan bergantung pada jenjang (D1/D2/D3/S1/S2/S3) namun tidak menyebutkannya.
  4. `router`: Mengarahkan ke `exact_lookup_hybrid` (pasal eksplisit), `multi_hop` (dekomposisi sub-query untuk komparasi/multi-aspek), atau `hybrid`, sekaligus mengaktifkan `includeRepealed` jika pertanyaan membahas peraturan yang dicabut (`53/2023`).
  5. `retrieve -> grade_documents`: Menilai relevansi hasil; jika gagal, memicu `rewrite_retry` dengan ekspansi sinonim hukum maksimal 2 kali sebelum `abstain` (`"tidak ditemukan di dokumen"`).
  6. `generate -> verify_answer`: Memeriksa bahwa seluruh `Pasal` yang dikutip dan angka kuantitatif benar-benar ada pada chunk sumber; bila gagal, regenerasi maksimal 1 kali atau `abstain`.
- **Perbandingan Terukur**: Flag `PIPELINE_MODE=baseline|agentic` (via `.env`, parameter API `pipelineMode`, atau UI) memungkinkan evaluasi A/B langsung antara RAG standar dan agentic pada tahap evaluasi.
