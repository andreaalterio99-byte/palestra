// US-002 / US-014: setup() idempotente del foglio, verificata su un finto SpreadsheetApp.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGas } from './helpers/gas-mock.js';
import { parseConfig } from '../spike/lib.js';

const TABS = ['Allenamenti', 'Serie', 'Routine', 'Esercizi', '_Log', '_Cestino'];
// Gli oggetti creati nel contesto vm hanno prototipi diversi: confronto su copie JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));
const headers = (sh) => (sh.data[0] || []).filter((x) => x !== '');

describe('US-002: setup() su foglio vuoto', () => {
  const g = createGas();
  g.call('setup');

  it('crea tutti i tab con le intestazioni dello schema, nell\'ordine', () => {
    for (const t of TABS) {
      const sh = g.ss.getSheetByName(t);
      assert.ok(sh, t);
      assert.deepEqual(headers(sh), plain(g.SCHEMA[t].cols.map((c) => c[0])), t);
      assert.equal(sh.frozen, 1);
    }
  });
  it('imposta locale it_IT e fuso Europe/Rome', () => {
    assert.equal(g.ss.locale, 'it_IT');
    assert.equal(g.ss.tz, 'Europe/Rome');
  });
  it('scrive il seed degli esercizi con id e nascosto=false', () => {
    const rows = g.ss.getSheetByName('Esercizi').rowsAsObjects().filter((r) => r.nome); // le caselle riempiono di FALSE le altre righe
    assert.equal(rows.length, g.SEED_ESERCIZI.length);
    assert.equal(rows[0].id, 'panca-piana-bilanciere');
    assert.equal(rows[0].nascosto, false);
  });
  it('genera un token ≥ 128 bit', () => {
    assert.match(g.props.TOKEN, /^[0-9a-f]{64}$/);
  });
  it('convalide: tipo serie in elenco chiuso, nascosto come casella', () => {
    const serie = g.ss.getSheetByName('Serie');
    const tipoCol = headers(serie).indexOf('tipo') + 1;
    const v = serie.calls.find((c) => c[0] === 'validation' && c[1] === tipoCol)[2];
    assert.deepEqual(plain(v.requireValueInList[0]), ['normale', 'riscaldamento', 'drop', 'cedimento']);
    assert.deepEqual(plain(v.setAllowInvalid), [false]);
    const es = g.ss.getSheetByName('Esercizi');
    const nCol = headers(es).indexOf('nascosto') + 1;
    assert.ok(es.calls.some((c) => c[0] === 'validation' && c[1] === nCol && 'requireCheckbox' in c[2]));
  });
  it('protezione "solo avviso" sulle colonne tecniche', () => {
    const d = g.ss.getSheetByName('Serie').protections.map((p) => p.getDescription()).sort();
    assert.deepEqual(d, ['palestra:tecnica:allenamento_id', 'palestra:tecnica:esercizio_id', 'palestra:tecnica:id']);
  });
});

describe('US-002: setup() è idempotente', () => {
  it('rieseguita non cambia dati, intestazioni né protezioni', () => {
    const g = createGas();
    g.call('setup');
    const snap = JSON.stringify(g.sheets.map((s) => [s.name, s.data]));
    const prot = g.sheets.map((s) => s.protections.length);
    const token = g.props.TOKEN;
    const msg = g.call('setup');
    assert.equal(JSON.stringify(g.sheets.map((s) => [s.name, s.data])), snap);
    assert.deepEqual(g.sheets.map((s) => s.protections.length), prot);
    assert.equal(g.props.TOKEN, token);
    assert.match(msg, /Nessuna modifica/);
  });

  it('preserva colonne extra, ordine personalizzato e righe a mano; aggiunge solo le intestazioni mancanti', () => {
    const g = createGas();
    const serie = g.ss.insertSheet('Serie');
    // L'utente ha un foglio più vecchio: colonne in ordine diverso, una sua colonna, senza rpe.
    serie.getRange(1, 1, 1, 4).setValues([['esercizio', 'kg', 'reps', 'mio_commento']]);
    serie.getRange(2, 1, 1, 4).setValues([['Squat (bilanciere)', 100, 5, 'ok']]);
    g.call('setup');
    const h = headers(serie);
    assert.deepEqual(h.slice(0, 4), ['esercizio', 'kg', 'reps', 'mio_commento']);
    assert.ok(h.includes('rpe') && h.includes('id'));
    assert.deepEqual(serie.data[1].slice(0, 4), ['Squat (bilanciere)', 100, 5, 'ok']);
  });

  it('non scrive il seed se Esercizi ha già righe (anche una sola)', () => {
    const g = createGas();
    const es = g.ss.insertSheet('Esercizi');
    es.getRange(1, 1, 1, 2).setValues([['nome', 'gruppo']]);
    es.getRange(2, 1, 1, 2).setValues([['Il mio esercizio', 'Petto']]);
    g.call('setup');
    assert.equal(es.rowsAsObjects().filter((r) => r.nome).length, 1);
  });
});

describe('US-014: Dashboard nel foglio', () => {
  it('creata una volta, con formule che puntano alle colonne giuste di Serie', () => {
    const g = createGas();
    g.call('setup');
    const d = g.ss.getSheetByName('Dashboard');
    assert.ok(d.charts.length === 1);
    const f = Object.values(d.formulas).join('\n');
    // Serie: data = A, esercizio = D, tipo = F, kg = G, reps = H
    for (const ref of ['Serie!A2:A', 'Serie!D2:D', 'Serie!F2:F', 'Serie!G2:G', 'Serie!H2:H']) assert.ok(f.includes(ref), ref);
    g.call('setup');
    assert.equal(g.sheets.filter((s) => s.name === 'Dashboard').length, 1);
  });
  it('formule con ";" (locale it_IT); un Dashboard in errore viene ricreato, uno sano no', () => {
    const g = createGas();
    g.call('setup');
    const formulas = () => g.ss.getSheetByName('Dashboard').formulas;
    for (const f of Object.values(formulas())) assert.ok(!f.replace(/"[^"]*"/g, '').includes(','), f);
    const sano = g.ss.getSheetByName('Dashboard');
    g.call('setup');
    assert.equal(g.ss.getSheetByName('Dashboard'), sano);
    sano.getRange(4, 1).setValue('#ERROR!');
    g.call('setup');
    assert.notEqual(g.ss.getSheetByName('Dashboard'), sano);
  });
  it('rebuildDashboard segue le colonne spostate', () => {
    const g = createGas();
    const serie = g.ss.insertSheet('Serie');
    serie.getRange(1, 1, 1, 2).setValues([['note', 'kg']]); // kg in colonna B
    g.call('setup');
    g.call('rebuildDashboard');
    const f = Object.values(g.ss.getSheetByName('Dashboard').formulas).join('\n');
    assert.ok(f.includes('Serie!B2:B'));
  });
  it('nessuna formula nei tab dati', () => {
    const g = createGas();
    g.call('setup');
    for (const t of TABS) assert.equal(Object.keys(g.ss.getSheetByName(t).formulas).length, 0, t);
  });
});

describe('US-005: setupLink() produce una configurazione che l\'app accetta', () => {
  it('il link #setup= è letto da parseConfig', () => {
    const g = createGas();
    g.call('setup');
    const link = g.call('setupLink');
    assert.deepEqual(parseConfig(link), { url: 'https://script.google.com/macros/s/TESTID/exec', token: g.props.TOKEN });
  });
  it('rotateToken cambia il token e il link', () => {
    const g = createGas();
    g.call('setup');
    const before = g.props.TOKEN;
    const link = g.call('rotateToken');
    assert.notEqual(g.props.TOKEN, before);
    assert.equal(parseConfig(link).token, g.props.TOKEN);
  });
});
