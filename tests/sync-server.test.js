// US-003 / US-016: doPost di apps-script/Sync.gs su finto SpreadsheetApp.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { createGas } from './helpers/gas-mock.js';

let g, token;
const post = (body) => JSON.parse(g.call('doPost', { postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
const tab = (n) => g.ss.getSheetByName(n);
const rows = (n) => tab(n).rowsAsObjects();
const req = (ops, extra = {}) => ({ v: 1, token, reqId: uuid(), ops, ...extra });

function workout(over = {}) {
  return { id: uuid(), data: '2026-12-21T18:30:00.000+01:00', nome: 'Push A', routine: 'Push A', rev_app: 1, ...over };
}
function set(w, over = {}) {
  return {
    id: uuid(), allenamento_id: w.id, data: w.data, allenamento: w.nome, ordine: 1, esercizio: 'Panca piana (bilanciere)',
    esercizio_id: 'panca-piana-bilanciere', n: 1, tipo: 'normale', kg: 80, reps: 8, completata_il: '2026-12-21T18:35:00.000+01:00', ...over,
  };
}
const save = (w, sets = [], deletedSetIds = []) => ({ opId: uuid(), type: 'saveWorkout', workout: w, sets, deletedSetIds });

beforeEach(() => {
  g = createGas();
  g.call('setup');
  token = g.props.TOKEN;
});

describe('US-003: contratto e upsert', () => {
  it('AC-011: risposta con app, v, serverV, eco reqId, results', () => {
    const r = req([]);
    const res = post(r);
    assert.equal(res.app, 'palestra');
    assert.equal(res.v, 1);
    assert.equal(res.reqId, r.reqId);
    assert.equal(res.ok, true);
    assert.deepEqual(res.results, []);
  });

  it('AC-013: salva allenamento + serie; la stessa op ripetuta non crea duplicati', () => {
    const w = workout();
    const s = [set(w), set(w, { n: 2, kg: 82.5 })];
    const op = save(w, s);
    const r1 = post(req([op]));
    assert.equal(r1.results[0].ok, true);
    assert.deepEqual(new Set(r1.results[0].acked), new Set([w.id, s[0].id, s[1].id]));
    post(req([op]));
    post(req([op]));
    assert.equal(rows('Allenamenti').length, 1);
    assert.equal(rows('Serie').length, 2);
    assert.equal(rows('Serie')[1].kg, 82.5);
  });

  it('le date ISO diventano date vere nel foglio, i numeri restano numeri', () => {
    const w = workout();
    post(req([save(w, [set(w)])]));
    const r = rows('Serie')[0];
    assert.equal(Object.prototype.toString.call(r.data), '[object Date]');
    assert.equal(typeof r.kg, 'number');
  });

  it('una seconda op più recente aggiorna le serie e ne aggiunge di nuove', () => {
    const w = workout();
    const s1 = set(w);
    post(req([save(w, [s1])]));
    const w2 = { ...w, rev_app: 2, fine: '2026-12-21T19:30:00.000+01:00', durata_min: 60 };
    post(req([save(w2, [{ ...s1, reps: 10 }, set(w, { n: 2 })])]));
    assert.equal(rows('Serie').length, 2);
    assert.equal(rows('Serie').find((r) => r.id === s1.id).reps, 10);
    assert.equal(rows('Allenamenti')[0].durata_min, 60);
  });

  it('AC-014: op con rev_app ≤ a quello scritto → stale, nessuna modifica, id in acked', () => {
    const w = workout({ rev_app: 5 });
    const s = set(w, { reps: 8 });
    post(req([save(w, [s])]));
    const old = save({ ...w, rev_app: 3 }, [{ ...s, reps: 1 }]);
    const res = post(req([old]));
    assert.equal(res.results[0].stale, true);
    assert.ok(res.results[0].acked.includes(s.id));
    assert.equal(rows('Serie')[0].reps, 8);
  });

  it('op stale non ricrea una serie cancellata (scenario Skeptic R3)', () => {
    const w = workout({ rev_app: 1 });
    const a = set(w), b = set(w, { n: 2 });
    const opA = save(w, [a, b]);
    // B arriva prima: rev 2, cancella la serie b
    post(req([save({ ...w, rev_app: 2 }, [a], [b.id])]));
    assert.equal(rows('Serie').length, 1);
    // A (vecchia, rev 1) arriva dopo
    const res = post(req([opA]));
    assert.equal(res.results[0].stale, true);
    assert.equal(rows('Serie').length, 1);
  });

  it('AC-018: righe senza id e colonne extra non vengono toccate', () => {
    const S = tab('Serie');
    const head = [...S.data[0]];
    const extra = head.length; // indice 0-based della colonna personale
    S._set(1, extra + 1, 'mio_commento');
    const manual = new Array(extra + 1).fill('');
    manual[head.indexOf('esercizio')] = 'Squat (bilanciere)';
    manual[head.indexOf('kg')] = 100;
    manual[extra] = 'scritta a mano';
    S.getRange(2, 1, 1, manual.length).setValues([manual]);
    const w = workout();
    const s = set(w);
    post(req([save(w, [s])]));
    // l'utente scrive un commento nella sua colonna sulla riga dell'app; l'app la aggiorna
    const appRow = S.data.findIndex((r) => r[head.indexOf('id')] === s.id) + 1;
    S._set(appRow, extra + 1, 'nota mia');
    post(req([save({ ...w, rev_app: 2 }, [{ ...s, reps: 12 }])]));
    const all = S.rowsAsObjects();
    assert.equal(all.length, 2);
    assert.equal(all[0].mio_commento, 'scritta a mano');
    assert.equal(all[0].id, '');
    const mine = all.find((r) => r.id === s.id);
    assert.equal(mine.reps, 12);
    assert.equal(mine.mio_commento, 'nota mia');
  });

  it('trova la riga giusta anche se il foglio è stato ordinato a mano', () => {
    const w = workout();
    const s = [set(w, { kg: 60 }), set(w, { n: 2, kg: 100 }), set(w, { n: 3, kg: 80 })];
    post(req([save(w, s)]));
    const S = tab('Serie');
    const kgI = S.data[0].indexOf('kg');
    S.data = [S.data[0], ...S.data.slice(1).sort((a, b) => b[kgI] - a[kgI])];
    post(req([save({ ...w, rev_app: 2 }, [{ ...s[0], reps: 3 }])]));
    assert.equal(rows('Serie').find((r) => r.id === s[0].id).reps, 3);
    assert.equal(rows('Serie').length, 3);
  });
});

describe('US-003: cancellazioni', () => {
  it('AC-015: deletedSetIds sposta la riga in _Cestino con tutte le colonne, poi la elimina', () => {
    const w = workout();
    const a = set(w), b = set(w, { n: 2 });
    post(req([save(w, [a, b])]));
    const res = post(req([save({ ...w, rev_app: 2 }, [], [b.id])]));
    assert.equal(res.ok, true);
    assert.deepEqual(rows('Serie').map((r) => r.id), [a.id]);
    const bin = rows('_Cestino');
    assert.equal(bin.length, 1);
    assert.equal(bin[0].id, b.id);
    assert.equal(bin[0].tab, 'Serie');
    assert.equal(JSON.parse(bin[0].riga_json).kg, 80);
  });

  it('id inesistente → ok, nessuna riga toccata', () => {
    const w = workout();
    post(req([save(w, [set(w)])]));
    const res = post(req([save({ ...w, rev_app: 2 }, [], [uuid()])]));
    assert.equal(res.results[0].ok, true);
    assert.equal(rows('Serie').length, 1);
    assert.equal(rows('_Cestino').length, 0);
  });

  it('più di 30 deletedSetIds → VALIDATION_ERROR, nessuna cancellazione', () => {
    const w = workout();
    post(req([save(w, [set(w)])]));
    const res = post(req([save({ ...w, rev_app: 2 }, [], Array.from({ length: 31 }, uuid))]));
    assert.equal(res.results[0].error.code, 'VALIDATION_ERROR');
    assert.equal(rows('Serie').length, 1);
  });

  it('deleteWorkout ("scarta bozza") cestina allenamento e tutte le sue serie, non quelle di altri', () => {
    const w = workout(), other = workout({ nome: 'Pull' });
    post(req([save(w, [set(w), set(w, { n: 2 })]), save(other, [set(other)])]));
    const res = post(req([{ opId: uuid(), type: 'deleteWorkout', id: w.id, rev_app: 2 }]));
    assert.equal(res.results[0].ok, true);
    assert.deepEqual(rows('Allenamenti').map((r) => r.id), [other.id]);
    assert.equal(rows('Serie').length, 1);
    assert.equal(rows('_Cestino').length, 3);
  });

  it('il server non cancella mai ciò che manca dal payload', () => {
    const w = workout();
    post(req([save(w, [set(w), set(w, { n: 2 })])]));
    post(req([save({ ...w, rev_app: 2 }, [])]));
    assert.equal(rows('Serie').length, 2);
  });
});

describe('US-003: errori', () => {
  it('AC-016: intestazione mancante → SCHEMA_ERROR e zero scritture', () => {
    const S = tab('Serie');
    S.data[0][S.data[0].indexOf('kg')] = 'peso';
    const w = workout();
    const res = post(req([save(w, [set(w)])]));
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'SCHEMA_ERROR');
    assert.match(res.error.message, /kg/);
    assert.equal(rows('Allenamenti').length, 0);
  });

  it('VERSION_MISMATCH, BAD_REQUEST (JSON, ops, pull) ', () => {
    assert.equal(post(req([], { v: 2 })).error.code, 'VERSION_MISMATCH');
    assert.equal(post('{').error.code, 'BAD_REQUEST');
    assert.equal(post(req(Array.from({ length: 21 }, () => ({})))).error.code, 'BAD_REQUEST');
    assert.equal(post(req([], { pull: { tabs: ['_Log'] } })).error.code, 'BAD_REQUEST');
  });

  it('VALIDATION_ERROR su un\'op non blocca le altre', () => {
    const w = workout(), bad = workout();
    const res = post(req([save(bad, [set(bad, { tipo: 'superserie' })]), save(w, [set(w)])]));
    assert.equal(res.results[0].ok, false);
    assert.equal(res.results[0].error.field, 'sets[0].tipo');
    assert.equal(res.results[1].ok, true);
    assert.equal(rows('Allenamenti').length, 1);
  });

  it('serie con allenamento_id diverso dal workout → VALIDATION_ERROR', () => {
    const w = workout();
    const res = post(req([save(w, [set(workout())])]));
    assert.equal(res.results[0].error.field, 'sets[0].allenamento_id');
  });

  it('kg fuori range, reps non intere, rpe fuori scala → VALIDATION_ERROR', () => {
    const w = workout();
    for (const over of [{ kg: 1001 }, { kg: -1 }, { reps: 8.5 }, { rpe: 11 }, { id: 'abc' }]) {
      assert.equal(post(req([save(w, [set(w, over)])])).results[0].error.code, 'VALIDATION_ERROR', JSON.stringify(over));
    }
  });

  it('_Log registra ogni richiesta', () => {
    const w = workout();
    post(req([save(w, [set(w)])]));
    const log = rows('_Log');
    assert.equal(log.length, 1);
    assert.equal(log[0].esito, 'ok');
    assert.equal(log[0].scritte, 2);
  });
});

describe('US-016: sicurezza', () => {
  it('AC-012: token errato → UNAUTHORIZED, nessuna scrittura né log', () => {
    const w = workout();
    const res = post({ ...req([save(w, [set(w)])]), token: 'x'.repeat(64) });
    assert.equal(res.error.code, 'UNAUTHORIZED');
    assert.equal(res.reqId, undefined);
    assert.equal(rows('Allenamenti').length, 0);
    assert.equal(rows('_Log').length, 0);
  });

  it('AC-017: formula injection neutralizzata in tutti i campi di testo', () => {
    const w = workout({ nome: '=IMPORTXML("http://x")', note: '+1' });
    post(req([save(w, [set(w, { note: '@SUM(A1)', esercizio: '-2+3' })])]));
    assert.equal(rows('Allenamenti')[0].nome, '\'=IMPORTXML("http://x")');
    assert.equal(rows('Allenamenti')[0].note, '\'+1');
    assert.equal(rows('Serie')[0].note, '\'@SUM(A1)');
    assert.equal(rows('Serie')[0].esercizio, '\'-2+3');
  });

  it('AC-019: ping senza token non restituisce dati', () => {
    const res = JSON.parse(g.call('doGet', { parameter: { action: 'ping' } }).text);
    assert.deepEqual(Object.keys(res).sort(), ['app', 'serverV', 'v']);
  });
});

describe('US-004/US-006: pull', () => {
  it('restituisce Routine ed Esercizi con intestazioni; vuoti → null', () => {
    const res = post(req([], { pull: { tabs: ['Routine', 'Esercizi'] } }));
    assert.ok(res.pull.Esercizi.rows.length >= 90);
    assert.equal(res.pull.Esercizi.headers[0], 'nome');
    assert.deepEqual(res.pull.Routine.rows, []);
  });

  it('AC-035: esercizio aggiunto a mano riceve un id stabile al pull', () => {
    const E = tab('Esercizi');
    const head = E.data[0];
    const line = new Array(head.length).fill('');
    line[head.indexOf('nome')] = 'Panca piana (bilanciere)'; // stesso nome di uno esistente → id con suffisso
    E.getRange(E.getLastRow() + 1, 1, 1, line.length).setValues([line]);
    const res1 = post(req([], { pull: { tabs: ['Esercizi'] } }));
    const idI = res1.pull.Esercizi.headers.indexOf('id');
    const id = res1.pull.Esercizi.rows.at(-1)[idI];
    assert.equal(id, 'panca-piana-bilanciere-2');
    const res2 = post(req([], { pull: { tabs: ['Esercizi'] } }));
    assert.equal(res2.pull.Esercizi.rows.at(-1)[idI], id);
  });

  it('pull storico con filtro da: date in ISO', () => {
    const w1 = workout({ data: '2026-11-01T10:00:00.000Z' }), w2 = workout({ data: '2026-12-20T10:00:00.000Z' });
    post(req([save(w1, [set(w1)]), save(w2, [set(w2)])]));
    const res = post(req([], { pull: { tabs: ['Allenamenti', 'Serie'], da: '2026-12-01' } }));
    assert.equal(res.pull.Allenamenti.rows.length, 1);
    assert.equal(res.pull.Serie.rows.length, 1);
    const di = res.pull.Allenamenti.headers.indexOf('data');
    assert.equal(res.pull.Allenamenti.rows[0][di], '2026-12-20T10:00:00.000Z');
  });
});
