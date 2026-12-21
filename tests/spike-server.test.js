// US-001: logica del doPost dello spike (spike/Code.gs) su finto SpreadsheetApp.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createGas } from './helpers/gas-mock.js';
import { classifyResponse } from '../spike/lib.js';

function server() {
  const g = createGas({ files: ['spike/Code.gs'] });
  g.call('setupSpike');
  const post = (body) => g.call('doPost', { postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text;
  return { g, post, token: g.props.TOKEN, tab: () => g.ss.getSheetByName('Spike') };
}
const row = () => ({ id: randomUUID(), n: 1, quando: new Date().toISOString() });

describe('US-001: spike doPost', () => {
  it('scrive una riga e la conferma (ack valido per il client)', () => {
    const s = server();
    const r = row();
    const text = s.post({ token: s.token, reqId: 'q1', rows: [r] });
    const v = classifyResponse({ status: 200, text }, 'q1', [r.id]);
    assert.equal(v.ok, true, v.detail);
    assert.equal(v.body.inserted, 1);
    assert.equal(s.tab().rowsAsObjects().length, 1);
  });
  it('5 invii dello stesso id → 1 riga con scritture = 5', () => {
    const s = server();
    const r = row();
    for (let i = 0; i < 5; i++) s.post({ token: s.token, reqId: 'q' + i, rows: [r] });
    const rows = s.tab().rowsAsObjects();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].scritture, 5);
    assert.equal(s.g.call('checkDuplicates'), 0);
  });
  it('id ripetuto nella stessa richiesta → una sola riga', () => {
    const s = server();
    const r = row();
    s.post({ token: s.token, reqId: 'q', rows: [r, r] });
    assert.equal(s.tab().rowsAsObjects().length, 1);
  });
  it('token errato → UNAUTHORIZED e nessuna scrittura', () => {
    const s = server();
    const text = s.post({ token: 'x'.repeat(64), reqId: 'q', rows: [row()] });
    assert.equal(classifyResponse({ status: 200, text }, 'q', []).detail, 'UNAUTHORIZED');
    assert.equal(s.tab().rowsAsObjects().length, 0);
  });
  it('JSON non valido, id non UUID, troppe righe → errori, nessuna scrittura', () => {
    const s = server();
    assert.match(s.post('non json'), /BAD_REQUEST/);
    assert.match(s.post({ token: s.token, reqId: 'q', rows: [{ id: 'abc' }] }), /VALIDATION_ERROR/);
    assert.match(s.post({ token: s.token, reqId: 'q', rows: Array.from({ length: 51 }, row) }), /BAD_REQUEST/);
    assert.equal(s.tab().rowsAsObjects().length, 0);
  });
  it('formula injection: il testo che inizia con = viene scritto come testo', () => {
    const s = server();
    s.post({ token: s.token, reqId: '=IMAGE("x")', rows: [row()] });
    assert.equal(s.tab().rowsAsObjects()[0].req_id, '\'=IMAGE("x")');
  });
  it('trova le colonne per intestazione anche se l\'utente le riordina', () => {
    const s = server();
    const sh = s.tab();
    sh.data[0] = ['scritture', 'req_id', 'id', 'n', 'quando_client', 'scritto_il'];
    const r = row();
    s.post({ token: s.token, reqId: 'a', rows: [r] });
    s.post({ token: s.token, reqId: 'b', rows: [r] });
    const rows = sh.rowsAsObjects();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, r.id);
    assert.equal(rows[0].scritture, 2);
  });
  it('setupSpike rieseguito non cambia token né intestazioni', () => {
    const s = server();
    const before = [s.token, JSON.stringify(s.tab().data[0])];
    s.g.call('setupSpike');
    assert.deepEqual([s.g.props.TOKEN, JSON.stringify(s.tab().data[0])], before);
  });
});
