// Dev server: builds once, recompiles TypeScript on change, re-copies public/, serves _site/.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { spawn } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { OUT, build, copyStatic, tscBin } from './build.mjs';

const PORT = Number(process.env.PORT) || 5173;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

build();
spawn(tscBin, ['-p', 'tsconfig.json', '--watch', '--preserveWatchOutput'], { stdio: 'inherit' });
watch('public', { recursive: true }, () => copyStatic());

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '') || 'index.html';
  try {
    const body = await readFile(join(OUT, rel.endsWith('/') ? `${rel}index.html` : rel));
    res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(PORT, () => console.log(`DripDraft dev server: http://localhost:${PORT}`));
