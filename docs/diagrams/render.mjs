import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const MERMAID_JS = path.join(ROOT_DIR, 'node_modules/mermaid/dist/mermaid.min.js');

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];

async function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // continue
    }
  }
  throw new Error('Tidak menemukan Chrome/Edge untuk merender diagram Mermaid.');
}

async function main() {
  const executablePath = await findBrowser();
  const mermaidScript = await fs.readFile(MERMAID_JS, 'utf-8');
  const entries = await fs.readdir(__dirname);
  const mmdFiles = entries.filter((f) => f.endsWith('.mmd')).sort();

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    for (const file of mmdFiles) {
      const mmdSource = await fs.readFile(path.join(__dirname, file), 'utf-8');
      const outPng = path.join(__dirname, file.replace(/\.mmd$/, '.png'));

      const page = await browser.newPage();
      await page.setViewport({ width: 1600, height: 1200, deviceScaleFactor: 2 });

      const html = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#ffffff;font-family:Arial,sans-serif;">
  <div id="container"></div>
  <script>${mermaidScript}</script>
  <script>
    mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'loose' });
    window.__render = async (code) => {
      const { svg } = await mermaid.render('graphDiv', code);
      document.getElementById('container').innerHTML = svg;
    };
  </script>
</body>
</html>`;

      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(async (code) => {
        // @ts-ignore
        await window.__render(code);
      }, mmdSource);

      const svgEl = await page.$('#container svg');
      if (!svgEl) {
        throw new Error(`Gagal merender SVG untuk ${file}`);
      }
      await svgEl.screenshot({ path: outPng });
      await page.close();
      console.log(`[diagrams] Rendered ${file} -> ${path.basename(outPng)}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[diagrams] Error:', err);
  process.exit(1);
});
