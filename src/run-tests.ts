import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function collectTests(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTests(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

const files = collectTests(__dirname);
if (files.length === 0) {
  console.error('Tidak ada file *.test.ts ditemukan.');
  process.exit(1);
}

const tsxCli = path.resolve(__dirname, '../node_modules/tsx/dist/cli.mjs');
const res = spawnSync(process.execPath, [tsxCli, '--test', ...files], {
  stdio: 'inherit',
  shell: false,
});

process.exit(res.status ?? 1);
