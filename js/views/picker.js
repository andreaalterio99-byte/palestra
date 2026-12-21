// S4 — Aggiungi esercizio: ricerca senza accenti, filtri per gruppo, recenti, selezione multipla,
// esercizio libero se non c'è in libreria.

import { h, icon, mount } from '../ui/dom.js';
import { app } from '../state.js';
import { searchExercises, initials, norm } from '../lib/search.js';
import { recentExercises } from '../store.js';

const MACROS = ['Petto', 'Schiena', 'Spalle', 'Braccia', 'Gambe', 'Core'];

export function openPicker({ onAdd, title = 'Aggiungi esercizio' }) {
  let q = '';
  let macro = null;
  let recents = [];
  const selected = new Map();
  const list = h('div');
  const chips = h('div', { class: 'chips', role: 'tablist' });
  const addBtn = h('button', { class: 'btn primary block', disabled: true, onClick: () => { close(); onAdd([...selected.values()]); } }, 'Aggiungi');

  const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  const row = (ex) => {
    const key = ex.id || `libero:${ex.nome}`;
    const on = selected.has(key);
    return h('button', {
      class: 'list-item', 'aria-pressed': on ? 'true' : 'false',
      onClick: () => { on ? selected.delete(key) : selected.set(key, ex); draw(); },
    },
    h('span', { class: 'thumb sm' }, initials(ex.nome)),
    h('span', { class: 'grow' },
      h('div', { class: 'ellipsis' }, ex.nome),
      h('div', { class: 'small muted ellipsis' }, [ex.gruppo, ex.attrezzo].filter(Boolean).join(' · ') || 'esercizio libero')),
    h('span', { class: `pick${on ? ' on' : ''}` }, on ? icon('check') : null));
  };

  function draw() {
    mount(chips,
      h('button', { class: `chip${macro === null ? ' on' : ''}`, onClick: () => { macro = null; draw(); } }, 'Tutti'),
      MACROS.map((m) => h('button', { class: `chip${macro === m ? ' on' : ''}`, onClick: () => { macro = macro === m ? null : m; draw(); } }, m)));
    const results = searchExercises(app.library, q, { macro });
    const parts = [];
    if (!q && !macro && recents.length) {
      const rec = recents.map((r) => app.library.find((e) => e.id && e.id === r.id) || { id: r.id || '', nome: r.nome }).filter((e) => !e.nascosto);
      parts.push(h('h3', null, 'Recenti'), h('div', { class: 'list' }, rec.map(row)), h('h3', null, 'Tutti gli esercizi'));
    }
    if (results.length) parts.push(h('div', { class: 'list' }, results.map(row)));
    const exact = results.some((e) => norm(e.nome) === norm(q));
    if (q.trim() && !exact) {
      if (!results.length) parts.push(h('p', { class: 'secondary' }, `Nessun esercizio per «${q.trim()}».`));
      parts.push(h('button', { class: 'btn block', onClick: () => { const ex = { id: '', nome: q.trim().slice(0, 120), gruppo: '', tipo_misura: 'peso_reps' }; selected.set(`libero:${ex.nome}`, ex); draw(); } },
        `Usa «${q.trim()}» come esercizio libero`));
      parts.push(h('p', { class: 'small muted' }, 'Per aggiungerlo alla libreria, inseriscilo nel tab Esercizi del foglio.'));
    }
    mount(list, parts);
    addBtn.disabled = selected.size === 0;
    addBtn.textContent = selected.size ? `Aggiungi (${selected.size})` : 'Aggiungi';
  }

  const search = h('input', {
    class: 'search', type: 'search', placeholder: 'Cerca (anche in inglese)', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Cerca esercizio',
    onInput: (e) => { q = e.target.value; draw(); },
  });

  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'topbar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Chiudi', onClick: close }, icon('close')),
      h('h1', null, title)),
    h('div', { class: 'body' }, search, chips, list),
    h('div', { class: 'footer' }, addBtn));

  document.addEventListener('keydown', onKey);
  document.body.appendChild(modal);
  draw();
  search.focus({ preventScroll: true });
  recentExercises().then((r) => { recents = r; draw(); }).catch(() => {});
}
