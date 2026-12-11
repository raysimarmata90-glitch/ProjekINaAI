# Bab 3 — Data Preparation (CRISP-DM)

Dokumen ini merangkum tahapan persiapan data pada proyek **Chatbot Regulasi Pendidikan Tinggi Indonesia (RAG)** sesuai metodologi CRISP-DM (*Data Understanding* & *Data Preparation*). Seluruh angka dan contoh di bawah ini berasal langsung dari eksekusi pipeline `npm run data:fetch` dan `npm run data:clean`.

---

## 1. Sumber Data & Kepatuhan Lisensi ([sources.json](file:///C:/Semester%207/Inaai/data/sources.json))

Seluruh dokumen diunduh secara deterministik melalui [fetch.ts](file:///C:/Semester%207/Inaai/src/data/fetch.ts) dari portal resmi pemerintah **`https://peraturan.go.id`** setelah memverifikasi `robots.txt` (`User-agent: *`, `Disallow:` kosong / diizinkan) dan berlandaskan **Pasal 43 huruf a UU No. 28 Tahun 2014 tentang Hak Cipta** (peraturan perundang-undangan merupakan domain publik).

| ID Dokumen | Peraturan | Status Berlaku | Berkas PDF |
|---|---|---|---|
| `uu-12-2012` | UU Nomor 12 Tahun 2012 tentang Pendidikan Tinggi | `berlaku` | `uu12-2012bt.pdf` (44 hlm), `uu12-2012pjl.pdf` (27 hlm) |
| `pp-4-2014` | PP Nomor 4 Tahun 2014 tentang Penyelenggaraan Pendidikan Tinggi dan Pengelolaan Perguruan Tinggi | `berlaku` | `pp4-2014bt.pdf` (20 hlm), `pp4-2014pjl.pdf` (7 hlm) |
| `permendikbudristek-53-2023` | Permendikbudristek Nomor 53 Tahun 2023 tentang Penjaminan Mutu Pendidikan Tinggi | `dicabut` (oleh Permendiktisaintek 39/2025) | `permendikbudristek-no-53-tahun-2023.pdf` (45 hlm) |
| `permendiktisaintek-39-2025` | Permendiktisaintek Nomor 39 Tahun 2025 tentang Penjaminan Mutu Pendidikan Tinggi | `berlaku` | `permendiktisaintek-no-39-tahun-2025.pdf` (47 hlm) |

> **Temuan Domain Penting**: Berdasarkan verifikasi pada `peraturan.go.id` dan Pasal 117 Permendiktisaintek 39/2025, Permendikbudristek 53/2023 telah dicabut oleh Permendiktisaintek 39/2025. Memasukkan keduanya dengan flag `status_berlaku` eksplisit memungkinkan evaluasi fitur *version/validity awareness*.

---

## 2. Ekstraksi Teks PDF & Deteksi Scan ([extract.ts](file:///C:/Semester%207/Inaai/src/data/extract.ts))

- Menggunakan `pdfjs-dist@4.10.38` (`legacy/build/pdf.mjs`) dengan **rekonstruksi baris berbasis koordinat `(x, y)`** agar pemisahan baris, indentasi butir (`a.`, `b.`), dan kolom nomor halaman tidak kacau.
- **Pemeriksaan PDF Scan Otomatis**: Setiap file diperiksa rata-rata karakter non-spasi per halaman dan rasio halaman kosong (`< 50` karakter). **Hasil**: seluruh 6 berkas PDF memiliki rata-rata `> 650` karakter/halaman dan `0` halaman kosong (`suspected_scan: false`), sehingga tidak memerlukan OCR. Jika pada iterasi berikutnya ada lampiran PDF hasil scan, pipeline otomatis memberi peringatan untuk diproses dengan OCR (`ocrmypdf` / `tesseract.js`).

---

## 3. Data Cleaning ([clean.ts](file:///C:/Semester%207/Inaai/src/data/clean.ts) & [cleaning-report.json](file:///C:/Semester%207/Inaai/data/processed/cleaning-report.json))

### Statistik Sebelum vs Sesudah
- **Total Dokumen**: `4` dokumen (`6` berkas PDF)
- **Jumlah Karakter**: `318.062` -> `313.117` (berkurang `4.945` karakter noise)
- **Jumlah Baris**: `8.374` -> `7.895` (berkurang `479` baris noise & pecahan baris antarhalaman)

### Contoh Nyata Noise yang Dibuang (Tercatat di `cleaning-report.json`)
1. **Header Lembaran/Berita Negara Berulang** (`uu-12-2012` hal. 2, `permendikbudristek-53-2023` hal. 2):
   - *Sebelum*: `2012, No.158 2` dan `2023, No.638`
   - *Sesudah*: *(dihapus)*
2. **Nomor Halaman & Garis Pemisah** (`permendikbudristek-53-2023`, `permendiktisaintek-39-2025` hal. 24):
   - *Sebelum*: `- 23 -` / `-24-`
   - *Sesudah*: *(dihapus)*
3. **Footer URL Portal Lama** (`uu-12-2012`, `pp-4-2014` seluruh halaman):
   - *Sebelum*: `www.djpp.depkumham.go.id` / `www.djpp.kemenkumham.go.id`
   - *Sesudah*: *(dihapus)*
4. **Artefak Glif Font Rusak** (`permendiktisaintek-39-2025` hal. 47):
   - *Sebelum*: `BERITA NEGARA REPUBLIK INDONESIA TAHUN 2025 NOMOR Ж` dan `Ѽ`
   - *Sesudah*: `BERITA NEGARA REPUBLIK INDONESIA TAHUN 2025 NOMOR` *(karakter rusak dihapus)*
5. **Pasal Terpotong Antarhalaman** (`uu-12-2012` hal. 1->2, hal. 23->24, `permendiktisaintek-39-2025`):
   - *Sebelum*: `menghadapi globalisasi di segala bidang, diperlukan [PAGE BREAK] pendidikan tinggi yang mampu mengembangkan ilmu`
   - *Sesudah*: `menghadapi globalisasi di segala bidang, diperlukan pendidikan tinggi yang mampu mengembangkan ilmu`
6. **Hyphenation Pemenggalan Kata vs Kata Ulang**:
   - Pemenggalan kata PDF digabung tanpa tanda hubung (`penye-\nlenggaraan` -> `penyelenggaraan`), namun kata ulang/majemuk Bahasa Indonesia (`perundang-\nundangan`, `masing-\nmasing`, `sekurang-\nkurangnya`) **dipertahankan tanda hubungnya** melalui `shouldPreserveHyphen()`.

---

## 4. Parsing Struktural & Strategi Chunking ([parse.ts](file:///C:/Semester%207/Inaai/src/data/parse.ts), [chunk.ts](file:///C:/Semester%207/Inaai/src/data/chunk.ts))

- **State Machine Parser**: Memodelkan transisi `PREAMBLE -> BODY (BAB -> Bagian -> Paragraf -> Pasal -> Ayat -> Huruf/Angka) -> CLOSING -> EXPLANATION -> APPENDIX`.
  - Mendukung `Pasal 12A`, pasal dihapus (`status_pasal: 'dihapus'`), pemisahan `PENJELASAN` (`section_type: 'penjelasan'`), dan pencegahan *false positive* pemecahan ayat saat rujukan seperti `... ayat (4) dan ayat \n (5) ditetapkan oleh perguruan tinggi` terpotong di awal baris.
- **Alasan Strategi Chunking & Ukuran Chunk (`MAX_CHUNK_TOKENS = 420`)**:
  - **Unit dasar `1 chunk = 1 Pasal`** (dengan prefix konteks `[Nama Peraturan | BAB | Bagian | Pasal X]` di awal `text` untuk embedding, sementara `text_raw` disimpan utuh).
  - **Mengapa 420 token?** Model embedding lokal `Xenova/multilingual-e5-small` memiliki batas jendela konteks **512 token**. Menetapkan `420` token memberi margin aman agar tidak terjadi *silent truncation* di ekor pasal, sekaligus cukup besar untuk menjaga keutuhan subjek–predikat–syarat dalam satu pasal.
  - **Konsekuensi jika terlalu kecil** (mis. 100 token / pecah per butir `a., b.`): kehilangan klausa induk pada ayat (1) (mis. "Perguruan Tinggi wajib..." terlepas dari daftar syaratnya), meningkatkan *retrieval noise*.
  - **Konsekuensi jika terlalu besar** (mis. > 1000 token / per BAB): embedding terpotong diam-diam di token ke-512, skor kemiripan terencerkan oleh banyak topik berbeda, dan konteks LLM boros.
  - **Overlap (`60` token)**: Hanya diterapkan saat satu pasal/ayat melebihi `420` token dan harus dipecah; tidak ada overlap antar-pasal berbeda agar tidak mencampurkan dua dasar hukum yang bersebelahan.
  - **Penjelasan `"Cukup jelas."`**: Sebanyak `96` entri penjelasan `"Cukup jelas."` tidak diindeks sebagai chunk agar ruang vektor tidak dipenuhi noise tanpa nilai informasi.

---

## 5. Rujukan Antarpasal, Near-Duplicate, dan Validasi Kualitas

- **Rujukan Antarpasal (`rujukan_pasal`)**: Regex mengekstrak pola `"Pasal X"`, `"Pasal X ayat (Y)"`, hingga rentang `"Pasal X sampai dengan Pasal Y"` agar retriever dapat melakukan ekspansi pasal terkait pada tahap berikutnya.
- **Deteksi Near-Duplicate ([dedup.ts](file:///C:/Semester%207/Inaai/src/data/dedup.ts))**: Menggunakan 64-hash MinHash + verifikasi Jaccard (word 4-shingles, ambang `>= 0.85`). Terdeteksi **78 pasangan near-duplicate**, mayoritas antara `permendikbudristek-53-2023` (`dicabut`) dan `permendiktisaintek-39-2025` (`berlaku`) karena banyak pasal definisi dan standar umum yang dipertahankan pada peraturan pengganti. Keduanya tetap disimpan dengan label `status_berlaku` agar chatbot dapat menjawab pertanyaan tentang peraturan yang sudah dicabut sekaligus mengarahkan ke peraturan terbaru.
- **Validasi Kualitas Otomatis ([validate.ts](file:///C:/Semester%207/Inaai/src/data/validate.ts))**:
  - `uu-12-2012`: `100/100` pasal, `0` bolong, `100` penjelasan, `149` chunk (`passed=true`)
  - `pp-4-2014`: `37/37` pasal, `0` bolong, `37` penjelasan, `67` chunk (`passed=true`)
  - `permendikbudristek-53-2023`: `107/107` pasal, `0` bolong, `147` chunk (`passed=true`)
  - `permendiktisaintek-39-2025`: `118/118` pasal, `0` bolong, `152` chunk (`passed=true`)
  - **Total**: **`4` dokumen**, **`515` chunk**, `0` chunk kosong/pendek/oversized (`all_passed=true`).

---

## 6. Golden Set & Unit Test

- **Golden Set ([golden_set.jsonl](file:///C:/Semester%207/Inaai/eval/golden_set.jsonl))**: `30` pertanyaan terstratifikasi di 6 kategori (`6 faktual`, `5 nomor-pasal-eksplisit`, `4 multi-turn`, `5 multi-hop`, `5 out-of-scope`, `5 versi/berlaku`), seluruhnya bertanda `llm_assisted: true` dan `reviewed: false`. Daftar sampel verifikasi manual `10/30` (`33.3%`) tersedia di [review-checklist.md](file:///C:/Semester%207/Inaai/eval/review-checklist.md) dan tercatat di [ai-usage-log.md](file:///C:/Semester%207/Inaai/docs/ai-usage-log.md).
- **Unit Test**: Suite pengujian cleaner & parser dijalankan lewat `npm run test` (`tsx --test src/**/__tests__/*.test.ts`).
