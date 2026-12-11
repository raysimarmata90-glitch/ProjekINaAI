import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileRole, SourceDocument, SourceFileEntry, SourcesManifest, StatusBerlaku } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const RAW_DIR = path.join(ROOT_DIR, 'data', 'raw');
const SOURCES_PATH = path.join(ROOT_DIR, 'data', 'sources.json');

interface RegulationSpec {
  id: string;
  nama_peraturan: string;
  nomor: string;
  tahun: number;
  jenis: string;
  status_berlaku: StatusBerlaku;
  keterangan_status?: string;
  url_halaman: string;
  files: Array<{
    role: FileRole;
    filename: string;
    url: string;
  }>;
}

const LICENSE_TEXT =
  'Domain Publik — Pasal 43 huruf a UU No. 28 Tahun 2014 tentang Hak Cipta (peraturan perundang-undangan); diakses dari portal resmi pemerintah (peraturan.go.id, robots.txt mengizinkan).';

const REGULATIONS: RegulationSpec[] = [
  {
    id: 'uu-12-2012',
    nama_peraturan: 'Undang-Undang Nomor 12 Tahun 2012 tentang Pendidikan Tinggi',
    nomor: '12',
    tahun: 2012,
    jenis: 'UU',
    status_berlaku: 'berlaku',
    url_halaman: 'https://peraturan.go.id/id/uu-no-12-tahun-2012',
    files: [
      {
        role: 'batang_tubuh',
        filename: 'uu12-2012bt.pdf',
        url: 'https://peraturan.go.id/files/uu12-2012bt.pdf',
      },
      {
        role: 'penjelasan',
        filename: 'uu12-2012pjl.pdf',
        url: 'https://peraturan.go.id/files/uu12-2012pjl.pdf',
      },
    ],
  },
  {
    id: 'pp-4-2014',
    nama_peraturan:
      'Peraturan Pemerintah Nomor 4 Tahun 2014 tentang Penyelenggaraan Pendidikan Tinggi dan Pengelolaan Perguruan Tinggi',
    nomor: '4',
    tahun: 2014,
    jenis: 'PP',
    status_berlaku: 'berlaku',
    url_halaman: 'https://peraturan.go.id/id/pp-no-4-tahun-2014',
    files: [
      {
        role: 'batang_tubuh',
        filename: 'pp4-2014bt.pdf',
        url: 'https://peraturan.go.id/files/pp4-2014bt.pdf',
      },
      {
        role: 'penjelasan',
        filename: 'pp4-2014pjl.pdf',
        url: 'https://peraturan.go.id/files/pp4-2014pjl.pdf',
      },
    ],
  },
  {
    id: 'permendikbudristek-53-2023',
    nama_peraturan:
      'Peraturan Menteri Pendidikan, Kebudayaan, Riset, dan Teknologi Nomor 53 Tahun 2023 tentang Penjaminan Mutu Pendidikan Tinggi',
    nomor: '53',
    tahun: 2023,
    jenis: 'Permendikbudristek',
    status_berlaku: 'dicabut',
    keterangan_status:
      'Dicabut oleh Peraturan Menteri Pendidikan Tinggi, Sains, dan Teknologi Nomor 39 Tahun 2025',
    url_halaman: 'https://peraturan.go.id/id/permendikbudristek-no-53-tahun-2023',
    files: [
      {
        role: 'gabungan',
        filename: 'permendikbudristek-no-53-tahun-2023.pdf',
        url: 'https://peraturan.go.id/files/permendikbudristek-no-53-tahun-2023.pdf',
      },
    ],
  },
  {
    id: 'permendiktisaintek-39-2025',
    nama_peraturan:
      'Peraturan Menteri Pendidikan Tinggi, Sains, dan Teknologi Nomor 39 Tahun 2025 tentang Penjaminan Mutu Pendidikan Tinggi',
    nomor: '39',
    tahun: 2025,
    jenis: 'Permendiktisaintek',
    status_berlaku: 'berlaku',
    url_halaman: 'https://peraturan.go.id/id/permendiktisaintek-no-39-tahun-2025',
    files: [
      {
        role: 'gabungan',
        filename: 'permendiktisaintek-no-39-tahun-2025.pdf',
        url: 'https://peraturan.go.id/files/permendiktisaintek-no-39-tahun-2025.pdf',
      },
    ],
  },
];

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function isValidExistingPdf(filePath: string): Promise<Buffer | null> {
  try {
    const buf = await fs.readFile(filePath);
    if (buf.length > 1000 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
      return buf;
    }
    return null;
  } catch {
    return null;
  }
}

async function downloadPdf(url: string, destPath: string, force: boolean): Promise<Buffer> {
  if (!force) {
    const existing = await isValidExistingPdf(destPath);
    if (existing) {
      console.log(`[data:fetch] Skip (sudah ada & valid): ${path.basename(destPath)}`);
      return existing;
    }
  }

  console.log(`[data:fetch] Mengunduh: ${url}`);
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Inaai-Hackathon-RAG-Bot/1.0 (educational research; polite fetch)',
    },
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} saat mengunduh ${url}`);
  }

  const arrayBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrayBuf);
  if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error(`File dari ${url} bukan PDF valid (header: ${buf.subarray(0, 16).toString('utf-8')})`);
  }

  await fs.writeFile(destPath, buf);
  console.log(`[data:fetch] Tersimpan: ${path.basename(destPath)} (${(buf.length / 1024).toFixed(1)} KB)`);
  return buf;
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  await fs.mkdir(RAW_DIR, { recursive: true });

  const nowIso = new Date().toISOString();
  const sources: SourceDocument[] = [];

  for (const reg of REGULATIONS) {
    const fileEntries: SourceFileEntry[] = [];
    const fileHashes: string[] = [];

    for (const fileSpec of reg.files) {
      const destPath = path.join(RAW_DIR, fileSpec.filename);
      const buf = await downloadPdf(fileSpec.url, destPath, force);
      const hash = sha256(buf);
      fileHashes.push(hash);

      fileEntries.push({
        role: fileSpec.role,
        url: fileSpec.url,
        local_path: path.relative(ROOT_DIR, destPath).replace(/\\/g, '/'),
        sha256: hash,
        bytes: buf.length,
      });
    }

    const combinedHash = crypto.createHash('sha256').update(fileHashes.join(':')).digest('hex');

    sources.push({
      id: reg.id,
      nama_peraturan: reg.nama_peraturan,
      nomor: reg.nomor,
      tahun: reg.tahun,
      jenis: reg.jenis,
      status_berlaku: reg.status_berlaku,
      ...(reg.keterangan_status ? { keterangan_status: reg.keterangan_status } : {}),
      url_halaman: reg.url_halaman,
      url_sumber: fileEntries[0]!.url,
      tanggal_diambil: nowIso,
      lisensi: LICENSE_TEXT,
      robots_txt_checked: 'https://peraturan.go.id/robots.txt (Allow: *)',
      hash_file: combinedHash,
      files: fileEntries,
    });
  }

  const manifest: SourcesManifest = {
    generated_at: nowIso,
    sources,
  };

  await fs.writeFile(SOURCES_PATH, JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`[data:fetch] Selesai. Manifest ditulis ke ${path.relative(ROOT_DIR, SOURCES_PATH)}`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[data:fetch] Gagal: ${message}`);
  process.exit(1);
});
