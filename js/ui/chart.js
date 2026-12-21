// Grafico a linea in SVG (una serie): griglia discreta, linea 2px, punti 8px con anello del colore
// del fondo, tocco/trascinamento per leggere il valore di un punto. Geometria in lib/stats.js.

import { h } from './dom.js';
import { chartGeometry } from '../lib/stats.js';

const W = 343;
const H = 200;

/**
 * @param {{t:number, v:number}[]} points  ordinati per tempo
 * @param {{fmtV:(v)=>string, fmtT:(t)=>string, onSelect:(p)=>void, label:string}} opts
 */
export function lineChart(points, { fmtV, fmtT, onSelect = () => {}, label = 'Grafico' }) {
  const g = chartGeometry(points, { width: W, height: H });
  const left = 40;
  const right = W - 12;
  const top = 12;
  const bottom = H - 28;

  const grid = g.ticks.map((v) => h('g', null,
    h('line', { x1: left, x2: right, y1: g.y(v), y2: g.y(v), stroke: 'var(--border-subtle)', 'stroke-width': 1 }),
    h('text', { x: left - 6, y: g.y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--text-muted)' }, fmtV(v))));

  const idx = [...new Set(points.length <= 4 ? points.map((_, i) => i) : [0, Math.round((points.length - 1) / 3), Math.round((2 * (points.length - 1)) / 3), points.length - 1])];
  const xLabels = idx.map((i) => h('text', {
    x: g.pts[i].x, y: H - 8, 'font-size': 11, fill: 'var(--text-muted)',
    'text-anchor': points.length === 1 ? 'middle' : i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle',
  }, fmtT(points[i].t)));

  const d = g.pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
  const line = points.length > 1 ? h('path', { d, fill: 'none', stroke: 'var(--text-accent)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }) : null;
  const dots = g.pts.map((p) => h('circle', { cx: p.x, cy: p.y, r: 4, fill: 'var(--text-accent)', stroke: 'var(--surface-card)', 'stroke-width': 2 }));

  const cross = h('line', { y1: top, y2: bottom, stroke: 'var(--text-secondary)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden' });
  const focus = h('circle', { r: 6, fill: 'var(--text-accent)', stroke: 'var(--text-primary)', 'stroke-width': 2, visibility: 'hidden' });

  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': label, style: { display: 'block', touchAction: 'pan-y' } },
    grid, xLabels, line, dots, cross, focus,
    h('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' }));

  const select = (clientX) => {
    const r = svg.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    let best = 0;
    g.pts.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(g.pts[best].x - x)) best = i; });
    const p = g.pts[best];
    cross.setAttribute('x1', p.x); cross.setAttribute('x2', p.x); cross.setAttribute('visibility', 'visible');
    focus.setAttribute('cx', p.x); focus.setAttribute('cy', p.y); focus.setAttribute('visibility', 'visible');
    onSelect(points[best]);
  };
  svg.addEventListener('pointerdown', (e) => { select(e.clientX); });
  svg.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'mouse') select(e.clientX); });
  return svg;
}
