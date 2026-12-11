export type StatusBerlaku = 'berlaku' | 'diubah' | 'dicabut';
export type FileRole = 'batang_tubuh' | 'penjelasan' | 'gabungan';
export type SectionType = 'batang_tubuh' | 'penjelasan' | 'lampiran';

export interface SourceFileEntry {
  role: FileRole;
  url: string;
  local_path: string;
  sha256: string;
  bytes: number;
}

export interface SourceDocument {
  id: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  jenis: string;
  status_berlaku: StatusBerlaku;
  keterangan_status?: string;
  url_halaman: string;
  url_sumber: string;
  tanggal_diambil: string;
  lisensi: string;
  robots_txt_checked: string;
  hash_file: string;
  files: SourceFileEntry[];
}

export interface SourcesManifest {
  generated_at: string;
  sources: SourceDocument[];
}

export interface ExtractedPage {
  page_number: number;
  text: string;
  char_count: number;
  line_count: number;
}

export interface ExtractedPdfReport {
  local_path: string;
  role: FileRole;
  page_count: number;
  total_chars: number;
  avg_chars_per_page: number;
  low_text_pages: number[];
  suspected_scan: boolean;
  pages: ExtractedPage[];
}

export type NoiseCategory =
  | 'header'
  | 'footer'
  | 'page_number'
  | 'watermark'
  | 'hyphenation'
  | 'broken_spacing'
  | 'cross_page_split';

export interface NoiseExample {
  category: NoiseCategory;
  document_id: string;
  page_number?: number;
  before: string;
  after: string;
  reason: string;
}

export interface CleaningStats {
  document_id: string;
  role: FileRole;
  chars_before: number;
  chars_after: number;
  lines_before: number;
  lines_after: number;
  noise_counts: Record<NoiseCategory, number>;
}

export interface CleaningReport {
  generated_at: string;
  total_documents: number;
  total_chars_before: number;
  total_chars_after: number;
  total_lines_before: number;
  total_lines_after: number;
  per_file: CleaningStats[];
  noise_examples: NoiseExample[];
}

export interface ParsedPasal {
  section_type: SectionType;
  bab: string | null;
  bagian: string | null;
  paragraf: string | null;
  pasal: string;
  judul_pasal: string | null;
  status_pasal: 'berlaku' | 'dihapus';
  ayat_list: Array<{
    ayat: string | null;
    text_raw: string;
    text_clean: string;
  }>;
  text_raw: string;
  text_clean: string;
}

export interface ChunkRecord {
  chunk_id: string;
  document_id: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  jenis: string;
  section_type: SectionType;
  bab: string | null;
  bagian: string | null;
  pasal: string;
  ayat: string | null;
  judul_pasal: string | null;
  status_berlaku: StatusBerlaku;
  status_pasal: 'berlaku' | 'dihapus';
  url_sumber: string;
  tanggal_diambil: string;
  text: string;
  text_raw: string;
  token_count: number;
  hash: string;
  rujukan_pasal: string[];
  metadata: Record<string, unknown>;
}

export interface NearDuplicatePair {
  chunk_a: string;
  chunk_b: string;
  doc_a: string;
  doc_b: string;
  pasal_a: string;
  pasal_b: string;
  jaccard_similarity: number;
}

export interface DocumentQualityCheck {
  document_id: string;
  nama_peraturan: string;
  parsed_pasal_count: number;
  reference_pasal_count: number;
  max_pasal_number: number;
  missing_pasal_numbers: number[];
  repealed_pasal: string[];
  penjelasan_pasal_count: number;
  chunk_count: number;
  empty_chunks: number;
  short_chunks: string[];
  oversized_chunks: string[];
  passed: boolean;
}

export interface QualityReport {
  generated_at: string;
  total_documents: number;
  total_chunks: number;
  all_passed: boolean;
  documents: DocumentQualityCheck[];
}
