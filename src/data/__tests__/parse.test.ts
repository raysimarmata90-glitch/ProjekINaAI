import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_CHUNK_TOKENS,
  chunkParsedPasals,
  extractCrossReferences,
} from '../chunk.js';
import { detectNearDuplicates } from '../dedup.js';
import { parseRegulationText } from '../parse.js';
import type { SourceDocument } from '../types.js';
import { validateDocumentQuality } from '../validate.js';

const MOCK_DOC: SourceDocument = {
  id: 'mock-reg-2025',
  nama_peraturan: 'Peraturan Uji Nomor 1 Tahun 2025 tentang Pendidikan Tinggi',
  nomor: '1',
  tahun: 2025,
  jenis: 'Permen',
  status_berlaku: 'berlaku',
  url_halaman: 'https://peraturan.go.id/id/mock',
  url_sumber: 'https://peraturan.go.id/files/mock.pdf',
  tanggal_diambil: '2026-12-11T00:00:00.000Z',
  lisensi: 'Domain Publik',
  robots_txt_checked: 'Allow: *',
  hash_file: 'abc123',
  files: [],
};

test('parseRegulationText handles BAB, Bagian, Paragraf, Pasal 12A, repealed pasal, and Penjelasan separation', () => {
  const text = [
    'Menimbang: bahwa perlu pengaturan.',
    'MEMUTUSKAN:',
    'BAB I',
    'KETENTUAN UMUM',
    'Bagian Kesatu',
    'Hak Mahasiswa',
    'Paragraf 1',
    'Kebebasan Akademik',
    'Pasal 1',
    '(1) Mahasiswa berhak atas layanan akademik:',
    'a. bimbingan tugas akhir; dan',
    'b. akses perpustakaan.',
    '(2) Ketentuan ayat (1) berlaku nasional.',
    'Pasal 2',
    'Dihapus.',
    'Pasal 12A',
    '(1) Program studi wajib memenuhi standar sebagaimana dimaksud dalam Pasal 1 ayat (1) dan ayat (2).',
    'Agar setiap orang mengetahuinya, memerintahkan pengundangan peraturan ini.',
    'PENJELASAN',
    'I. UMUM',
    'Penjelasan umum peraturan ini.',
    'II. PASAL DEMI PASAL',
    'Pasal 1',
    'Cukup jelas.',
    'Pasal 12A',
    'Yang dimaksud dengan standar adalah standar nasional pendidikan tinggi.',
  ].join('\n');

  const parsed = parseRegulationText(text, 'gabungan');
  const body = parsed.filter((p) => p.section_type === 'batang_tubuh');
  const penjelasan = parsed.filter((p) => p.section_type === 'penjelasan');

  assert.equal(body.length, 3);
  assert.equal(body[0]!.bab, 'BAB I - KETENTUAN UMUM');
  assert.equal(body[0]!.bagian, 'Bagian Kesatu - Hak Mahasiswa');
  assert.equal(body[0]!.paragraf, 'Paragraf 1 - Kebebasan Akademik');
  assert.equal(body[0]!.ayat_list.length, 2);
  assert.equal(body[1]!.pasal, '2');
  assert.equal(body[1]!.status_pasal, 'dihapus');
  assert.equal(body[2]!.pasal, '12A');
  assert.equal(body[2]!.status_pasal, 'berlaku');

  assert.equal(penjelasan.length, 2);
  assert.equal(penjelasan[0]!.pasal, '1');
  assert.equal(penjelasan[1]!.pasal, '12A');
});

test('parseRegulationText does not falsely split wrapped reference "(5)" into a new Ayat', () => {
  const text = [
    'BAB I',
    'STANDAR',
    'Pasal 18',
    '(4) Mahasiswa dapat belajar di luar program studi.',
    '(5) Mahasiswa sarjana terapan wajib magang.',
    '(6) Durasi magang sebagaimana dimaksud pada ayat (4) dan ayat',
    '(5) ditetapkan oleh perguruan tinggi.',
    '(7) Perguruan tinggi memfasilitasi kegiatan tersebut.',
  ].join('\n');

  const parsed = parseRegulationText(text, 'batang_tubuh');
  assert.equal(parsed.length, 1);
  assert.deepEqual(
    parsed[0]!.ayat_list.map((a) => a.ayat),
    ['4', '5', '6', '7']
  );
  assert.ok(parsed[0]!.ayat_list[2]!.text_clean.includes('ayat (5) ditetapkan oleh perguruan tinggi.'));
});

test('extractCrossReferences extracts single, multi-ayat, and range references', () => {
  const text =
    'Ketentuan sebagaimana dimaksud dalam Pasal 15 ayat (1) dan ayat (3), Pasal 12A, serta Pasal 5 sampai dengan Pasal 7 berlaku mutatis mutandis.';
  const refs = extractCrossReferences(text, '20');

  assert.ok(refs.includes('Pasal 15 ayat (1)'));
  assert.ok(refs.includes('Pasal 15 ayat (3)'));
  assert.ok(refs.includes('Pasal 12A'));
  assert.ok(refs.includes('Pasal 5'));
  assert.ok(refs.includes('Pasal 6'));
  assert.ok(refs.includes('Pasal 7'));
});

test('chunkParsedPasals enforces token limit, skips "Cukup jelas.", and splits long pasal by ayat', () => {
  const longAyat1 = `(1) ${'Standar pendidikan tinggi wajib dipenuhi oleh seluruh program studi '.repeat(45).trim()}.`;
  const longAyat2 = `(2) ${'Evaluasi mutu dilakukan secara berkala melalui audit mutu internal '.repeat(12).trim()}.`;

  const text = [
    'BAB I',
    'MUTU',
    'Pasal 1',
    '(1) Pasal pendek.',
    'Pasal 2',
    longAyat1,
    longAyat2,
    'Agar setiap orang mengetahuinya.',
    'PENJELASAN',
    'II. PASAL DEMI PASAL',
    'Pasal 1',
    'Cukup jelas.',
    'Pasal 2',
    'Penjelasan substantif untuk pasal dua mengenai standar mutu perguruan tinggi.',
  ].join('\n');

  const parsed = parseRegulationText(text, 'gabungan');
  const { chunks, skippedCukupJelas } = chunkParsedPasals(MOCK_DOC, parsed);

  assert.equal(skippedCukupJelas, 1);
  assert.ok(chunks.some((c) => c.pasal === '1' && c.ayat === null));
  assert.ok(chunks.some((c) => c.pasal === '2' && c.ayat === '1'));
  assert.ok(chunks.some((c) => c.pasal === '2' && c.ayat === '2'));
  assert.ok(chunks.every((c) => c.token_count <= MAX_CHUNK_TOKENS + 25));
  assert.ok(chunks.every((c) => c.text.startsWith('[')));

  const qCheck = validateDocumentQuality(MOCK_DOC, text, parsed, chunks);
  assert.equal(qCheck.parsed_pasal_count, 2);
  assert.equal(qCheck.missing_pasal_numbers.length, 0);
});

test('detectNearDuplicates detects identical/near-identical regulatory chunks across documents', () => {
  const text = [
    'BAB I',
    'KETENTUAN',
    'Pasal 1',
    '(1) Sistem penjaminan mutu pendidikan tinggi terdiri atas sistem penjaminan mutu internal dan sistem penjaminan mutu eksternal yang dilaksanakan secara sistemik dan berkelanjutan oleh perguruan tinggi.',
  ].join('\n');

  const docA = { ...MOCK_DOC, id: 'reg-2023' };
  const docB = { ...MOCK_DOC, id: 'reg-2025' };
  const parsedA = parseRegulationText(text, 'batang_tubuh');
  const parsedB = parseRegulationText(text, 'batang_tubuh');

  const chunks = [
    ...chunkParsedPasals(docA, parsedA).chunks,
    ...chunkParsedPasals(docB, parsedB).chunks,
  ];

  const pairs = detectNearDuplicates(chunks, 0.85);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]!.jaccard_similarity, 1);
});
