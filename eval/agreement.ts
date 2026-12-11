import fs from 'node:fs/promises';
import path from 'node:path';
import { computeCohensKappa } from './metrics.js';

/**
 * Parser CSV sederhana (mendukung nilai ber-quote koma) untuk membaca manual-judgments.csv.
 */
function parseCsvLines(raw: string): Array<Record<string, string>> {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    return cols;
  };

  const headers = splitRow(lines[0]!);
  return lines.slice(1).map((line) => {
    const vals = splitRow(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h.trim()] = (vals[idx] ?? '').trim();
    });
    return obj;
  });
}

function toBinary(val: string): 0 | 1 | null {
  if (!val) return null;
  const num = Number.parseFloat(val);
  if (!Number.isFinite(num)) return null;
  return num >= 0.7 ? 1 : 0;
}

async function main(): Promise<void> {
  const csvPath = process.argv[2];
  if (!csvPath) {
    console.error('Pemakaian: npm run eval:agreement -- <path/to/manual-judgments.csv>');
    process.exit(1);
  }

  const raw = await fs.readFile(path.resolve(csvPath), 'utf-8');
  const rows = parseCsvLines(raw);

  const judgeFaith: Array<0 | 1> = [];
  const manualFaith: Array<0 | 1> = [];
  const judgeCorr: Array<0 | 1> = [];
  const manualCorr: Array<0 | 1> = [];

  for (const r of rows) {
    const jf = toBinary(r.judge_faithful ?? '');
    const mf = toBinary(r.manual_faithful ?? '');
    if (jf !== null && mf !== null) {
      judgeFaith.push(jf);
      manualFaith.push(mf);
    }

    const jc = toBinary(r.judge_correct ?? '');
    const mc = toBinary(r.manual_correct ?? '');
    if (jc !== null && mc !== null) {
      judgeCorr.push(jc);
      manualCorr.push(mc);
    }
  }

  if (manualFaith.length === 0 && manualCorr.length === 0) {
    console.error(
      'Belum ada kolom manual_faithful / manual_correct yang diisi pada CSV tersebut.'
    );
    process.exit(1);
  }

  const faithAgree = computeCohensKappa(judgeFaith, manualFaith);
  const corrAgree = computeCohensKappa(judgeCorr, manualCorr);

  console.log('=== Agreement LLM-as-Judge vs Penilaian Manual ===');
  console.log('Faithfulness:', faithAgree);
  console.log('Correctness :', corrAgree);
}

main().catch((err: unknown) => {
  console.error('[eval:agreement] Gagal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
