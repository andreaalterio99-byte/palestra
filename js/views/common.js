// Elementi comuni: barra in alto con indicatore di sync, tab bar, banner di stato.

import { h, icon } from '../ui/dom.js';
import { app } from '../state.js';
import { syncStatus } from '../sync/engine.js';
import { syncState } from '../sync/core.js';

let lastStats = { pendingWorkouts: 0, oldestDirtyAt: null };
export const setStats = (s) => { lastStats = s; };
export const getStats = () => lastStats;

const ERR_TEXT = {
  UNAUTHORIZED: 'Il foglio rifiuta i dati: token non valido. Incolla di nuovo la configurazione.',
  SCHEMA_ERROR: 'Nel foglio manca una colonna o un tab. Riesegui setup() nel foglio, poi tocca Riprova.',
  VERSION_MISMATCH: 'Lo script del foglio e l\'app hanno versioni diverse. Aggiorna lo script.',
  'not-json': 'Il server ha risposto con una pagina invece che con i dati. Controlla l\'URL di deploy.',
  'wrong-app': 'L\'URL non è lo script di questa app. Controlla la configurazione.',
};

export function syncView() {
  const st = syncStatus();
  const code = st.lastError;
  const s = syncState({
    pending: lastStats.pendingWorkouts,
    inFlight: st.inFlight,
    lastError: code,
    oldestDirtyAt: lastStats.oldestDirtyAt,
    workoutActive: !!app.session,
  });
  if (!app.configured) return { state: 'locale', icon: 'phone', label: 'Solo sul telefono', title: 'Foglio non collegato' };
  const map = {
    ok: { icon: 'cloud', label: '', title: 'Tutto nel foglio' },
    coda: { icon: 'cloud', label: `${s.pending}`, title: `${s.pending} allenamenti in attesa di invio` },
    invio: { icon: 'cloudUp', label: '', title: 'Invio in corso' },
    locale: { icon: 'phone', label: '', title: 'Salvato sul telefono' },
    errore: { icon: 'cloudOff', label: '!', title: ERR_TEXT[code] || s.label },
  };
  return { state: s.state, ...map[s.state] };
}

export function syncBadge() {
  const v = syncView();
  return h('a', { class: `sync ${v.state}`, href: '#/impostazioni', 'data-sync': '', 'aria-label': v.title, title: v.title },
    icon(v.icon), v.label ? h('span', { class: 'num' }, v.label) : null);
}

/** Aggiorna solo gli indicatori, senza ridisegnare la pagina (non disturba la digitazione). */
export function refreshSyncBadges() {
  document.querySelectorAll('[data-sync]').forEach((el) => el.replaceWith(syncBadge()));
}

export function topbar(title, { left = null, right = [], sub = null } = {}) {
  return h('header', { class: 'topbar' },
    left,
    h('h1', null, title, sub ? h('div', { class: 'sub' }, sub) : null),
    right);
}

export const gearLink = () => h('a', { class: 'icon-btn', href: '#/impostazioni', 'aria-label': 'Impostazioni' }, icon('gear'));
export const backLink = (href, label = 'Indietro') => h('a', { class: 'icon-btn', href, 'aria-label': label }, icon('back'));

export function tabbar(active) {
  const tab = (href, key, ic, label) => h('a', { href, class: active === key ? 'on' : '', 'aria-current': active === key ? 'page' : null }, icon(ic), label);
  return h('nav', { class: 'tabbar', 'aria-label': 'Sezioni' },
    tab('#/', 'allena', 'dumbbell', 'Allena'),
    tab('#/esercizi', 'esercizi', 'chart', 'Esercizi'),
    tab('#/storico', 'storico', 'history', 'Storico'));
}

/** Banner rosso per gli errori che non si risolvono da soli (mai "in attesa di rete"). */
export function errorBanner() {
  const st = syncStatus();
  if (app.session) return null;
  if (st.lastError && ERR_TEXT[st.lastError]) {
    return h('div', { class: 'banner error', role: 'alert' }, ERR_TEXT[st.lastError],
      h('div', { class: 'btns' }, h('a', { class: 'btn sm', href: '#/impostazioni' }, 'Apri Impostazioni')));
  }
  const v = syncView();
  if (v.state === 'errore') {
    return h('div', { class: 'banner warn', role: 'status' }, `Dati non inviati da oltre 24 ore. Sono sul telefono: se il problema continua esporta un backup.`,
      h('div', { class: 'btns' }, h('a', { class: 'btn sm', href: '#/impostazioni' }, 'Impostazioni')));
  }
  return null;
}
