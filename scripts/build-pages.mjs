import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const rootAssets = ['index.html', 'favicon.ico', 'favicon.png', 'favicon.svg'];
for (const file of rootAssets) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST, file));
  }
}

const adminSrc = path.join(ROOT, 'admin');
const adminDest = path.join(DIST, 'admin');
if (fs.existsSync(adminSrc)) {
  fs.cpSync(adminSrc, adminDest, { recursive: true });
}

console.log('[build:pages] Built static Cloudflare Pages output in dist/');
