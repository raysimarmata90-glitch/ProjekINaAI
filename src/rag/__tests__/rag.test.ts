import assert from 'node:assert/strict';
import test from 'node:test';
import { redactQueryPii } from '../llm.js';
import { buildUserPrompt, formatCitationLabel, loadSystemPrompt } from '../prompt.js';
import { rerankChunks, type RetrievedChunk } from '../reranker.js';
import {
  buildLexicalOrQuery,
  extractExplicitPasalRef,
  parsePasalRefTarget,
  reciprocalRankFusion,
} from '../retriever.js';

function makeMockChunk(overrides: Partial<RetrievedChunk>): RetrievedChunk {
  return {
    db_id: 1,
    chunk_id: 'mock-1',
    document_db_id: 1,
    nama_peraturan: 'Permendiktisaintek Nomor 39 Tahun 2025',
    nomor: '39',
    tahun: 2025,
    jenis: 'Permendiktisaintek',
    status_berlaku: 'berlaku',
    url_sumber: 'https://peraturan.go.id/files/mock.pdf',
    section_type: 'batang_tubuh',
    bab: 'BAB II',
    bagian: 'Bagian Kedua',
    pasal: '23',
    ayat: null,
    text: '[Permendiktisaintek 39/2025 | Pasal 23]\nPasal 23 Masa Studi mahasiswa program sarjana tidak melebihi 2 kali Masa Tempuh Kurikulum.',
    text_raw: 'Pasal 23\n(2) Masa Studi tidak melebihi 2 (dua) kali Masa Tempuh Kurikulum.',
    token_count: 35,
    rujukan_pasal: [],
    base_score: 0.5,
    match_source: 'dense',
    ...overrides,
  };
}

test('extractExplicitPasalRef parses Pasal, ayat, and regulation number/year', () => {
  const ref1 = extractExplicitPasalRef('Apa isi Pasal 18 ayat (2) Permendiktisaintek 39/2025?');
  assert.deepEqual(ref1, { pasal: '18', ayat: '2', nomor: '39', tahun: 2025 });

  const ref2 = extractExplicitPasalRef('Jelaskan Pasal 12A Nomor 12 Tahun 2012');
  assert.deepEqual(ref2, { pasal: '12A', nomor: '12', tahun: 2012 });

  assert.equal(extractExplicitPasalRef('Berapa masa studi maksimal sarjana?'), null);
});

test('buildLexicalOrQuery removes Indonesian question stopwords and joins content tokens with OR', () => {
  const q = buildLexicalOrQuery('Berapa masa studi maksimal program sarjana?');
  assert.equal(q, 'masa | studi | maksimal | program | sarjana');
});

test('reciprocalRankFusion combines dense and lexical ranks properly', () => {
  const c1 = makeMockChunk({ db_id: 10, chunk_id: 'c10' });
  const c2 = makeMockChunk({ db_id: 20, chunk_id: 'c20' });
  const c3 = makeMockChunk({ db_id: 30, chunk_id: 'c30' });

  const fused = reciprocalRankFusion([c1, c2], [c2, c3], 60);
  // c2 muncul di kedua list (rank 2 di dense, rank 1 di lexical), sehingga skor RRF tertinggi
  assert.equal(fused[0]!.db_id, 20);
  assert.equal(fused.length, 3);
});

test('rerankChunks boosts exact pasal and query bigram matches', () => {
  const cOther = makeMockChunk({
    db_id: 1,
    pasal: '5',
    text: 'Pasal 5 tentang standar nasional pendidikan.',
    base_score: 0.7,
  });
  const cTarget = makeMockChunk({
    db_id: 2,
    pasal: '23',
    text: 'Pasal 23 Masa Studi mahasiswa penuh waktu pada program sarjana.',
    base_score: 0.65,
  });

  const ranked = rerankChunks('masa studi program sarjana Pasal 23', [cOther, cTarget], 2, {
    pasal: '23',
  });
  assert.equal(ranked[0]!.db_id, 2);
});

test('parsePasalRefTarget parses rujukan_pasal strings', () => {
  assert.deepEqual(parsePasalRefTarget('Pasal 15 ayat (4)'), { pasal: '15', ayat: '4' });
  assert.deepEqual(parsePasalRefTarget('Pasal 12A'), { pasal: '12A' });
});

test('prompt builder loads separate system prompt and formats verbatim context + citations', () => {
  const sys = loadSystemPrompt();
  assert.ok(sys.includes('tidak ditemukan di dokumen'));
  assert.ok(sys.includes('HANYA DARI KONTEKS'));

  const chunk = makeMockChunk({});
  assert.equal(
    formatCitationLabel(chunk),
    '[Permendiktisaintek Nomor 39 Tahun 2025, Nomor 39 Tahun 2025, Pasal 23]'
  );

  const userPrompt = buildUserPrompt('Berapa masa studi maksimal?', [chunk]);
  assert.ok(userPrompt.includes('KONTEKS REGULASI'));
  assert.ok(userPrompt.includes(chunk.text_raw));
});

test('redactQueryPii masks NIK, email, and Indonesian phone numbers', () => {
  const redacted = redactQueryPii(
    'Saya NIK 3271010101010001 email budi@kampus.ac.id no hp 081234567890 mau tanya SKS'
  );
  assert.ok(!redacted.includes('3271010101010001'));
  assert.ok(!redacted.includes('budi@kampus.ac.id'));
  assert.ok(!redacted.includes('081234567890'));
  assert.ok(redacted.includes('[NIK_REDACTED]'));
  assert.ok(redacted.includes('[EMAIL_REDACTED]'));
  assert.ok(redacted.includes('[PHONE_REDACTED]'));
});
