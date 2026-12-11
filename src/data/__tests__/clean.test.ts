import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanExtractedPages, fixHyphenation, shouldPreserveHyphen } from '../clean.js';
import type { ExtractedPage } from '../types.js';

test('cleanExtractedPages removes header, footer, page number, watermark, and broken spacing', () => {
  const pages: ExtractedPage[] = [
    {
      page_number: 1,
      text: [
        'BAB I',
        'KETENTUAN UMUM',
        'P a s a l  1',
        'Dalam Peraturan ini yang dimaksud dengan   Pendidikan Tinggi adalah jenjang.',
        'www.djpp.depkumham.go.id',
      ].join('\n'),
      char_count: 150,
      line_count: 5,
    },
    {
      page_number: 2,
      text: [
        '2012, No.158 2',
        '- 2 -',
        'SALINAN',
        '(1) Pendidikan Tinggi diselenggarakan dengan prinsip',
        'keterbukaan dan akuntabilitas.',
        'BERITA NEGARA Ж',
        'www.djpp.depkumham.go.id',
      ].join('\n'),
      char_count: 160,
      line_count: 7,
    },
  ];

  const res = cleanExtractedPages('test-doc', 'batang_tubuh', pages);

  assert.equal(res.stats.noise_counts.header, 1);
  assert.equal(res.stats.noise_counts.page_number, 1);
  assert.equal(res.stats.noise_counts.footer, 2);
  assert.equal(res.stats.noise_counts.watermark, 2);
  assert.equal(res.stats.noise_counts.broken_spacing, 2);
  assert.ok(res.cleanedText.includes('Pasal 1'));
  assert.ok(!res.cleanedText.includes('www.djpp.depkumham.go.id'));
  assert.ok(!res.cleanedText.includes('2012, No.158'));
  assert.ok(!res.cleanedText.includes('SALINAN'));
  assert.ok(!res.cleanedText.includes('Ж'));
  assert.ok(res.stats.chars_after < res.stats.chars_before);
  assert.ok(res.examples.length >= 3);
});

test('cleanExtractedPages merges cross-page split sentences without merging new Pasal', () => {
  const pages: ExtractedPage[] = [
    {
      page_number: 1,
      text: [
        'Pasal 48',
        '(1) Perguruan Tinggi berperan aktif menggalang kerja sama antar',
        'www.djpp.depkumham.go.id',
      ].join('\n'),
      char_count: 100,
      line_count: 3,
    },
    {
      page_number: 2,
      text: [
        '2012, No.158 2',
        'Perguruan Tinggi di dalam dan luar negeri.',
        'Pasal 49',
        'Ketentuan lebih lanjut diatur dalam Peraturan Menteri.',
      ].join('\n'),
      char_count: 110,
      line_count: 4,
    },
  ];

  const res = cleanExtractedPages('test-cross', 'batang_tubuh', pages);
  assert.equal(res.stats.noise_counts.cross_page_split, 1);
  assert.ok(
    res.cleanedText.includes(
      '(1) Perguruan Tinggi berperan aktif menggalang kerja sama antar Perguruan Tinggi di dalam dan luar negeri.'
    )
  );
  assert.ok(res.cleanedText.includes('\nPasal 49\n'));
});

test('fixHyphenation de-hyphenates broken words but preserves Indonesian compound hyphens', () => {
  assert.equal(shouldPreserveHyphen('perundang', 'undangan'), true);
  assert.equal(shouldPreserveHyphen('masing', 'masing'), true);
  assert.equal(shouldPreserveHyphen('penye', 'lenggaraan'), false);

  const { lines, count } = fixHyphenation([
    'Pelaksanaan penye-',
    'lenggaraan pendidikan tinggi sesuai peraturan perundang-',
    'undangan dan tugas masing-',
    'masing.',
  ]);

  assert.equal(count, 1);
  assert.equal(lines[0], 'Pelaksanaan penyelenggaraan pendidikan tinggi sesuai peraturan perundang-');
  // Gabungan multiline pada input simulasi: baris 2-3 menjadi perundang-undangan
  const secondPass = fixHyphenation([
    'sesuai peraturan perundang-',
    'undangan yang berlaku.',
  ]);
  assert.equal(secondPass.count, 0);
  assert.equal(secondPass.lines[0], 'sesuai peraturan perundang-undangan yang berlaku.');
});
