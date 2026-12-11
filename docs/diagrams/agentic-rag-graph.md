# Diagram Alur Agentic RAG (LangGraph.js)

```mermaid
flowchart TD
    S(["START (Query + Session History)"]) --> G["guardrail_in: Cek Prompt Injection & Out-of-Domain"]
    G -->|"Blocked"| E1(["END (Tolak / Tidak Ditemukan)"])
    G -->|"Allowed"| RW["rewrite_query: Resolusi Multi-Turn Follow-Up"]
    RW -->|"Ambigu (Jenjang Tidak Disebut)"| CL["clarify: Minta Klarifikasi Jenjang"]
    CL --> E2(["END (Pertanyaan Klarifikasi)"])
    RW -->|"Jelas"| RT["router: Pilih Jalur"]
    RT -->|"Pasal Eksplisit (exact_lookup_hybrid) / Umum (hybrid) / Multi-Hop (sub-queries)"| RET["retrieve: Hybrid RRF + Exact Pasal + 1-Hop Rujukan"]
    RET --> GR["grade_documents: Nilai Relevansi Chunk"]
    GR -->|"Relevan > 0"| GEN["generate: Jawab Berbasis Konteks & Sitasi"]
    GR -->|"Tidak Relevan & retry < 2"| RWR["rewrite_retry: Ekspansi Sinonim Hukum"]
    RWR --> RET
    GR -->|"Tidak Relevan & retry >= 2"| ABS["abstain: tidak ditemukan di dokumen"]
    GEN --> VER["verify_answer: Cek Klaim & Keberadaan Pasal Sitasi"]
    VER -->|"Valid"| E3(["END (Jawaban + Sitasi Terverifikasi)"])
    VER -->|"Gagal & regen <= 1"| GEN
    VER -->|"Gagal & regen > 1"| ABS
    ABS --> E4(["END (Abstain)"])
```
