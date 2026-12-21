import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { norm, searchExercises, macroOf, initials } from '../js/lib/search.js';

const data = JSON.parse(readFileSync(new URL('../data/esercizi.json', import.meta.url), 'utf8'));
const list = data.exercises;

describe('US-006: libreria esercizi', () => {
  it('tra 90 e 150 esercizi', () => {
    assert.ok(list.length >= 90 && list.length <= 150, String(list.length));
  });
  it('id unici, stabili (slug ascii) e nomi unici senza distinzione di maiuscole/accenti', () => {
    assert.equal(new Set(list.map((e) => e.id)).size, list.length);
    for (const e of list) assert.match(e.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.equal(new Set(list.map((e) => norm(e.nome))).size, list.length);
  });
  it('campi obbligatori e vocabolari chiusi', () => {
    for (const e of list) {
      assert.ok(e.nome && e.gruppo && e.attrezzo, e.id);
      assert.ok(data.gruppi.includes(e.gruppo), `${e.id}: ${e.gruppo}`);
      assert.ok(data.attrezzi.includes(e.attrezzo), `${e.id}: ${e.attrezzo}`);
      assert.ok(['peso_reps', 'corpo_libero'].includes(e.tipo_misura), e.id);
      for (const s of e.secondari) assert.ok(data.gruppi.includes(s), `${e.id}: ${s}`);
      assert.notEqual(macroOf(e.gruppo), 'Altro', e.id);
    }
  });
  it('ogni tab di filtro ha esercizi', () => {
    for (const m of ['Petto', 'Schiena', 'Spalle', 'Braccia', 'Gambe', 'Core']) {
      assert.ok(searchExercises(list, '', { macro: m }).length >= 8, m);
    }
  });
});

describe('US-006: ricerca', () => {
  it('trova per alias inglese', () => {
    assert.equal(searchExercises(list, 'bench press')[0].id, 'panca-piana-bilanciere');
  });
  it('ignora accenti e maiuscole', () => {
    const fake = [{ id: 'x', nome: 'Alzata più lenta', alias: [] }];
    assert.equal(searchExercises(fake, 'PIU LENTA').length, 1);
  });
  it('parole in qualunque ordine', () => {
    assert.ok(searchExercises(list, 'manubri panca').some((e) => e.id === 'panca-piana-manubri'));
  });
  it('il nome che inizia con la query viene prima', () => {
    assert.ok(searchExercises(list, 'leg')[0].nome.toLowerCase().startsWith('leg'));
  });
  it('esclude gli esercizi nascosti', () => {
    const fake = [{ id: 'a', nome: 'Squat', alias: [], nascosto: true }];
    assert.equal(searchExercises(fake, 'squat').length, 0);
  });
});

describe('US-017: iniziali del segnaposto', () => {
  it('regola di Artisan', () => {
    assert.equal(initials('Panca piana'), 'PP');
    assert.equal(initials('Curl con manubri'), 'CM');
    assert.equal(initials('Squat'), 'SQ');
    assert.equal(initials('Lat machine avanti'), 'LM');
    assert.equal(initials('Panca piana (bilanciere)'), 'PP');
  });
});
