// S7 Storico (sola lettura), S8 Dettaglio, S6 Riepilogo dopo Termina.

import { h, icon, fmtDate, fmtTime, ago } from '../ui/dom.js';
import { app, go } from '../state.js';
import { topbar, syncBadge, gearLink, tabbar, backLink, errorBanner } from './common.js';
import { summarize, formatDuration, TIPO_LETTER } from '../workout/session.js';
import { formatKg } from '../lib/number.js';
import { startWorkout } from '../workout/controller.js';
import { exerciseHrefFor } from './exercises.js';

const monthKey = (iso) => fmtDate(iso, { month: 'long', year: 'numeric' });

export function renderHistory(list) {
  const groups = new Map();
  for (const w of list) {
    const k = monthKey(w.data);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  }
  return [
    topbar('Storico', { right: [syncBadge(), gearLink()] }),
    h('main', { class: 'screen' },
      errorBanner(),
      list.length === 0 && h('div', { class: 'empty' }, 'Gli allenamenti terminati compaiono qui.'),
      [...groups.entries()].map(([month, ws]) => [
        h('h3', null, month),
        h('div', { class: 'list' }, ws.map((w) => h('a', { class: 'list-item', href: `#/storico/${encodeURIComponent(w.id)}` },
          h('div', { class: 'grow' },
            h('div', { class: 'ellipsis', style: { fontWeight: 600 } }, w.nome || 'Allenamento'),
            h('div', { class: 'small secondary' },
              fmtDate(w.data), ' · ', fmtTime(w.data),
              w.durata_min != null ? ` · ${formatDuration(w.durata_min)}` : (app.session?.id === w.id ? ' · in corso' : ''),
              ` · ${w.serie} serie`)),
          w._manual ? h('span', { class: 'small muted' }, 'a mano') : null,
          w.pending ? h('span', { class: 'pending-dot', title: 'Non ancora nel foglio', 'aria-label': 'Non ancora nel foglio' }, icon('cloud', { style: 'width:18px;height:18px' })) : null,
          h('span', { class: 'chev' }, icon('chevron'))))),
      ])),
    tabbar('storico'),
  ];
}

function setsBlock(sum) {
  return sum.esercizi.map((e) => {
    let n = 0;
    return h('div', { class: 'card' },
      h('a', { class: 'ex-link', href: exerciseHrefFor(e.esercizio_id, e.esercizio), style: { fontWeight: 600, color: 'var(--text-accent)' } }, e.esercizio, e.superserie ? h('span', { class: 'ss-badge', style: { marginLeft: '6px' } }, e.superserie) : null),
      (() => { const t = e.sets.find((x) => x.note)?.note; return t ? h('p', { class: 'small secondary', style: { whiteSpace: 'pre-line' } }, t) : null; })(),
      e.sets.map((s) => {
        const label = TIPO_LETTER[s.tipo] || String(++n);
        return h('div', { class: 'hist-set' },
          h('span', { class: `set-badge ${s.tipo}`, style: { width: '28px', height: '28px', fontSize: 'var(--fs-13)' } }, label),
          h('span', null, s.kg != null ? `${formatKg(s.kg)} kg × ${s.reps ?? '—'}` : `${s.reps ?? '—'} rip.`),
          e.best === s ? h('span', { class: 'small muted' }, 'migliore') : h('span'));
      }));
  });
}

function statBox(sum) {
  return h('div', { class: 'card stat' },
    h('div', null, h('b', null, sum.durata_min != null ? formatDuration(sum.durata_min).replace(' min', '′') : '—'), h('span', null, 'durata')),
    h('div', null, h('b', null, String(sum.serie)), h('span', null, 'serie')),
    h('div', null, h('b', null, `${formatKg(sum.volume)}`), h('span', null, 'kg di volume')));
}

export function renderDetail(data, id) {
  if (!data) {
    return [topbar('Allenamento', { left: backLink('#/storico') }), h('main', { class: 'screen' }, h('div', { class: 'empty' }, 'Allenamento non trovato.')), tabbar('storico')];
  }
  const { workout, sets, pending } = data;
  const sum = summarize(workout, sets);
  const isActive = app.session?.id === id;
  return [
    topbar(workout.nome || 'Allenamento', { left: backLink('#/storico'), sub: `${fmtDate(workout.data, { weekday: 'long', day: 'numeric', month: 'long' })} · ${fmtTime(workout.data)}` }),
    h('main', { class: 'screen' },
      statBox(sum),
      setsBlock(sum),
      h('div', { class: 'card small secondary' },
        isActive ? 'Allenamento in corso.'
          : workout._manual ? 'Scritto a mano nel foglio: in sola lettura.'
            : pending ? (app.configured ? 'Non ancora nel foglio: verrà inviato alla prossima connessione.' : 'Solo sul telefono: il foglio non è collegato.')
              : 'Nel foglio. Per correggerlo modifica il foglio, poi «Ricarica storico» in Impostazioni.'),
      !isActive && sets.length > 0 && h('button', { class: 'btn block', disabled: !!app.session, onClick: () => startWorkout(null, data) }, 'Ripeti questo allenamento'),
      app.session && !isActive && h('p', { class: 'small muted' }, 'C\'è già un allenamento in corso.')),
    tabbar('storico'),
  ];
}

export function renderSummary(data, { backupDue, pending }) {
  if (!data) { go('#/'); return []; }
  const { workout, sets } = data;
  const sum = summarize(workout, sets);
  return [
    topbar('Allenamento terminato', {}),
    h('main', { class: 'screen' },
      h('h2', null, workout.nome),
      h('p', { class: 'secondary' }, `${fmtDate(workout.data, { weekday: 'long', day: 'numeric', month: 'long' })} · ${fmtTime(workout.data)}`),
      statBox(sum),
      sum.esercizi.map((e) => h('div', { class: 'row between card tight' },
        h('span', { class: 'grow ellipsis' }, e.esercizio),
        h('span', { class: 'secondary num' }, `${e.sets.length} serie`, e.best && e.best.kg != null ? ` · ${formatKg(e.best.kg)} × ${e.best.reps}` : ''))),
      h('div', { class: 'card small secondary', 'data-summary-sync': '' },
        !app.configured ? 'Salvato sul telefono. Il foglio non è collegato: collegalo da Impostazioni per inviarlo.'
          : pending ? 'Salvato sul telefono. Verrà inviato al foglio appena c\'è rete.' : 'Inviato al foglio.'),
      backupDue && h('div', { class: 'banner small' }, `Ultimo backup: ${app.lastExport ? ago(app.lastExport) : 'mai'}. `, h('a', { href: '#/impostazioni' }, 'Esporta da Impostazioni')),
      h('button', { class: 'btn primary block', style: { marginTop: 'var(--space-4)' }, onClick: () => go('#/') }, 'Fine')),
  ];
}
