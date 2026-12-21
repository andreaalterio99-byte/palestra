// US-017 / AC contrasto: ogni coppia testo/fondo usata deve passare WCAG AA.
// Legge css/tokens.css, risolve le var() e calcola il rapporto di contrasto WCAG 2.x.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../css/tokens.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const decl = {};
for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
  if (!(m[1] in decl)) decl[m[1]] = m[2].trim(); // la prima definizione (:root) vince
}

function resolve(name, depth = 0) {
  assert.ok(depth < 10, `ciclo in ${name}`);
  const v = decl[name];
  assert.ok(v, `token mancante: ${name}`);
  const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? resolve(ref[1], depth + 1) : v;
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function luminance([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a, b) {
  const [l1, l2] = [luminance(hexToRgb(a)), luminance(hexToRgb(b))].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
const ratio = (fg, bg) => {
  const [f, b] = [resolve(fg), resolve(bg)];
  assert.match(f, /^#[0-9a-f]{3,8}$/i, `${fg} non è un colore esadecimale: ${f}`);
  assert.match(b, /^#[0-9a-f]{3,8}$/i, `${bg} non è un colore esadecimale: ${b}`);
  return contrast(f, b);
};

// Coppie consentite (Artisan R3 §6). Testo normale: ≥ 4.5. Bordi di controlli: ≥ 3 (WCAG 1.4.11).
const TEXT_PAIRS = [
  ['--text-primary', ['--surface-app', '--surface-card', '--surface-raised']],
  ['--text-secondary', ['--surface-app', '--surface-card', '--surface-raised', '--status-success-subtle']],
  ['--text-muted', ['--surface-app', '--surface-card', '--surface-raised']],
  ['--text-accent', ['--surface-app', '--surface-card', '--surface-raised']],
  ['--text-on-accent', ['--action-primary-bg', '--action-danger-bg']],
  ['--text-on-success', ['--status-success']],
  ['--sync-queued', ['--surface-app', '--surface-raised']],
  ['--sync-ok', ['--surface-app', '--surface-raised']],
  ['--sync-error', ['--surface-app', '--surface-raised']],
  ['--set-warmup-fg', ['--set-warmup-bg']],
  ['--set-drop-fg', ['--set-drop-bg']],
  ['--set-failure-fg', ['--set-failure-bg']],
  ['--set-normal-fg', ['--surface-card', '--status-success-subtle']],
];
// Coppie che Artisan ha calcolato sotto soglia: non vanno usate nei componenti.
const FORBIDDEN = [['--text-muted', '--surface-pressed'], ['--text-muted', '--status-success-subtle']];

describe('US-017: contrasto dei token (WCAG AA)', () => {
  for (const [fg, bgs] of TEXT_PAIRS) {
    for (const bg of bgs) {
      it(`${fg} su ${bg} ≥ 4.5:1`, () => {
        const r = ratio(fg, bg);
        assert.ok(r >= 4.5, `${r.toFixed(2)}:1`);
      });
    }
  }
  it('--border-control su card e raised ≥ 3:1 (1.4.11)', () => {
    for (const bg of ['--surface-card', '--surface-raised']) assert.ok(ratio('--border-control', bg) >= 3);
  });
  it('le coppie vietate sono davvero sotto soglia (il divieto resta motivato)', () => {
    for (const [fg, bg] of FORBIDDEN) assert.ok(ratio(fg, bg) < 4.5);
  });
});

describe('US-017: vincoli di ergonomia nei token', () => {
  const px = (name) => parseFloat(resolve(name));
  it('input ≥ 16 px (evita lo zoom di Safari al focus)', () => assert.ok(px('--input-fs') >= 16));
  it('target tattile minimo ≥ 44 px', () => assert.ok(px('--touch-min') >= 44));
  it('riga serie ≥ 44 px', () => assert.ok(px('--set-row-h') >= 44));
});
