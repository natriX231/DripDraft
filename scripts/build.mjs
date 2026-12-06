// Builds the static site into _site/: copies public/ and compiles src/ with tsc.
// No bundler and no runtime dependencies: browsers load the emitted ES modules directly.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export const OUT = '_site';
export const tscBin = existsSync('node_modules/.bin/tsc') ? 'node_modules/.bin/tsc' : 'tsc';

/**
 * Site configuration: the Supabase project URL and its publishable key. Both are public by design
 * (the database's Row Level Security protects the data), so they live in site.config.json.
 * SUPABASE_URL and SUPABASE_KEY in the environment override the file, e.g. for a local test API.
 */
export function siteConfig() {
  const file = existsSync('site.config.json') ? JSON.parse(readFileSync('site.config.json', 'utf8')) : {};
  const supabaseUrl = (process.env.SUPABASE_URL ?? file.supabaseUrl ?? '').replace(/\/+$/, '');
  const supabaseKey = process.env.SUPABASE_KEY ?? file.supabaseKey ?? '';
  if (supabaseUrl && !/^(https:\/\/[a-z0-9.-]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(supabaseUrl))
    throw new Error(`site config: unexpected supabaseUrl ${supabaseUrl}`);
  if (
    supabaseKey &&
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(supabaseKey) &&
    !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(supabaseKey)
  )
    throw new Error('site config: supabaseKey must be a publishable key, never a secret key');
  return { supabaseUrl, supabaseKey };
}

/** Copies public/ and fills in the config: config.json for the app, the API origin in the CSP. */
export function copyStatic() {
  mkdirSync(OUT, { recursive: true });
  cpSync('public', OUT, { recursive: true });
  const config = siteConfig();
  writeFileSync(`${OUT}/config.json`, `${JSON.stringify(config, null, 2)}\n`);
  for (const f of ['index.html', 'admin.html', '_headers']) {
    const path = `${OUT}/${f}`;
    if (existsSync(path))
      writeFileSync(path, readFileSync(path, 'utf8').replaceAll('__API_ORIGIN__', config.supabaseUrl));
  }
}

export function build() {
  rmSync(OUT, { recursive: true, force: true });
  copyStatic();
  execFileSync(tscBin, ['-p', 'tsconfig.json'], { stdio: 'inherit' });
  console.log(`Built ${OUT}/`);
}

if (import.meta.url === `file://${process.argv[1]}`) build();
