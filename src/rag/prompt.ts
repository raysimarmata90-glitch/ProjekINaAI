import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SYSTEM_PROMPT_PATH = fs.existsSync(path.join(__dirname, 'system-prompt.md'))
  ? path.join(__dirname, 'system-prompt.md')
  : path.resolve(process.cwd(), 'src/rag/system-prompt.md');

export interface PromptContextChunk {
  chunk_id: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  pasal: string;
  ayat: string | null;
  status_berlaku: string;
  section_type: string;
  text_raw: string;
  match_source?: string;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

let cachedSystemPrompt: string | null = null;

/**
 * Memuat system prompt dari file terpisah (src/rag/system-prompt.md)
 * agar mudah di-review dan diaudit secara independen dari kode orkestrasi.
 */
export function loadSystemPrompt(): string {
  if (cachedSystemPrompt !== null) return cachedSystemPrompt;
  cachedSystemPrompt = fs.readFileSync(SYSTEM_PROMPT_PATH, 'utf-8').trim();
  return cachedSystemPrompt;
}

/**
 * Merakit format sitasi standar: [Nama Peraturan, Pasal Z (ayat W) (Bagian Dokumen)].
 * Perbaikan: Menghilangkan duplikasi "Nomor X Tahun Y" yang sudah ada di nama_peraturan,
 * dan menambahkan penanda bagian dokumen (batang_tubuh / penjelasan).
 */
export function formatCitationLabel(chunk: Pick<PromptContextChunk, 'nama_peraturan' | 'nomor' | 'tahun' | 'pasal' | 'ayat' | 'section_type'>): string {
  const ayatPart = chunk.ayat ? ` ayat (${chunk.ayat})` : '';
  const bagianPart = chunk.section_type === 'penjelasan' ? ' (Penjelasan)' : '';
  return `[${chunk.nama_peraturan}, Pasal ${chunk.pasal}${ayatPart}${bagianPart}]`;
}

/**
 * Membangun user prompt terstruktur dengan daftar konteks pasal persis dari database
 * serta riwayat percakapan opsional untuk skenario multi-turn.
 * 
 * PERBAIKAN: Format riwayat diperjelas agar LLM lebih mudah memahami konteks percakapan.
 */
export function buildUserPrompt(
  query: string,
  contexts: PromptContextChunk[],
  history: ConversationMessage[] = []
): string {
  const contextBlocks =
    contexts.length === 0
      ? '(Tidak ada potongan pasal yang relevan ditemukan di database.)'
      : contexts
        .map((c, idx) => {
          const label = formatCitationLabel(c);
          const metaLine = `Sumber [${idx + 1}] ${label} | Bagian: ${c.section_type} | Status: ${c.status_berlaku}`;
          return `${metaLine}\n${c.text_raw}`;
        })
        .join('\n\n---\n\n');

  // Format riwayat dengan penanda yang lebih jelas untuk konteks multi-turn
  const historyBlock =
    history.length > 0
      ? `═══════════════════════════════════════════════════════════
RIWAYAT PERCAKAPAN SEBELUMNYA (untuk konteks pertanyaan lanjutan):
${history
        .slice(-6) // Ambil 6 pesan terakhir (3 turn) untuk konteks yang cukup
        .map((m, idx) => {
          const role = m.role === 'user' ? 'PENGGUNA' : 'ASISTEN';
          const prefix = m.role === 'user' ? '❓' : '💬';
          return `${prefix} ${role}: ${m.content}`;
        })
        .join('\n\n')}
═══════════════════════════════════════════════════════════

`
      : '';

  return `${historyBlock}KONTEKS REGULASI (TEKS SUMBER PERSIS DARI DATABASE):
${contextBlocks}

═══════════════════════════════════════════════════════════
PERTANYAAN PENGGUNA SAAT INI:
${query}
═══════════════════════════════════════════════════════════

INSTRUKSI JAWABAN:
- Jika ada RIWAYAT PERCAKAPAN di atas, pahami konteks percakapan untuk menjawab pertanyaan lanjutan dengan tepat.
- Jawab hanya berdasarkan KONTEKS REGULASI di atas.
- Cantumkan sitasi [Nama Peraturan, Nomor X Tahun Y, Pasal Z] pada setiap poin penting.
- Jika tidak ada informasi yang menjawab pertanyaan di dalam KONTEKS REGULASI, balas persis: "tidak ditemukan di dokumen".`;
}
