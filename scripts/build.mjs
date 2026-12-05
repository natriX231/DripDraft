// Builds the static site into _site/: copies public/ and compiles src/ with tsc.
// No bundler and no runtime dependencies: browsers load the emitted ES modules directly.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export const OUT = '_site';
export const tscBin = existsSync('node_modules/.bin/tsc') ? 'node_modules/.bin/tsc' : 'tsc';

export function copyStatic() {
  mkdirSync(OUT, { recursive: true });
  cpSync('public', OUT, { recursive: true });
}

export function build() {
  rmSync(OUT, { recursive: true, force: true });
  copyStatic();
  execFileSync(tscBin, ['-p', 'tsconfig.json'], { stdio: 'inherit' });
  console.log(`Built ${OUT}/`);
}

if (import.meta.url === `file://${process.argv[1]}`) build();
