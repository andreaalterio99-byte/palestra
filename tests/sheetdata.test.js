import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tableToObjects, mergeExercises, resolveExercise, parseRoutines, historyFromSheet } from '../js/lib/sheetdata.js';
import { parseConfig, uuid, shortUrl } from '../js/lib/config.js';
import { webcrypto } from 'node:crypto';

const lib = JSON.parse(readFileSync(new URL('../data/esercizi.json', import.meta.url))).exercises;

describe('tab del foglio', () => {
  test('tableToObjects: intestazioni, righe vuote escluse', () => {
    const o = tableToObjects({ headers: ['a', 'b', ''], rows: [[1, 'x', 'z'], [null, '', null], [2, null]] });
    assert.deepEqual(o, [{ a: 1, b: 'x' }, { a: 2, b: null }]);
    assert.deepEqual(tableToObjects(undefined), []);
  });
  test('mergeExercises: il foglio vince per id, aggiunte manuali, nascosti', () => {
    const merged = mergeExercises(lib, [
      { id: 'panca-piana-bilanciere', nome: 'Panca piana', gruppo: 'Petto', alias: 'bench, panca', nascosto: false },
      { id: 'mio-esercizio', nome: 'Hip thrust macchina', gruppo: 'Glutei', alias: '' },
      { id: 'croci-cavi', nome: 'Croci ai cavi', nascosto: true },
      { id: null, nome: 'Senza id' },
    ]);
    assert.equal(merged.find((e) => e.id === 'panca-piana-bilanciere').nome, 'Panca piana');
    assert.deepEqual(merged.find((e) => e.id === 'panca-piana-bilanciere').alias, ['bench', 'panca']);
    assert.ok(merged.find((e) => e.id === 'mio-esercizio'));
    assert.ok(merged.find((e) => e.id.startsWith('foglio:senza-id')));
    assert.equal(merged.length, lib.length + 2 + (lib.some((e) => e.id === 'croci-cavi') ? 0 : 1));
  });
  test('resolveExercise: id, nome senza accenti, alias', () => {
    assert.equal(resolveExercise(lib, 'panca-piana-bilanciere').id, 'panca-piana-bilanciere');
    assert.equal(resolveExercise(lib, 'PANCA PIANA (BILANCIERE)').id, 'panca-piana-bilanciere');
    assert.equal(resolveExercise(lib, 'bench press').id, 'panca-piana-bilanciere');
    assert.equal(resolveExercise(lib, 'inesistente'), null);
  });
  test('parseRoutines: raggruppa, ordina, segnala esercizi sconosciuti', () => {
    const rows = [
      { routine: 'Push A', ordine: 2, esercizio: 'bench press', serie: 3, recupero_s: 120, cartella: 'Scheda 1' },
      { routine: 'Push A', ordine: 1, esercizio: 'Esercizio inventato', serie: '4', superserie: 'a' },
      { routine: 'Pull', ordine: 1, esercizio: 'panca-piana-bilanciere', serie: 2 },
      { routine: '', esercizio: 'x' },
    ];
    const r = parseRoutines(rows, lib);
    assert.deepEqual(r.map((x) => x.nome), ['Pull', 'Push A']);
    const push = r[1];
    assert.equal(push.cartella, 'Scheda 1');
    assert.deepEqual(push.items.map((i) => i.ordine), [1, 2]);
    assert.equal(push.items[0].unknown, true);
    assert.equal(push.items[0].serie, 4);
    assert.equal(push.items[0].superserie, 'A');
    assert.equal(push.items[1].esercizio_id, 'panca-piana-bilanciere');
    assert.equal(push.items[1].unknown, false);
  });
  test('historyFromSheet: righe a mano con id stabile e allenamento sintetico', () => {
    const { workouts, sets } = historyFromSheet(
      [{ id: 'w1', data: '2026-12-01T18:00:00.000Z', nome: 'Push', durata_min: 60 }],
      [
        { id: 's1', allenamento_id: 'w1', data: '2026-12-01T18:00:00.000Z', esercizio: 'Panca', n: 1, tipo: 'normale', kg: 80, reps: 8 },
        { data: '2026-11-20T10:00:00.000Z', allenamento: 'Gambe', esercizio: 'Squat', n: 1, kg: 100, reps: 5, tipo: 'strano' },
      ],
    );
    assert.equal(workouts.length, 2);
    const man = workouts.find((w) => w._manual);
    assert.equal(man.nome, 'Gambe');
    const ms = sets.find((s) => s._manual);
    assert.equal(ms.allenamento_id, man.id);
    assert.equal(ms.tipo, 'normale');
    assert.match(ms.id, /^m:/);
    const again = historyFromSheet([], [{ data: '2026-11-20T10:00:00.000Z', allenamento: 'Gambe', esercizio: 'Squat', n: 1 }]);
    assert.equal(again.sets[0].id, ms.id, 'id stabile tra due scaricamenti');
  });
});

describe('configurazione', () => {
  const url = 'https://script.google.com/macros/s/AKfycbABCDEF123456/exec';
  const token = 'x'.repeat(40);
  test('URL|token e #setup=', () => {
    assert.deepEqual(parseConfig(`${url}|${token}`), { url, token });
    const b64 = Buffer.from(JSON.stringify({ u: url, t: token })).toString('base64url');
    assert.deepEqual(parseConfig(`https://x.github.io/palestra/#setup=${b64}`), { url, token });
    assert.equal(parseConfig('https://example.com/exec|' + token), null);
    assert.equal(parseConfig(`${url}|corto`), null);
  });
  test('shortUrl non mostra mai il token, uuid v4', () => {
    assert.equal(shortUrl(url), '…/s/AKfycb…3456/exec');
    assert.match(uuid(webcrypto), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
