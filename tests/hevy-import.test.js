import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convert, parseCsv, parseDate } from '../tools/hevy_import.mjs';
import { createGas } from './helpers/gas-mock.js';

const lib = JSON.parse(readFileSync(new URL('../data/esercizi.json', import.meta.url))).exercises;
// Dati inventati, stesso formato dell'esportazione di Hevy.
const CSV = `"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"
"A","10 lug 2026, 18:00","10 lug 2026, 19:05","","Panca Piana (Bilanciere)",,"nota ""x"", ok\\nseconda",0,"warmup",20,10,,,
"A","10 lug 2026, 18:00","10 lug 2026, 19:05","","Panca Piana (Bilanciere)",,"nota ""x"", ok\\nseconda",1,"failure",42.5,8,,,
"A","10 lug 2026, 18:00","10 lug 2026, 19:05","","Esercizio Strano",0,"",0,"normal",,12,,,
"A","10 lug 2026, 18:00","10 lug 2026, 19:05","","Panca Piana (Bilanciere)",0,"",0,"normal",30,12,,,
`;

test('date: ora solare e legale italiana', () => {
  assert.equal(parseDate('10 lug 2026, 18:00'), '2026-07-10T16:00:00.000Z');
  assert.equal(parseDate('19 dic 2026, 18:25'), '2026-12-19T17:25:00.000Z');
  assert.throws(() => parseDate('10 Jul 2026, 18:00'));
});
test('conversione: tipi, kg, note, superserie, esercizi non abbinati', () => {
  const { backup: b, unmatched } = convert(CSV, lib);
  assert.equal(parseCsv(CSV).length, 4);
  assert.equal(b.workouts[0].durata_min, 65);
  assert.deepEqual(b.sets.map((s) => [s.esercizio_id, s.ordine, s.n, s.tipo, s.kg, s.reps, s.superserie]), [
    ['panca-piana-bilanciere', 1, 1, 'riscaldamento', 20, 10, ''], ['panca-piana-bilanciere', 1, 2, 'cedimento', 42.5, 8, ''],
    ['', 2, 1, 'normale', null, 12, 'A'], ['panca-piana-bilanciere', 3, 1, 'normale', 30, 12, 'A']]);
  assert.equal(b.sets[0].note, 'nota "x", ok\nseconda');
  assert.equal(b.sets[1].note, '');
  assert.deepEqual(unmatched, ['Esercizio Strano']);
});
test('push-down: corda solo nei giorni indicati; id invariati', () => {
  const csv = CSV.replaceAll('Esercizio Strano', 'Pushdown Tricipiti');
  const a = convert(csv, lib).backup.sets[2]; const b = convert(csv, lib, { ropeDates: ['10 lug 2026'] }).backup.sets[2];
  assert.deepEqual([a.esercizio_id, b.esercizio_id], ['push-down-ai-cavi-barra', 'push-down-ai-cavi-corda']);
  assert.equal(a.id, b.id);
});
test('id stabili e unici; il server del foglio accetta le righe senza duplicati', () => {
  const { backup: b } = convert(CSV, lib);
  assert.deepEqual(convert(CSV, lib).backup.sets.map((s) => s.id), b.sets.map((s) => s.id));
  assert.equal(new Set(b.sets.map((s) => s.id)).size, 4);
  const g = createGas(); g.call('setup');
  for (const rev of [1, 2]) {
    const ops = [{ opId: b.workouts[0].id, type: 'saveWorkout', workout: { ...b.workouts[0], rev_app: rev }, sets: b.sets, deletedSetIds: [] }];
    const r = JSON.parse(g.call('doPost', { postData: { contents: JSON.stringify({ v: 1, token: g.props.TOKEN, reqId: 'r', ops }) } }).text);
    assert.equal(r.results[0].ok, true, JSON.stringify(r));
  }
  assert.equal(g.ss.getSheetByName('Serie').getLastRow() - 1, 4);
});
