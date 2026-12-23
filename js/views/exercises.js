// Tab Esercizi: elenco degli esercizi fatti e scheda di ciascuno (Sommario con grafico, Cronologia, Record).

import { h, icon, mount, fmtDate, ago } from '../ui/dom.js';
import { app, rerender } from '../state.js';
import { topbar, syncBadge, gearLink, tabbar } from './common.js';
import { initials, norm } from '../lib/search.js';
import { formatKg } from '../lib/number.js';
import { sessionsOf, seriesFor, records, METRICS, RANGES, isAssisted } from '../lib/stats.js';
import { lineChart } from '../ui/chart.js';
import { TIPO_LETTER } from '../workout/session.js';

export const exerciseHref = (key) => `#/esercizio/${encodeURIComponent(key)}`;
const keyOf = (ex) => (ex.esercizio_id ? ex.esercizio_id : `nome:${ex.nome}`);
export const exerciseHrefFor = (esercizio_id, nome) => exerciseHref(esercizio_id || `nome:${nome}`);

// ---------------------------------------------------------------------------
// Elenco
// ---------------------------------------------------------------------------
let listQuery = '';

export function renderExerciseList(index) {
  const list = h('div');
  const draw = () => {
    const q = norm(listQuery);
    const rows = q ? index.filter((e) => norm(e.nome).includes(q)) : index;
    mount(list,
      rows.length ? h('div', { class: 'list' }, rows.map((e) => h('a', { class: 'list-item', href: exerciseHref(e.key) },
        h('span', { class: 'thumb sm' }, initials(e.nome)),
        h('span', { class: 'grow' },
          h('div', { class: 'ellipsis' }, e.nome),
          h('div', { class: 'small muted' }, `${ago(e.last)} · ${e.workouts} ${e.workouts === 1 ? 'allenamento' : 'allenamenti'}${e.maxKg != null ? ` · ${isAssisted(e.key) ? 'aiuto min' : 'max'} ${formatKg(e.maxKg)} kg` : ''}`)),
        h('span', { class: 'chev' }, icon('chevron')))))
        : h('div', { class: 'empty' }, index.length ? `Nessun esercizio per «${listQuery}».` : 'Le statistiche compaiono dopo il primo allenamento terminato.'));
  };
  draw();
  return [
    topbar('Esercizi', { right: [syncBadge(), gearLink()] }),
    h('main', { class: 'screen' },
      index.length > 6 && h('input', { class: 'search', type: 'search', placeholder: 'Cerca', value: listQuery, 'aria-label': 'Cerca esercizio', style: { marginBottom: 'var(--space-3)' },
        onInput: (e) => { listQuery = e.target.value; draw(); } }),
      list),
    tabbar('esercizi'),
  ];
}

// ---------------------------------------------------------------------------
// Scheda esercizio
// ---------------------------------------------------------------------------
const view = { key: null, tab: 'sommario', metric: 'peso', range: '3m' };

export function renderExercise(key, { rows, workouts }) {
  if (view.key !== key) Object.assign(view, { key, tab: 'sommario', metric: 'peso', range: '3m' });
  const lib = key.startsWith('nome:') ? null : app.library.find((e) => e.id === key);
  const nome = lib?.nome || rows.at(-1)?.esercizio || key.replace(/^nome:/, '');
  const sessions = sessionsOf(rows, workouts);
  const back = h('button', { class: 'icon-btn', 'aria-label': 'Indietro', onClick: () => (window.history.length > 1 ? window.history.back() : (location.hash = '#/esercizi')) }, icon('back'));

  const tabs = h('div', { class: 'seg', role: 'tablist' },
    [['sommario', 'Sommario'], ['cronologia', 'Cronologia'], ['record', 'Record']].map(([k, l]) =>
      h('button', { role: 'tab', class: view.tab === k ? 'on' : '', 'aria-selected': view.tab === k ? 'true' : 'false', onClick: () => { view.tab = k; rerender(); } }, l)));

  let body;
  if (!sessions.length) body = h('div', { class: 'empty' }, 'Nessuna serie registrata per questo esercizio.');
  else if (view.tab === 'cronologia') body = historyView(sessions);
  else if (view.tab === 'record') body = recordsView(sessions);
  else body = summary(sessions, lib);

  return [
    topbar(nome, { left: back }),
    h('main', { class: 'screen' }, tabs, body),
    tabbar('esercizi'),
  ];
}

const fmtShort = (t) => fmtDate(new Date(t).toISOString(), { day: 'numeric', month: 'short' });
const fmtVal = (metric, v) => (v == null ? '—' : metric === 'reps' ? `${v} rip.` : `${formatKg(Math.round(v * 10) / 10)} kg`);

function summary(sessions, lib) {
  const assisted = isAssisted(view.key);
  const metricLabel = (k) => (assisted && k === 'peso' ? 'Aiuto minimo' : METRICS[k].label);
  const pts = seriesFor(sessions, view.metric, view.range);
  const last = pts.at(-1);
  const headVal = h('span', { class: 'num', style: { fontSize: 'var(--fs-22)', fontWeight: 700 } }, last ? fmtVal(view.metric, last.v) : '—');
  const headDate = h('span', { class: 'secondary', style: { marginLeft: '8px' } }, last ? fmtShort(last.t) : '');
  const onSelect = (p) => { headVal.textContent = fmtVal(view.metric, p.v); headDate.textContent = fmtShort(p.t); };
  const range = h('select', { 'aria-label': 'Intervallo', style: { width: 'auto', height: '36px', padding: '0 8px' }, onChange: (e) => { view.range = e.target.value; rerender(); } },
    Object.entries(RANGES).map(([k, r]) => h('option', { value: k, selected: view.range === k }, r.label)));

  return [
    lib && h('div', { class: 'card tight small secondary' },
      h('div', null, h('span', { class: 'muted' }, 'Primario: '), lib.gruppo || '—'),
      lib.secondari?.length ? h('div', null, h('span', { class: 'muted' }, 'Secondari: '), lib.secondari.join(', ')) : null,
      lib.attrezzo ? h('div', null, h('span', { class: 'muted' }, 'Attrezzo: '), lib.attrezzo) : null),
    h('div', { class: 'card' },
      h('div', { class: 'row between', style: { marginBottom: 'var(--space-2)' } }, h('div', null, headVal, headDate), range),
      pts.length
        ? lineChart(pts, { fmtV: (v) => (view.metric === 'reps' ? String(v) : formatKg(v)), fmtT: fmtShort, onSelect, label: `${metricLabel(view.metric)}, ${pts.length} punti` })
        : h('p', { class: 'muted small' }, `Nessun dato: ${RANGES[view.range].label.toLowerCase()}. Prova «Tutto».`),
      h('div', { class: 'chips', style: { paddingBottom: 0 } },
        Object.keys(METRICS).filter((k) => !assisted || k === 'peso' || k === 'reps').map((k) => h('button', { class: `chip${view.metric === k ? ' on' : ''}`, onClick: () => { view.metric = k; rerender(); } }, metricLabel(k)))),
      assisted && h('p', { class: 'small muted' }, 'I kg sono l\'aiuto della macchina: meno è meglio.'),
      view.metric === 'massimale' && h('p', { class: 'small muted' }, 'Stima con la formula di Epley (kg × (1 + rip./30)): indicativa, meno affidabile oltre 10-12 ripetizioni.')),
    recordCards(records(sessions)),
    h('p', { class: 'small muted' }, `${sessions.length} ${sessions.length === 1 ? 'allenamento' : 'allenamenti'} · riscaldamenti esclusi dalle statistiche.`),
  ];
}

function recordCards(r) {
  const assisted = isAssisted(view.key);
  const item = (label, rec, fmt) => h('div', { class: 'row between', style: { padding: '6px 0' } },
    h('span', { class: 'secondary' }, label),
    h('span', { class: 'num' }, rec ? fmt(rec) : '—', rec?.data ? h('span', { class: 'muted small' }, ` · ${fmtDate(rec.data, { day: 'numeric', month: 'short', year: '2-digit' })}`) : null));
  return h('div', { class: 'card' },
    h('h3', { style: { marginTop: 0 } }, 'Record personali'),
    item(assisted ? 'Aiuto minimo' : 'Peso massimo', r.maxKg, (x) => `${formatKg(x.value)} kg × ${x.set.reps ?? '—'}`),
    !assisted && item('Massimale stimato', r.bestE1rm, (x) => `${formatKg(x.value)} kg`),
    !assisted && item('Miglior serie (kg × rip.)', r.setVolume, (x) => `${formatKg(x.set.kg)} × ${x.set.reps}`),
    !assisted && item('Volume in una sessione', r.sessionVolume, (x) => `${formatKg(x.value)} kg`),
    item('Ripetizioni massime', r.maxReps, (x) => `${x.value}${x.set.kg != null ? ` × ${formatKg(x.set.kg)} kg` : ''}`));
}

function recordsView(sessions) {
  const r = records(sessions);
  return [
    recordCards(r),
    h('div', { class: 'card' },
      h('h3', { style: { marginTop: 0 } }, 'Peso migliore per ripetizioni'),
      r.byReps.length
        ? r.byReps.map((b) => h('div', { class: 'row between', style: { padding: '6px 0' } },
          h('span', { class: 'secondary' }, `${b.reps} ${b.reps === 1 ? 'ripetizione' : 'ripetizioni'}`),
          h('span', { class: 'num' }, `${formatKg(b.kg)} kg`, h('span', { class: 'muted small' }, ` · ${fmtDate(b.data, { day: 'numeric', month: 'short', year: '2-digit' })}`))))
        : h('p', { class: 'muted small' }, 'Nessuna serie con peso.')),
  ];
}

function historyView(sessions) {
  return [...sessions].reverse().map((s) => {
    let n = 0;
    return h('a', { class: 'card', href: `#/storico/${encodeURIComponent(s.workoutId)}`, style: { display: 'block', color: 'inherit', textDecoration: 'none' } },
      h('div', { class: 'row between' },
        h('div', { style: { fontWeight: 600 } }, s.nome || 'Allenamento'),
        h('div', { class: 'small secondary' }, fmtDate(s.data, { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' }))),
      (() => { const t = s.sets.find((x) => x.note)?.note; return t ? h('p', { class: 'small secondary', style: { whiteSpace: 'pre-line' } }, t) : null; })(),
      s.sets.map((x) => h('div', { class: 'hist-set' },
        h('span', { class: `set-badge ${x.tipo}`, style: { width: '28px', height: '28px', fontSize: 'var(--fs-13)' } }, TIPO_LETTER[x.tipo] || String(++n)),
        h('span', null, x.kg != null ? `${formatKg(x.kg)} kg × ${x.reps ?? '—'}` : `${x.reps ?? '—'} rip.`),
        s.bestSet === x ? h('span', { class: 'small muted' }, 'migliore') : h('span'))),
      s.volume > 0 && h('div', { class: 'small muted', style: { marginTop: '4px' } }, `Volume ${formatKg(s.volume)} kg`));
  });
}

export { keyOf };
