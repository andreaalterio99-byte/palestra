import { test } from 'node:test';
import assert from 'node:assert/strict';
import { e1rm, sessionsOf, seriesFor, records, niceTicks, chartGeometry, exerciseKey } from '../js/lib/stats.js';

const S = (w, n, kg, reps, tipo = 'normale', data = '') => ({ id: `${w}-${n}`, allenamento_id: w, n, kg, reps, tipo, data, esercizio: 'Panca', esercizio_id: 'panca' });
const workouts = new Map([
  ['w1', { id: 'w1', data: '2026-09-10T18:00:00.000Z', nome: 'Push' }],
  ['w2', { id: 'w2', data: '2026-11-30T18:00:00.000Z', nome: 'Push' }],
  ['w3', { id: 'w3', data: '2026-12-16T18:00:00.000Z', nome: 'Push B' }],
]);
const rows = [
  S('w2', 1, 60, 10, 'riscaldamento'), S('w2', 2, 85, 5), S('w2', 3, 80, 8),
  S('w1', 1, 70, 10), S('w1', 2, 75, 6),
  S('w3', 1, 100, 3, 'riscaldamento'), S('w3', 2, 82.5, 6), S('w3', 3, 82.5, 6),
];

test('Epley: 1 rip. = peso, valori non validi = null', () => {
  assert.equal(e1rm(100, 1), 100);
  assert.equal(e1rm(80, 8), 101.3);
  assert.equal(e1rm(80, 0), null);
  assert.equal(e1rm(null, 5), null);
});

test('sessioni ordinate per data, riscaldamenti esclusi', () => {
  const s = sessionsOf(rows, workouts);
  assert.deepEqual(s.map((x) => x.workoutId), ['w1', 'w2', 'w3']);
  const w2 = s[1];
  assert.equal(w2.maxKg, 85);
  assert.equal(w2.volume, 85 * 5 + 80 * 8);
  assert.equal(w2.bestE1rm, e1rm(80, 8));
  assert.equal(w2.workSets, 2);
  assert.equal(s[2].maxKg, 82.5, 'il riscaldamento da 100 kg non conta');
});

test('serie per metrica e intervallo', () => {
  const s = sessionsOf(rows, workouts);
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.deepEqual(seriesFor(s, 'peso', 'tutto', now).map((p) => p.v), [75, 85, 82.5]);
  assert.deepEqual(seriesFor(s, 'peso', '3m', now).map((p) => p.v), [85, 82.5]);
  assert.deepEqual(seriesFor(s, 'reps', 'tutto', now).map((p) => p.v), [10, 8, 6]);
});

test('record: peso, massimale, volumi, per ripetizioni', () => {
  const r = records(sessionsOf(rows, workouts));
  assert.equal(r.maxKg.value, 85);
  assert.equal(r.bestE1rm.value, e1rm(80, 8));
  assert.equal(r.setVolume.value, 700);
  assert.equal(r.sessionVolume.value, 1150);
  assert.equal(r.maxReps.value, 10);
  assert.deepEqual(r.byReps.map((b) => [b.reps, b.kg]), [[5, 85], [6, 82.5], [8, 80], [10, 70]]);
});

test('tacche tonde e geometria', () => {
  assert.deepEqual(niceTicks(42, 48), [42, 44, 46, 48]);
  assert.deepEqual(niceTicks(0, 1065, 4), [0, 500, 1000, 1500]);
  assert.ok(niceTicks(80, 80).length >= 2);
  const g = chartGeometry([{ t: 0, v: 42 }, { t: 10, v: 48 }], { width: 340, height: 200 });
  assert.equal(g.pts[0].x, 40);
  assert.equal(g.pts[1].x, 328);
  assert.equal(g.pts[1].y, 12);
  const one = chartGeometry([{ t: 5, v: 80 }], { width: 340, height: 200 });
  assert.equal(one.pts[0].x, 40 + 288 / 2);
});

test('chiave esercizio: id o nome per gli esercizi liberi', () => {
  assert.equal(exerciseKey({ esercizio_id: 'panca', esercizio: 'Panca' }), 'panca');
  assert.equal(exerciseKey({ esercizio_id: '', esercizio: 'Mio esercizio' }), 'nome:Mio esercizio');
});

test('assistite: meno aiuto è meglio, niente volume né massimale', () => {
  const A = [S('w2', 1, 30, 6), S('w2', 2, 20, 4)].map((x) => ({ ...x, esercizio_id: 'trazioni-assistite-macchina' }));
  const s = sessionsOf(A, workouts);
  assert.deepEqual([s[0].maxKg, s[0].volume, s[0].bestE1rm, s[0].bestSet.kg], [20, 0, null, 20]);
  const r = records(s);
  assert.deepEqual([r.maxKg.value, r.bestE1rm, r.setVolume, r.sessionVolume], [20, null, null, null]);
});
