import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { APP_VERSION } from '../js/version.js';

const root = new URL('..', import.meta.url).pathname;
const sw = readFileSync(join(root, 'sw.js'), 'utf8');

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test('CACHE del service worker allineato con la versione dell\'app', () => {
  assert.match(sw, new RegExp(`const CACHE = 'palestra-${APP_VERSION.replace(/\./g, '\\.')}'`));
});

test('ogni modulo JS dell\'app è nel precache (offline completo)', () => {
  const shell = [...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
  const js = walk(join(root, 'js')).map((p) => relative(root, p));
  const missing = js.filter((f) => !shell.includes(f));
  assert.deepEqual(missing, []);
  for (const f of shell) if (f) assert.ok(existsSync(join(root, f)), `file del precache mancante: ${f}`);
});

test('import relativi risolvibili in tutti i moduli', () => {
  for (const p of walk(join(root, 'js'))) {
    const src = readFileSync(p, 'utf8');
    for (const m of src.matchAll(/from '(\.[^']+)'/g)) {
      const target = new URL(m[1], `file://${p}`).pathname;
      assert.ok(existsSync(target), `${relative(root, p)}: import non trovato ${m[1]}`);
    }
  }
});

test('nessun URL di deploy né token nel codice dell\'app', () => {
  for (const p of [...walk(join(root, 'js')), join(root, 'index.html'), join(root, 'sw.js')]) {
    const src = readFileSync(p, 'utf8');
    assert.doesNotMatch(src, /script\.google\.com\/macros\/s\/AKfy/, relative(root, p));
  }
});
