import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPersist } from '../js/workout/persist.js';

const W = { id: 'w', data: '2026-12-21T18:00:00.000Z', nome: 'Push', routine: '', durata_min: null, note: '', fine: null };
const S = (id, extra = {}) => ({ id, allenamento_id: 'w', data: W.data, allenamento: 'Push', ordine: 1, esercizio: 'Panca', esercizio_id: 'p', n: 1, tipo: 'normale', kg: 80, reps: 8, rpe: null, superserie: '', note: '', completata_il: '2026-12-21T18:01:00.000Z', ...extra });

test('nessuna serie completata e nessuna riga salvata: non scrive niente', () => {
  const p = planPersist({ rows: { workout: W, sets: [] }, existingSets: [], seq: 5 });
  assert.equal(p.changed, false);
  assert.equal(p.seq, 5);
  assert.equal(p.putWorkout, undefined);
});

test('prima serie: allenamento e serie dirty con seq+1', () => {
  const p = planPersist({ rows: { workout: W, sets: [S('a')] }, existingSets: [], seq: 5, now: 1000 });
  assert.equal(p.changed, true);
  assert.equal(p.seq, 6);
  assert.equal(p.putWorkout._dirty, 1);
  assert.equal(p.putWorkout._seq, 6);
  assert.equal(p.putSets[0]._dirtyAt, 1000);
});

test('righe identiche già confermate non tornano dirty', () => {
  const saved = [{ ...S('a'), _dirty: 0, _seq: 6 }];
  const p = planPersist({ rows: { workout: W, sets: [S('a')] }, existingWorkout: { ...W, _dirty: 0 }, existingSets: saved, seq: 9 });
  assert.equal(p.changed, false);
});

test('valore cambiato: solo quella riga; _dirtyAt conservato se era già dirty', () => {
  const saved = [{ ...S('a'), _dirty: 1, _seq: 6, _dirtyAt: 500 }, { ...S('b', { n: 2 }), _dirty: 0 }];
  const p = planPersist({ rows: { workout: W, sets: [S('a', { kg: 82.5 }), S('b', { n: 2 })] }, existingWorkout: { ...W, _dirty: 0 }, existingSets: saved, seq: 9, now: 2000 });
  assert.deepEqual(p.putSets.map((s) => [s.id, s.kg, s._seq, s._dirtyAt]), [['a', 82.5, 10, 500]]);
  assert.equal(p.putWorkout, undefined);
});

test('spunta tolta: cancella la riga e crea il tombstone', () => {
  const saved = [{ ...S('a'), _dirty: 0 }];
  const p = planPersist({ rows: { workout: W, sets: [] }, existingWorkout: { ...W, _dirty: 0 }, existingSets: saved, seq: 3 });
  assert.deepEqual(p.deleteSets, ['a']);
  assert.deepEqual(p.addTombstones, [{ id: 'a', kind: 'set', allenamento_id: 'w', _seq: 4 }]);
  assert.equal(p.changed, true);
});

test('serie rispuntata: il tombstone viene tolto', () => {
  const p = planPersist({ rows: { workout: W, sets: [S('a')] }, existingWorkout: { ...W, _dirty: 0 }, existingSets: [], tombstoneIds: new Set(['a']), seq: 3 });
  assert.deepEqual(p.dropTombstones, ['a']);
  assert.equal(p.putSets.length, 1);
});

test('Termina: fine e durata rendono dirty l\'allenamento', () => {
  const saved = [{ ...S('a'), _dirty: 0 }];
  const p = planPersist({ rows: { workout: { ...W, fine: '2026-12-21T19:00:00.000Z', durata_min: 60 }, sets: [S('a')] }, existingWorkout: { ...W, _dirty: 0 }, existingSets: saved, seq: 3 });
  assert.equal(p.putWorkout.durata_min, 60);
  assert.equal(p.putSets.length, 0);
});
