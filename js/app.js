// Avvio, router (hash), eventi di ciclo di vita, service worker.

import { mount, sheet, fmtTime } from './ui/dom.js';
import { app, setRender, go, rerender } from './state.js';
import { openDb, getMeta, setMeta } from './db.js';
import { loadLibrary, applyPull } from './library.js';
import { initSync, onSyncChange, syncNow, requestSync } from './sync/engine.js';
import { stats, listWorkouts, getWorkout, lastByRoutine, persistSession, exerciseIndex, exerciseData } from './store.js';
import { setStats, refreshSyncBadges } from './views/common.js';
import { renderHome } from './views/home.js';
import { renderWorkout } from './views/workout.js';
import { renderHistory, renderDetail, renderSummary } from './views/history.js';
import { renderSettings, settingsInfo } from './views/settings.js';
import { renderExerciseList, renderExercise } from './views/exercises.js';
import { startTicker, stopTicker, flushSession, acquireWakeLock, finishWorkout } from './workout/controller.js';

const root = document.getElementById('app');
let renderSeq = 0;

async function render() {
  const my = ++renderSeq;
  const hash = location.hash || '#/';
  const [path, arg] = hash.slice(1).split('/').filter(Boolean).reduce((acc, p, i) => { acc[i] = decodeURIComponent(p); return acc; }, []);
  const sameRoute = root.dataset.route === hash;
  const y = window.scrollY;
  let nodes;
  try {
    const st = await stats();
    setStats(st);
    if (my !== renderSeq) return; // un render più recente è già partito
    switch (path) {
      case undefined:
      case '':
        nodes = renderHome(await lastByRoutine());
        break;
      case 'allenamento':
        nodes = renderWorkout();
        break;
      case 'storico':
        nodes = arg ? renderDetail(await getWorkout(arg), arg) : renderHistory(await listWorkouts());
        break;
      case 'riepilogo': {
        const data = await getWorkout(arg);
        const backupDue = !app.lastExport || Date.now() - app.lastExport > 7 * 86400000;
        nodes = renderSummary(data, { backupDue, pending: data?.pending });
        break;
      }
      case 'esercizi':
        nodes = renderExerciseList(await exerciseIndex());
        break;
      case 'esercizio': {
        const lib = app.library.find((e) => e.id === arg);
        nodes = renderExercise(arg, await exerciseData(arg, lib?.nome));
        break;
      }
      case 'impostazioni':
        nodes = renderSettings(await settingsInfo(st));
        break;
      default:
        go('#/');
        return;
    }
  } catch (e) {
    console.error(e);
    nodes = [document.createTextNode(`Errore: ${e.message || e}`)];
  }
  if (my !== renderSeq) return;
  mount(root, nodes);
  root.dataset.route = hash;
  window.scrollTo(0, sameRoute ? y : 0);
  if (app.session) startTicker(); else stopTicker();
}

setRender(() => { render(); });

async function boot() {
  app.standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  document.documentElement.classList.toggle('standalone', app.standalone);
  try {
    await openDb();
  } catch (e) {
    root.textContent = `Archivio del telefono non disponibile: ${e.message || e}. Chiudi le altre schede dell'app e riapri.`;
    return;
  }
  const [config, active, settings, lastExport, persisted] = await Promise.all([
    getMeta('config'), getMeta('active'), getMeta('settings'), getMeta('lastExport'), getMeta('persisted'),
  ]);
  app.configured = !!config;
  app.session = active || null;
  app.settings = { ...app.settings, ...(settings || {}) };
  app.lastExport = lastExport || null;
  app.persisted = persisted ?? null;
  await loadLibrary();
  await initSync();
  // A invio finito: aggiorna gli indicatori; riepilogo e storico mostrano lo stato "nel foglio".
  // Impostazioni no: un ridisegno cancellerebbe la configurazione che si sta incollando.
  onSyncChange((st) => {
    refreshSyncBadges();
    if (!st.inFlight && /^#\/(riepilogo|storico)/.test(root.dataset.route || '')) rerender();
  });

  // Archivio persistente: richiesto a ogni avvio (US-005)
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then((p) => (p ? true : navigator.storage.persist())).then((p) => { app.persisted = p; setMeta('persisted', p); }).catch(() => {});
  }

  // Allenamento attivo: si riapre direttamente (US-011)
  if (app.session) {
    if (!location.hash.startsWith('#/allenamento')) location.replace('#/allenamento');
    acquireWakeLock();
    const hours = (Date.now() - Date.parse(app.session.startedAt)) / 3600000;
    if (hours > 4) setTimeout(() => askLongWorkout(hours), 400);
  }
  window.addEventListener('hashchange', render);
  await render();
  startupSync();
  registerSw();
}

async function askLongWorkout(hours) {
  const s = app.session;
  if (!s) return;
  const last = s.exercises.flatMap((e) => e.sets).filter((x) => x.done && x.completata_il).map((x) => x.completata_il).sort().pop();
  const choice = await sheet({
    title: `«${s.nome}» è aperto da ${Math.floor(hours)} ore`,
    actions: [
      last && { label: `Termina all'ultima serie (${fmtTime(last)})`, value: 'finish', style: 'primary' },
      { label: 'Continua', value: 'continue' },
    ].filter(Boolean),
    cancel: null,
  });
  if (choice === 'finish' && app.session) {
    const fine = Date.parse(last);
    const { dropOpenSets } = await import('./workout/session.js');
    const done = dropOpenSets(app.session);
    await persistSession(done, { final: true, fine });
    app.session = null;
    syncNow().catch(console.error);
    go(`#/riepilogo/${done.id}`);
  }
}

async function startupSync() {
  if (!app.configured || !navigator.onLine) return;
  const r = await syncNow({ pull: { tabs: ['Routine', 'Esercizi'] } });
  if (r.ok && r.pull) {
    await applyPull(r.pull);
    if (!location.hash.startsWith('#/allenamento')) rerender();
  }
}

// Ciclo di vita: salva subito quando l'app va in background; al ritorno riprova l'invio.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushSession();
  } else {
    acquireWakeLock();
    if (app.configured) requestSync(1000);
    if (app.session) startTicker();
  }
});
window.addEventListener('pagehide', () => { flushSession(); });
window.addEventListener('online', () => { if (app.configured) requestSync(500); });

// Service worker: la nuova versione si applica solo su tocco e mai con un allenamento aperto.
function registerSw() {
  if (!('serviceWorker' in navigator)) return;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const markReady = (w) => {
      app.updateReady = true;
      window.__applyUpdate = () => {
        if (app.session) return;
        w.postMessage({ type: 'SKIP_WAITING' });
      };
      if (!app.session && (location.hash === '' || location.hash === '#/' || location.hash === '#/impostazioni')) rerender();
    };
    if (reg.waiting && navigator.serviceWorker.controller) markReady(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) markReady(w);
      });
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((e) => console.warn('Service worker non registrato', e));
}

boot();

// Per il debug dalla console (nessun dato sensibile)
window.__palestra = { app, render: rerender, finishWorkout };
