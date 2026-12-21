// S2 — Allena: allenamento in corso, routine dal foglio, allenamento vuoto.

import { h, icon, ago } from '../ui/dom.js';
import { app, go } from '../state.js';
import { topbar, syncBadge, gearLink, tabbar, errorBanner } from './common.js';
import { startWorkout } from '../workout/controller.js';
import { counts } from '../workout/session.js';

export function renderHome(lastBy = {}) {
  const banners = [];
  if (!app.standalone && !app.installHintDismissed) {
    banners.push(h('div', { class: 'banner info' },
      'Per usarla in palestra aggiungila alla schermata Home: Condividi → «Aggiungi alla schermata Home». I dati salvati nel browser non passano all\'app installata.',
      h('div', { class: 'btns' }, h('button', { class: 'btn sm', onClick: (e) => { app.installHintDismissed = true; e.target.closest('.banner').remove(); } }, 'Continua nel browser'))));
  }
  if (app.updateReady && !app.session) {
    banners.push(h('div', { class: 'banner info' }, 'Nuova versione disponibile.',
      h('div', { class: 'btns' }, h('button', { class: 'btn sm primary', onClick: () => window.__applyUpdate?.() }, 'Aggiorna ora'))));
  }
  if (!app.configured) {
    banners.push(h('div', { class: 'banner' }, 'Foglio non collegato: gli allenamenti restano solo su questo telefono.',
      h('div', { class: 'btns' }, h('a', { class: 'btn sm primary', href: '#/impostazioni' }, 'Collega il foglio'))));
  }
  const err = errorBanner();
  if (err) banners.push(err);

  const active = app.session && h('button', { class: 'card list-item', style: { marginBottom: 'var(--space-3)' }, onClick: () => go('#/allenamento') },
    h('div', { class: 'thumb', style: { background: 'var(--action-primary-bg)', color: 'var(--text-on-accent)' } }, icon('dumbbell')),
    h('div', { class: 'grow' },
      h('div', { style: { fontWeight: 600 } }, 'Allenamento in corso'),
      h('div', { class: 'small secondary' }, app.session.nome, ' · ', h('span', { 'data-clock': '', class: 'num' }, ''), ' · ', `${counts(app.session).done} serie`)),
    h('span', { class: 'chev' }, icon('chevron')));

  const groups = new Map();
  for (const r of app.routines) {
    const k = r.cartella || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }

  const routineCard = (r) => {
    const unknown = r.items.filter((i) => i.unknown);
    return h('div', { class: 'card' },
      h('div', { class: 'row between' },
        h('div', { class: 'grow' },
          h('div', { style: { fontWeight: 600, fontSize: 'var(--fs-17)' } }, r.nome),
          h('div', { class: 'small secondary ellipsis' }, r.items.slice(0, 3).map((i) => i.esercizio).join(', ') + (r.items.length > 3 ? ` +${r.items.length - 3}` : '')),
          h('div', { class: 'small muted' }, `${r.items.length} ${r.items.length === 1 ? "esercizio" : "esercizi"}`, lastBy[r.nome] ? ` · Ultima volta: ${ago(lastBy[r.nome])}` : '')),
        h('button', { class: 'btn primary', disabled: !!app.session, onClick: () => startWorkout(r) }, 'Inizia')),
      unknown.length ? h('div', { class: 'small', style: { color: 'var(--set-warmup-fg)', marginTop: 'var(--space-2)' } },
        `Esercizio non in libreria: ${unknown.map((u) => `«${u.esercizio}»`).join(', ')}. Controlla il nome nel tab Routine.`) : null);
  };

  const routinesSection = app.routines.length
    ? [...groups.entries()].map(([k, list]) => [k ? h('h3', null, k) : h('h3', null, 'Routine'), list.map(routineCard)])
    : h('div', { class: 'card small secondary' },
      app.configured
        ? 'Nessuna routine nel foglio. Aggiungi righe al tab Routine (una riga per esercizio: routine, ordine, esercizio, serie, recupero_s). Intanto puoi iniziare un allenamento vuoto.'
        : 'Le routine si scrivono nel tab Routine del foglio. Intanto puoi iniziare un allenamento vuoto.');

  return [
    topbar('Allena', { right: [syncBadge(), gearLink()] }),
    h('main', { class: 'screen' },
      banners,
      active,
      routinesSection,
      app.routinesAt && h('div', { class: 'small muted', style: { margin: 'var(--space-2) 0 var(--space-4)' } }, `Routine aggiornate ${ago(app.routinesAt)}.`),
      h('button', { class: 'btn block', style: { marginTop: 'var(--space-3)' }, disabled: !!app.session, onClick: () => startWorkout(null) }, icon('plus'), 'Allenamento vuoto')),
    tabbar('allena'),
  ];
}
