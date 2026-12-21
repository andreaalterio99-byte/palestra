import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  newSession, makeExercise, toggleSet, setLabel, previousFor, suggestionFor, effectiveValues,
  restAfter, addSet, removeSet, setTipo, toRows, dropOpenSets, completeAll, counts, summarize,
  updateSetField, moveExercise, removeExercise, formatClock, formatDuration, formatPrev,
} from '../js/workout/session.js';
import { remaining, adjust, skip, progress } from '../js/workout/timer.js';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const panca = { id: 'panca-piana-bilanciere', nome: 'Panca piana (bilanciere)', gruppo: 'Petto' };
const croci = { id: 'croci-cavi', nome: 'Croci ai cavi', gruppo: 'Petto' };
const T0 = Date.parse('2026-12-21T18:00:00.000Z');

function base(extra = {}) {
  const ex = makeExercise(panca, id, {
    item: { serie: 3, riscaldamento: 1, recupero_s: 120, kg_target: 60, reps_min: 8, reps_max: 10 },
    prev: [{ tipo: 'riscaldamento', kg: 40, reps: 10 }, { tipo: 'normale', kg: 80, reps: 8 }, { tipo: 'normale', kg: 80, reps: 7 }],
    ...extra,
  });
  return newSession({ id: id(), nome: 'Push A', routine: 'Push A', now: T0, exercises: [ex] });
}

describe('creazione da routine', () => {
  test('riscaldamenti prima, poi serie di lavoro; recupero dalla routine', () => {
    const s = base();
    const ex = s.exercises[0];
    assert.deepEqual(ex.sets.map((x) => x.tipo), ['riscaldamento', 'normale', 'normale', 'normale']);
    assert.equal(ex.recupero_s, 120);
    assert.deepEqual(ex.target, { kg: 60, repsMin: 8, repsMax: 10 });
  });
  test('senza routine: una serie e recupero predefinito', () => {
    const ex = makeExercise(croci, id, { defaultRest: 75 });
    assert.equal(ex.sets.length, 1);
    assert.equal(ex.recupero_s, 75);
    assert.equal(ex.target, null);
  });
  test('routine con serie = 0 e riscaldamento = 0: almeno una serie', () => {
    assert.equal(makeExercise(croci, id, { item: { serie: 0 } }).sets.length, 1);
  });
});

describe('etichette, precedente, valori proposti', () => {
  test('R non conta nella numerazione; D e C mostrano la lettera', () => {
    let s = base();
    const ex = s.exercises[0];
    s = setTipo(s, ex.key, ex.sets[3].id, 'drop');
    const e2 = s.exercises[0];
    assert.deepEqual(e2.sets.map((_, i) => setLabel(e2, i)), ['R', '1', '2', 'D']);
  });
  test('precedente = n-esima serie dello stesso tipo', () => {
    const ex = base().exercises[0];
    assert.deepEqual(previousFor(ex, 0), { tipo: 'riscaldamento', kg: 40, reps: 10 });
    assert.deepEqual(previousFor(ex, 2), { tipo: 'normale', kg: 80, reps: 7 });
    assert.equal(previousFor(ex, 3), null);
    assert.equal(formatPrev(previousFor(ex, 1)), '80 × 8');
    assert.equal(formatPrev(null), '—');
  });
  test('proposta: precedente, poi target della routine (non per i riscaldamenti)', () => {
    const ex = base().exercises[0];
    assert.equal(suggestionFor(ex, 1).from, 'prev');
    assert.deepEqual(suggestionFor(ex, 3), { kg: 60, reps: 8, from: 'target' });
    const noPrev = makeExercise(panca, id, { item: { serie: 1, riscaldamento: 1, kg_target: 60, reps_min: 8 } });
    assert.equal(suggestionFor(noPrev, 0).from, null);
  });
  test('valori digitati vincono; virgola accettata; reps intere', () => {
    let s = base();
    const ex = s.exercises[0];
    s = updateSetField(s, ex.key, ex.sets[1].id, 'kg', '82,5');
    assert.deepEqual(effectiveValues(s.exercises[0], 1), { kg: 82.5, reps: 8, error: null });
    s = updateSetField(s, ex.key, ex.sets[1].id, 'reps', '8.5');
    assert.equal(effectiveValues(s.exercises[0], 1).error, 'reps');
    s = updateSetField(s, ex.key, ex.sets[1].id, 'reps', '6');
    s = updateSetField(s, ex.key, ex.sets[1].id, 'kg', '8..5');
    assert.equal(effectiveValues(s.exercises[0], 1).error, 'kg');
  });
});

describe('spunta e recupero', () => {
  test('1 tocco accetta i valori proposti e avvia il recupero', () => {
    const s = base();
    const ex = s.exercises[0];
    const r = toggleSet(s, ex.key, ex.sets[1].id, T0 + 60000);
    assert.equal(r.error, undefined);
    const set = r.session.exercises[0].sets[1];
    assert.equal(set.done, true);
    assert.equal(set.kg, '80');
    assert.equal(set.reps, '8');
    assert.equal(set.completata_il, new Date(T0 + 60000).toISOString());
    assert.equal(r.rest, 120);
    assert.equal(r.session.restEndsAt, T0 + 60000 + 120000);
    assert.equal(s.exercises[0].sets[1].done, false, 'la sessione originale non cambia');
  });
  test('senza reps né proposta: errore, nessuna modifica', () => {
    const s = newSession({ id: id(), nome: 'x', now: T0, exercises: [makeExercise(croci, id)] });
    const ex = s.exercises[0];
    const r = toggleSet(s, ex.key, ex.sets[0].id, T0);
    assert.equal(r.error, 'Inserisci le ripetizioni');
    assert.equal(r.session, s);
  });
  test('togliere la spunta ferma il recupero partito da quella serie', () => {
    const s = base();
    const ex = s.exercises[0];
    const a = toggleSet(s, ex.key, ex.sets[1].id, T0).session;
    const b = toggleSet(a, ex.key, ex.sets[1].id, T0 + 1000);
    assert.equal(b.session.exercises[0].sets[1].done, false);
    assert.equal(b.session.restEndsAt, null);
  });
  test('nessun recupero se la serie successiva è un drop', () => {
    let s = base();
    const ex = s.exercises[0];
    s = setTipo(s, ex.key, ex.sets[3].id, 'drop');
    assert.equal(restAfter(s, ex.key, 2), 0);
    assert.equal(restAfter(s, ex.key, 3), 120);
  });
  test('superserie: recupero solo dopo l\'ultimo esercizio del giro', () => {
    const a = makeExercise(panca, id, { item: { serie: 3, superserie: 'a', recupero_s: 90 } });
    const b = makeExercise(croci, id, { item: { serie: 3, superserie: 'A', recupero_s: 60 } });
    const s = newSession({ id: id(), nome: 'x', now: T0, exercises: [a, b] });
    assert.equal(a.superserie, 'A');
    assert.equal(restAfter(s, a.key, 0), 0);
    assert.equal(restAfter(s, b.key, 0), 60);
  });
});

describe('modifiche durante l\'allenamento', () => {
  test('aggiungi serie copia tipo e valori dell\'ultima', () => {
    let s = base();
    const ex = s.exercises[0];
    s = updateSetField(s, ex.key, ex.sets[3].id, 'kg', '70');
    s = addSet(s, ex.key, id);
    const last = s.exercises[0].sets.at(-1);
    assert.equal(last.tipo, 'normale');
    assert.equal(last.kg, '70');
    assert.equal(last.done, false);
  });
  test('elimina serie, sposta e rimuovi esercizio', () => {
    let s = base();
    s = { ...s, exercises: [...s.exercises, makeExercise(croci, id)] };
    const [e1, e2] = s.exercises;
    s = removeSet(s, e1.key, e1.sets[0].id);
    assert.equal(s.exercises[0].sets.length, 3);
    s = moveExercise(s, e2.key, -1);
    assert.equal(s.exercises[0].nome, croci.nome);
    s = removeExercise(s, e2.key);
    assert.deepEqual(s.exercises.map((e) => e.nome), [panca.nome]);
  });
});

describe('righe per il foglio', () => {
  test('solo serie completate, n progressivo, tipi numerici corretti', () => {
    let s = base();
    const ex = s.exercises[0];
    s = toggleSet(s, ex.key, ex.sets[0].id, T0 + 1000).session;
    s = toggleSet(s, ex.key, ex.sets[2].id, T0 + 2000).session;
    const { workout, sets } = toRows(s);
    assert.equal(workout.id, s.id);
    assert.equal(workout.fine, null);
    assert.equal(workout.durata_min, null);
    assert.equal(sets.length, 2);
    assert.deepEqual(sets.map((x) => [x.n, x.tipo, x.kg, x.reps, x.ordine]), [[1, 'riscaldamento', 40, 10, 1], [2, 'normale', 80, 7, 1]]);
    assert.equal(sets[0].allenamento_id, s.id);
    assert.equal(sets[0].data, s.startedAt);
    assert.equal(sets[0].esercizio_id, panca.id);
    assert.equal(sets[0].rpe, null);
  });
  test('fine e durata a Termina', () => {
    const { workout } = toRows(base(), { fine: T0 + 61 * 60000 });
    assert.equal(workout.durata_min, 61);
    assert.equal(workout.fine, new Date(T0 + 61 * 60000).toISOString());
  });
  test('corpo libero: kg null', () => {
    const ex = makeExercise({ id: 'trazioni', nome: 'Trazioni', tipo_misura: 'corpo_libero' }, id);
    let s = newSession({ id: id(), nome: 'x', now: T0, exercises: [ex] });
    s = updateSetField(s, ex.key, ex.sets[0].id, 'reps', '10');
    s = toggleSet(s, ex.key, ex.sets[0].id, T0).session;
    assert.equal(toRows(s).sets[0].kg, null);
  });
  test('dropOpenSets, completeAll, counts', () => {
    let s = base();
    const ex = s.exercises[0];
    s = toggleSet(s, ex.key, ex.sets[1].id, T0).session;
    assert.deepEqual(counts(s), { done: 1, open: 3 });
    assert.equal(dropOpenSets(s).exercises[0].sets.length, 1);
    const all = completeAll(s, T0);
    assert.deepEqual(counts(all), { done: 4, open: 0 });
    assert.equal(all.restEndsAt, null);
  });
  test('riepilogo: volume senza riscaldamenti, serie migliore', () => {
    let s = base();
    const ex = s.exercises[0];
    for (const x of ex.sets) s = toggleSet(s, ex.key, x.id, T0).session;
    const { workout, sets } = toRows(s, { fine: T0 + 45 * 60000 });
    const sum = summarize(workout, sets);
    assert.equal(sum.durata_min, 45);
    assert.equal(sum.serie, 4);
    assert.equal(sum.volume, 80 * 8 + 80 * 7 + 60 * 8);
    assert.equal(sum.esercizi[0].best.kg, 80);
  });
});

describe('timer e formati', () => {
  test('residuo dal timestamp, ±15, salta, avanzamento', () => {
    const s = { restEndsAt: T0 + 90000, restTotal: 90 };
    assert.equal(remaining(s.restEndsAt, T0), 90);
    assert.equal(remaining(s.restEndsAt, T0 + 89500), 1);
    assert.equal(remaining(s.restEndsAt, T0 + 200000), 0);
    assert.equal(remaining(null, T0), 0);
    assert.equal(adjust(s, 15, T0).restEndsAt, T0 + 105000);
    assert.equal(adjust(s, 15, T0).restTotal, 105);
    assert.equal(adjust({ restEndsAt: T0 + 10000, restTotal: 90 }, -15, T0).restEndsAt, null);
    assert.equal(adjust({ restEndsAt: null, restTotal: 0 }, 15, T0).restEndsAt, T0 + 15000);
    assert.equal(skip(s).restEndsAt, null);
    assert.equal(progress(s, T0 + 45000), 0.5);
  });
  test('formati', () => {
    assert.equal(formatClock(42), '0:42');
    assert.equal(formatClock(725), '12:05');
    assert.equal(formatClock(3753), '1:02:33');
    assert.equal(formatDuration(65), '1 h 05 min');
    assert.equal(formatDuration(42), '42 min');
  });
});
