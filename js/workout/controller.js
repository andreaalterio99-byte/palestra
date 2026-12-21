// Controllo dell'allenamento in corso: applica le funzioni pure di session.js, salva in IndexedDB,
// gestisce timer, Wake Lock e suono. Nessuna azione aspetta la rete.

import { app, rerender, go } from '../state.js';
import * as S from './session.js';
import { remaining } from './timer.js';
import { persistSession, saveActive, discardSession, previousSets } from '../store.js';
import { requestSync, syncNow } from '../sync/engine.js';
import { uuid } from '../lib/config.js';

const newId = () => uuid();
let saveTimer = null;

/** Applica una modifica alla sessione e la salva. mode: 'now' (righe + sessione) | 'soft' (solo sessione, con debounce). */
export async function mutate(fn, { mode = 'now', render = true } = {}) {
  const next = fn(app.session);
  if (!next || next === app.session) return false;
  app.session = next;
  if (mode === 'now') {
    clearTimeout(saveTimer);
    if (render) rerender();
    try {
      const r = await persistSession(app.session);
      if (r.changed) requestSync(4000);
    } catch (e) {
      console.error(e);
      alert(`Salvataggio sul telefono non riuscito: ${e.message || e}`);
    }
  } else {
    clearTimeout(saveTimer);
    // valori digitati: se la serie è già completata servono anche le righe
    saveTimer = setTimeout(() => {
      persistSession(app.session).then((r) => { if (r.changed) requestSync(4000); }).catch(console.error);
    }, 400);
    if (render) rerender();
  }
  return true;
}

/** Salvataggio immediato (visibilitychange: hidden, pagehide). */
export function flushSession() {
  clearTimeout(saveTimer);
  if (app.session) return saveActive(app.session).then(() => persistSession(app.session)).catch(console.error);
  return Promise.resolve();
}

async function exerciseFor(ex, item, workoutId) {
  const prev = await previousSets(ex, workoutId).catch(() => []);
  return S.makeExercise(ex, newId, { item, prev, defaultRest: app.settings.defaultRest });
}

export async function startWorkout(routine = null, fromWorkout = null) {
  if (app.session) { go('#/allenamento'); return; }
  unlockAudio();
  const id = newId();
  const exercises = [];
  if (routine) {
    for (const it of routine.items) {
      const ex = app.library.find((e) => e.id === it.esercizio_id) || { id: '', nome: it.esercizio, gruppo: it.gruppo, tipo_misura: it.tipo_misura };
      exercises.push(await exerciseFor(ex, it, id));
    }
  } else if (fromWorkout) {
    // "Ripeti": stessi esercizi e stesso numero di serie per tipo
    const groups = new Map();
    for (const s of [...fromWorkout.sets].sort((a, b) => a.ordine - b.ordine || a.n - b.n)) {
      const k = `${s.ordine}|${s.esercizio}`;
      if (!groups.has(k)) groups.set(k, { s, warm: 0, work: 0, superserie: s.superserie });
      const g = groups.get(k);
      if (s.tipo === 'riscaldamento') g.warm++; else g.work++;
    }
    for (const g of groups.values()) {
      const ex = app.library.find((e) => e.id === g.s.esercizio_id) || { id: g.s.esercizio_id || '', nome: g.s.esercizio };
      exercises.push(await exerciseFor(ex, { serie: g.work, riscaldamento: g.warm, superserie: g.superserie }, id));
    }
  }
  const nome = routine ? routine.nome : fromWorkout ? fromWorkout.workout.nome : 'Allenamento';
  app.session = S.newSession({ id, nome, routine: routine ? routine.nome : fromWorkout?.workout.routine || '', exercises });
  await persistSession(app.session);
  go('#/allenamento');
  acquireWakeLock();
}

export async function addExercisesToSession(list) {
  const added = [];
  for (const ex of list) added.push(await exerciseFor(ex, null, app.session.id));
  await mutate((s) => S.addExercises(s, added));
}

export function toggle(exKey, setId) {
  unlockAudio();
  const r = S.toggleSet(app.session, exKey, setId, Date.now(), app.settings.defaultRest);
  if (r.error) return r;
  mutate(() => r.session);
  return r;
}

/**
 * Termina: righe definitive (fine, durata), sessione chiusa, invio immediato.
 * @returns id dell'allenamento salvato (o null se scartato)
 */
export async function finishWorkout(session) {
  const s = S.dropOpenSets(session);
  if (!s.exercises.length) {
    await discardSession(session);
    app.session = null;
    releaseWakeLock();
    requestSync(500);
    return null;
  }
  await persistSession(s, { final: true, fine: Date.now() });
  app.session = null;
  releaseWakeLock();
  syncNow().catch(console.error);
  return s.id;
}

export async function discardWorkout() {
  if (!app.session) return;
  await discardSession(app.session);
  app.session = null;
  releaseWakeLock();
  requestSync(500);
}

// ---------------------------------------------------------------------------
// Timer: un solo intervallo che aggiorna i nodi [data-rest] e [data-clock] senza ridisegnare.
// ---------------------------------------------------------------------------
let tickTimer = null;
let alerted = null;

export function startTicker() {
  stopTicker();
  tick();
  tickTimer = setInterval(tick, 250);
}
export function stopTicker() { clearInterval(tickTimer); tickTimer = null; }

function tick() {
  const s = app.session;
  if (!s) return;
  const now = Date.now();
  document.querySelectorAll('[data-clock]').forEach((el) => {
    el.textContent = S.formatClock((now - Date.parse(s.startedAt)) / 1000);
  });
  const bar = document.querySelector('.restbar');
  if (s.restEndsAt != null) {
    const left = remaining(s.restEndsAt, now);
    if (bar) {
      bar.querySelector('.time').textContent = S.formatClock(left);
      const track = bar.querySelector('.track');
      if (track && s.restTotal) track.style.width = `${Math.min(100, (1 - Math.max(0, s.restEndsAt - now) / 1000 / s.restTotal) * 100)}%`;
    }
    document.querySelectorAll('[data-rest]').forEach((el) => { el.textContent = `Recupero ${S.formatClock(left)}`; });
    if (left === 0 && alerted !== s.restEndsAt) {
      alerted = s.restEndsAt;
      const late = now - s.restEndsAt > 5000; // finito mentre l'app era chiusa: niente suono
      if (!late && document.visibilityState === 'visible') {
        if (app.settings.sound) beep();
        if (bar) { bar.classList.add('finished', 'flash'); bar.querySelector('.lbl').textContent = 'Recupero finito'; }
      }
      setTimeout(() => {
        if (app.session && app.session.restEndsAt === alerted) mutate((x) => ({ ...x, restEndsAt: null, restFromSet: null }), { mode: 'soft' });
      }, late ? 0 : 2500);
    }
  }
}

// ---------------------------------------------------------------------------
// Wake Lock (iOS ≥ 18.4 anche in standalone) e suono (Web Audio, sbloccato da un tocco)
// ---------------------------------------------------------------------------
let wakeLock = null;
export const wakeLockSupported = () => 'wakeLock' in navigator;

export async function acquireWakeLock() {
  if (!app.session || !wakeLockSupported() || document.visibilityState !== 'visible') return;
  try {
    if (wakeLock && !wakeLock.released) return;
    wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) {
    console.warn('Wake Lock non disponibile', e);
  }
}
export function releaseWakeLock() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

let audioCtx = null;
export function unlockAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* nessun audio */ }
}
export function beep() {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [0, 0.25, 0.5].forEach((d, i) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = i === 2 ? 1175 : 880;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.4, t0 + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + d);
    o.stop(t0 + d + 0.2);
  });
}
