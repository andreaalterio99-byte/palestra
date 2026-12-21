// Allenamento in corso: logica pura (nessun DOM, nessun IndexedDB). Testata in tests/session.test.js.
//
// La sessione è l'unica fonte di verità durante l'allenamento. Viene salvata intera in
// meta.active a ogni tocco; le righe per il foglio (Allenamenti/Serie) si ricavano con toRows().
//
// session = {
//   id, nome, routine, startedAt (ISO),
//   restEndsAt (ms|null), restTotal (s), restFromSet (id|null),
//   exercises: [{
//     key, esercizio_id, nome, gruppo, tipo_misura, superserie, recupero_s, note,
//     target: {kg, repsMin, repsMax} | null,
//     prev: [{tipo, kg, reps}],            // ultima sessione dello stesso esercizio
//     sets: [{id, tipo, kg: 'testo', reps: 'testo', done, completata_il}]
//   }]
// }

import { parseNumber, formatKg } from '../lib/number.js';

export const DEFAULT_REST = 90;
export const TIPI = ['normale', 'riscaldamento', 'drop', 'cedimento'];
export const TIPO_LETTER = { riscaldamento: 'R', drop: 'D', cedimento: 'C' };
export const TIPO_LABEL = { normale: 'Normale', riscaldamento: 'Riscaldamento', drop: 'Drop set', cedimento: 'Cedimento' };

const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

export function newSession({ id, nome, routine = '', now = Date.now(), exercises = [] }) {
  return {
    id,
    nome: nome || 'Allenamento',
    routine,
    startedAt: new Date(now).toISOString(),
    restEndsAt: null,
    restTotal: 0,
    restFromSet: null,
    exercises,
  };
}

/** Esercizio nella sessione. `item` può venire da una routine (serie, riscaldamento, recupero...). */
export function makeExercise(ex, newId, { item = null, prev = [], defaultRest = DEFAULT_REST } = {}) {
  const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const warm = item ? clampInt(item.riscaldamento, 0, 10) : 0;
  let work = item ? clampInt(item.serie, 0, 20) : 1;
  if (warm + work === 0) work = 1;
  const sets = [];
  for (let i = 0; i < warm; i++) sets.push(blankSet(newId(), 'riscaldamento'));
  for (let i = 0; i < work; i++) sets.push(blankSet(newId(), 'normale'));
  const target = item && (item.kg_target != null || item.reps_min != null || item.reps_max != null)
    ? { kg: num(item.kg_target), repsMin: num(item.reps_min), repsMax: num(item.reps_max) }
    : null;
  return {
    key: newId(),
    esercizio_id: ex.id || '',
    nome: ex.nome,
    gruppo: ex.gruppo || '',
    tipo_misura: ex.tipo_misura || 'peso_reps',
    superserie: String(item?.superserie || '').trim().toUpperCase().slice(0, 3),
    recupero_s: num(item?.recupero_s) ?? defaultRest,
    note: item?.note ? String(item.note) : '',
    unknown: !!item?.unknown,
    target,
    prev: prev.map((p) => ({ tipo: p.tipo || 'normale', kg: num(p.kg), reps: num(p.reps) })),
    sets,
  };
}

function num(v) {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : parseNumber(v);
  return n == null ? null : n;
}

export function blankSet(id, tipo = 'normale', kg = '', reps = '') {
  return { id, tipo, kg, reps, done: false, completata_il: null };
}

const findEx = (s, key) => s.exercises.find((e) => e.key === key);

/** Etichetta della serie: R/D/C per i tipi speciali, numero progressivo (riscaldamenti esclusi) per le normali. */
export function setLabel(exercise, index) {
  const set = exercise.sets[index];
  if (TIPO_LETTER[set.tipo]) return TIPO_LETTER[set.tipo];
  let n = 0;
  for (let i = 0; i <= index; i++) if (exercise.sets[i].tipo !== 'riscaldamento') n++;
  return String(n);
}

/** Valori della volta precedente per la serie in posizione `index` (n-esima dello stesso tipo). */
export function previousFor(exercise, index) {
  const set = exercise.sets[index];
  let k = 0;
  for (let i = 0; i < index; i++) if (exercise.sets[i].tipo === set.tipo) k++;
  const same = exercise.prev.filter((p) => p.tipo === set.tipo);
  return same[k] || null;
}

/** Valori proposti (placeholder): precedente → target della routine → niente. */
export function suggestionFor(exercise, index) {
  const p = previousFor(exercise, index);
  if (p && (p.kg != null || p.reps != null)) return { kg: p.kg, reps: p.reps, from: 'prev' };
  const set = exercise.sets[index];
  if (exercise.target && set.tipo !== 'riscaldamento') {
    return { kg: exercise.target.kg, reps: exercise.target.repsMin ?? exercise.target.repsMax, from: 'target' };
  }
  return { kg: null, reps: null, from: null };
}

export function formatPrev(p) {
  if (!p) return '—';
  if (p.kg != null && p.reps != null) return `${formatKg(p.kg)} × ${p.reps}`;
  if (p.reps != null) return `${p.reps} rip.`;
  if (p.kg != null) return `${formatKg(p.kg)} kg`;
  return '—';
}

/**
 * Valori effettivi di una serie: testo digitato oppure, se vuoto, il valore proposto.
 * @returns {{kg:number|null, reps:number|null, error:null|'kg'|'reps', msg?:string}}
 */
export function effectiveValues(exercise, index) {
  const set = exercise.sets[index];
  const sug = suggestionFor(exercise, index);
  const kgText = String(set.kg ?? '').trim();
  const repsText = String(set.reps ?? '').trim();
  let kg = kgText ? parseNumber(kgText) : sug.kg;
  let reps = repsText ? parseNumber(repsText) : sug.reps;
  if (kgText && (kg == null || kg < 0 || kg > 1000)) return { kg: null, reps: null, error: 'kg', msg: 'Peso non valido' };
  if (repsText && (reps == null || !Number.isInteger(reps) || reps < 0 || reps > 1000)) {
    return { kg: null, reps: null, error: 'reps', msg: 'Ripetizioni non valide' };
  }
  if (reps == null) return { kg: null, reps: null, error: 'reps', msg: 'Inserisci le ripetizioni' };
  if (kg != null) kg = Math.round(kg * 100) / 100;
  return { kg: kg ?? null, reps, error: null };
}

/** Il recupero dopo questa serie: 0 se l'esercizio è in mezzo a un giro di superserie o se segue un drop. */
export function restAfter(session, exKey, setIndex, defaultRest = DEFAULT_REST) {
  const i = session.exercises.findIndex((e) => e.key === exKey);
  const ex = session.exercises[i];
  if (!ex) return 0;
  const next = ex.sets[setIndex + 1];
  if (next && next.tipo === 'drop') return 0;
  if (ex.superserie) {
    const after = session.exercises[i + 1];
    if (after && after.superserie === ex.superserie) return 0;
  }
  const r = ex.recupero_s ?? defaultRest;
  return Math.max(0, Math.min(3600, r));
}

/**
 * Spunta / togli spunta. Restituisce una nuova sessione.
 * @returns {{session, rest:number, error?:string, field?:string}}
 */
export function toggleSet(session, exKey, setId, now = Date.now(), defaultRest = DEFAULT_REST) {
  const s = clone(session);
  const ex = findEx(s, exKey);
  const idx = ex ? ex.sets.findIndex((x) => x.id === setId) : -1;
  if (idx < 0) return { session, rest: 0, error: 'Serie non trovata' };
  const set = ex.sets[idx];
  if (set.done) {
    set.done = false;
    set.completata_il = null;
    if (s.restFromSet === setId) { s.restEndsAt = null; s.restFromSet = null; }
    return { session: s, rest: 0 };
  }
  const v = effectiveValues(ex, idx);
  if (v.error) return { session, rest: 0, error: v.msg, field: v.error };
  set.kg = v.kg == null ? '' : formatKg(v.kg);
  set.reps = String(v.reps);
  set.done = true;
  set.completata_il = new Date(now).toISOString();
  const rest = restAfter(s, exKey, idx, defaultRest);
  if (rest > 0) {
    s.restEndsAt = now + rest * 1000;
    s.restTotal = rest;
    s.restFromSet = setId;
  }
  return { session: s, rest };
}

export function updateSetField(session, exKey, setId, field, value) {
  const s = clone(session);
  const set = findEx(s, exKey)?.sets.find((x) => x.id === setId);
  if (set && (field === 'kg' || field === 'reps')) set[field] = String(value ?? '').slice(0, 12);
  return s;
}

export function setTipo(session, exKey, setId, tipo) {
  if (!TIPI.includes(tipo)) return session;
  const s = clone(session);
  const set = findEx(s, exKey)?.sets.find((x) => x.id === setId);
  if (set) set.tipo = tipo;
  return s;
}

/** Nuova serie in coda: copia tipo e valori dell'ultima (non completata). */
export function addSet(session, exKey, newId) {
  const s = clone(session);
  const ex = findEx(s, exKey);
  if (!ex) return s;
  const last = ex.sets[ex.sets.length - 1];
  const tipo = last && last.tipo !== 'riscaldamento' ? last.tipo : 'normale';
  ex.sets.push(blankSet(newId(), tipo, last && last.tipo !== 'riscaldamento' ? last.kg : '', last && last.tipo !== 'riscaldamento' ? last.reps : ''));
  return s;
}

export function removeSet(session, exKey, setId) {
  const s = clone(session);
  const ex = findEx(s, exKey);
  if (!ex) return s;
  ex.sets = ex.sets.filter((x) => x.id !== setId);
  if (s.restFromSet === setId) { s.restEndsAt = null; s.restFromSet = null; }
  return s;
}

export function addExercises(session, exercises) {
  const s = clone(session);
  s.exercises.push(...exercises);
  return s;
}

export function removeExercise(session, exKey) {
  const s = clone(session);
  const ex = findEx(s, exKey);
  s.exercises = s.exercises.filter((e) => e.key !== exKey);
  if (ex && ex.sets.some((x) => x.id === s.restFromSet)) { s.restEndsAt = null; s.restFromSet = null; }
  return s;
}

export function moveExercise(session, exKey, delta) {
  const s = clone(session);
  const i = s.exercises.findIndex((e) => e.key === exKey);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= s.exercises.length) return s;
  const [e] = s.exercises.splice(i, 1);
  s.exercises.splice(j, 0, e);
  return s;
}

export function setRest(session, exKey, seconds) {
  const s = clone(session);
  const ex = findEx(s, exKey);
  if (ex) ex.recupero_s = Math.max(0, Math.min(3600, Math.round(seconds)));
  return s;
}

/** Serie completate e non. */
export function counts(session) {
  let done = 0;
  let open = 0;
  for (const e of session.exercises) for (const x of e.sets) x.done ? done++ : open++;
  return { done, open };
}

/** Segna come completate tutte le serie con valori validi; le altre restano aperte. */
export function completeAll(session, now = Date.now()) {
  let s = session;
  for (const e of session.exercises) {
    for (const x of e.sets) {
      if (x.done) continue;
      const r = toggleSet(s, e.key, x.id, now);
      if (!r.error) s = r.session;
    }
  }
  return { ...s, restEndsAt: null, restFromSet: null };
}

/** Toglie le serie non completate e gli esercizi rimasti vuoti (prima di Termina). */
export function dropOpenSets(session) {
  const s = clone(session);
  for (const e of s.exercises) e.sets = e.sets.filter((x) => x.done);
  s.exercises = s.exercises.filter((e) => e.sets.length);
  return s;
}

const isoOrNull = (ms) => (ms == null ? null : new Date(ms).toISOString());

/**
 * Righe per il foglio. Solo le serie completate diventano righe di `Serie`.
 * `fine` (ms) chiude l'allenamento: imposta fine e durata.
 */
export function toRows(session, { fine = null } = {}) {
  const startMs = Date.parse(session.startedAt);
  const workout = {
    id: session.id,
    data: session.startedAt,
    nome: session.nome,
    routine: session.routine || '',
    durata_min: fine == null ? null : Math.max(0, Math.min(1440, Math.round((fine - startMs) / 60000))),
    note: '',
    fine: isoOrNull(fine),
  };
  const sets = [];
  session.exercises.forEach((e, i) => {
    let n = 0;
    for (const x of e.sets) {
      if (!x.done) continue;
      n++;
      const kg = parseNumber(x.kg);
      const reps = parseNumber(x.reps);
      sets.push({
        id: x.id,
        allenamento_id: session.id,
        data: session.startedAt,
        allenamento: session.nome,
        ordine: i + 1,
        esercizio: e.nome,
        esercizio_id: e.esercizio_id || '',
        n,
        tipo: x.tipo,
        kg: kg == null ? null : kg,
        reps: reps == null ? null : Math.round(reps),
        rpe: null,
        superserie: e.superserie || '',
        note: '',
        completata_il: x.completata_il,
      });
    }
  });
  return { workout, sets };
}

/** Riepilogo per S6 e per lo storico (da righe Serie). Volume: kg × reps, riscaldamenti esclusi. */
export function summarize(workout, sets) {
  const byEx = new Map();
  let volume = 0;
  for (const s of [...sets].sort((a, b) => a.ordine - b.ordine || a.n - b.n)) {
    const key = `${s.ordine}|${s.esercizio}`;
    if (!byEx.has(key)) byEx.set(key, { esercizio: s.esercizio, esercizio_id: s.esercizio_id, superserie: s.superserie, sets: [], best: null });
    const e = byEx.get(key);
    e.sets.push(s);
    if (s.tipo !== 'riscaldamento' && s.kg != null && s.reps != null) volume += s.kg * s.reps;
    if (s.tipo !== 'riscaldamento' && (!e.best || (s.kg ?? 0) > (e.best.kg ?? 0) || ((s.kg ?? 0) === (e.best.kg ?? 0) && (s.reps ?? 0) > (e.best.reps ?? 0)))) e.best = s;
  }
  let durata = workout.durata_min;
  if (durata == null && workout.fine) durata = Math.round((Date.parse(workout.fine) - Date.parse(workout.data)) / 60000);
  return { durata_min: durata, serie: sets.length, volume: Math.round(volume * 10) / 10, esercizi: [...byEx.values()] };
}

/** Valori della volta precedente da righe Serie di un allenamento passato (ordinate per n). */
export function prevFromRows(rows) {
  return [...rows].sort((a, b) => a.n - b.n).map((r) => ({ tipo: r.tipo || 'normale', kg: r.kg ?? null, reps: r.reps ?? null }));
}

/** Durata leggibile: 1 h 05 min · 42 min. */
export function formatDuration(min) {
  if (min == null || !Number.isFinite(min)) return '';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** Cronometro: 0:42 · 12:05 · 1:02:33 */
export function formatClock(totalSec) {
  const t = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
