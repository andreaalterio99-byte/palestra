// US-004 / US-012: logica pura della sync client (js/sync/core.js), anche end-to-end contro Sync.gs simulato.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { buildBatch, checkResponse, applyAck, mergeSnapshot, manualId, syncState, backoffMs, MAX_OPS } from '../js/sync/core.js';
import { createGas } from './helpers/gas-mock.js';

const W = (over = {}) => ({ id: uuid(), data: '2026-12-21T18:30:00.000Z', nome: 'Push A', _dirty: true, _seq: 1, ...over });
const S = (w, over = {}) => ({
  id: uuid(), allenamento_id: w.id, data: w.data, allenamento: w.nome, ordine: 1, esercizio: 'Squat (bilanciere)',
  esercizio_id: 'squat-bilanciere', n: 1, tipo: 'normale', kg: 100, reps: 5, _dirty: true, _seq: 2, ...over,
});

describe('US-004: buildBatch', () => {
  it('un\'op per allenamento con righe dirty; i campi _ non partono; rev_app = seq', () => {
    const w = W();
    const s1 = S(w), s2 = S(w, { _dirty: false });
    const b = buildBatch({ workouts: [w], sets: [s1, s2], tombstones: [], seq: 7 }, uuid);
    assert.equal(b.ops.length, 1);
    const op = b.ops[0];
    assert.equal(op.type, 'saveWorkout');
    assert.equal(op.workout.rev_app, 7);
    assert.deepEqual(op.sets.map((s) => s.id), [s1.id]);
    assert.ok(!Object.keys(op.sets[0]).some((k) => k.startsWith('_')));
  });
  it('nessuna riga dirty → nessuna op', () => {
    const w = W({ _dirty: false });
    assert.equal(buildBatch({ workouts: [w], sets: [S(w, { _dirty: false })], tombstones: [], seq: 3 }, uuid).ops.length, 0);
  });
  it('tombstone di serie → deletedSetIds; tombstone di workout → deleteWorkout', () => {
    const w1 = W({ _dirty: false }), w2 = W();
    const sid = uuid();
    const b = buildBatch({ workouts: [w1, w2], sets: [S(w2)], tombstones: [
      { id: sid, kind: 'set', allenamento_id: w1.id, _seq: 3 },
      { id: w2.id, kind: 'workout', _seq: 4 },
    ], seq: 5 }, uuid);
    const save = b.ops.find((o) => o.type === 'saveWorkout');
    const del = b.ops.find((o) => o.type === 'deleteWorkout');
    assert.deepEqual(save.deletedSetIds, [sid]);
    assert.equal(del.id, w2.id);
    assert.equal(del.rev_app, 5);
  });
  it('al massimo 20 op, prima le modifiche più vecchie; more = true', () => {
    const ws = Array.from({ length: 25 }, (_, i) => W({ _seq: 100 - i }));
    const b = buildBatch({ workouts: ws, sets: [], tombstones: [], seq: 200 }, uuid);
    assert.equal(b.ops.length, MAX_OPS);
    assert.equal(b.more, true);
    assert.equal(b.ops[0].workout.id, ws[24].id);
  });
});

describe('US-004: checkResponse (ack rigoroso)', () => {
  const ok = (o) => ({ status: 200, text: JSON.stringify({ app: 'palestra', ok: true, results: [], ...o }) });
  it('accetta solo JSON con app, ok, eco reqId e results', () => {
    assert.equal(checkResponse(ok({ reqId: 'r' }), 'r').ok, true);
    assert.equal(checkResponse({ status: 200, text: '<html>' }, 'r').kind, 'not-json');
    assert.equal(checkResponse({ status: 200, text: '{"ok":true}' }, 'r').kind, 'wrong-app');
    assert.equal(checkResponse(ok({ reqId: 'x' }), 'r').kind, 'wrong-req');
    assert.equal(checkResponse({ fetchError: 'TypeError' }, 'r').kind, 'network');
    const e = checkResponse({ status: 200, text: '{"app":"palestra","ok":false,"error":{"code":"SCHEMA_ERROR","message":"Serie: manca kg"}}' }, 'r');
    assert.deepEqual([e.code, e.detail], ['SCHEMA_ERROR', 'Serie: manca kg']);
  });
});

describe('US-004: applyAck', () => {
  it('AC-021: pulisce solo gli id confermati da op ok', () => {
    const w = W(), s1 = S(w), s2 = S(w);
    const ops = [{ opId: 'o1' }];
    const r = applyAck({ workouts: [w], sets: [s1, s2], tombstones: [] }, ops, [{ opId: 'o1', ok: true, acked: [w.id, s1.id] }], 10);
    assert.deepEqual([...r.clean].sort(), [w.id, s1.id].sort());
  });
  it('AC-022: una riga modificata durante l\'invio (_seq > sentSeq) resta dirty', () => {
    const w = W({ _seq: 3 }), s = S(w, { _seq: 11 });
    const r = applyAck({ workouts: [w], sets: [s], tombstones: [] }, [{ opId: 'o' }], [{ opId: 'o', ok: true, acked: [w.id, s.id] }], 10);
    assert.ok(r.clean.has(w.id));
    assert.ok(!r.clean.has(s.id));
  });
  it('op in errore: righe ancora dirty ed errore riportato; risultati di op sconosciute ignorati', () => {
    const w = W();
    const r = applyAck({ workouts: [w], sets: [], tombstones: [] }, [{ opId: 'o' }],
      [{ opId: 'o', ok: false, error: { code: 'VALIDATION_ERROR' } }, { opId: 'estranea', ok: true, acked: [w.id] }], 10);
    assert.equal(r.clean.size, 0);
    assert.equal(r.invalid[0].error.code, 'VALIDATION_ERROR');
  });
  it('tombstone confermati vengono rimossi', () => {
    const t = { id: uuid(), kind: 'set', allenamento_id: 'w', _seq: 2 };
    const r = applyAck({ workouts: [], sets: [], tombstones: [t] }, [{ opId: 'o' }], [{ opId: 'o', ok: true, acked: [t.id] }], 5);
    assert.ok(r.dropTombstones.has(t.id));
  });
});

describe('US-004: mergeSnapshot ("Ricarica storico")', () => {
  const mk = (n, over = {}) => Array.from({ length: n }, () => ({ id: uuid(), _dirty: false, ...over }));
  it('non sovrascrive né rimuove righe dirty', () => {
    const dirty = { id: 'd', _dirty: true, kg: 1 };
    const r = mergeSnapshot([dirty], [{ id: 'd', kg: 99 }]);
    assert.equal(r.upserts.length, 0);
    assert.equal(r.removals.length, 0);
  });
  it('rimuove le righe cancellate a mano (poche) senza chiedere', () => {
    const local = mk(30);
    const r = mergeSnapshot(local, local.slice(1));
    assert.deepEqual(r.removals, [local[0].id]);
    assert.equal(r.needsConfirm, false);
  });
  it('AC-024: chiede conferma se rimuoverebbe più di 20 righe o più del 10%', () => {
    const local = mk(400);
    assert.equal(mergeSnapshot(local, local.slice(21)).needsConfirm, true);
    const small = mk(30);
    assert.equal(mergeSnapshot(small, small.slice(4)).needsConfirm, true);
    assert.equal(mergeSnapshot(small, []).needsConfirm, true);
  });
  it('righe scritte a mano senza id → id locale stabile m:…', () => {
    const row = { data: '2026-12-01T10:00:00.000Z', allenamento: 'Gambe', esercizio: 'Squat', n: 1 };
    assert.match(manualId(row), /^m:[0-9a-f]{8}$/);
    assert.equal(manualId(row), manualId({ ...row }));
    assert.notEqual(manualId(row), manualId({ ...row, n: 2 }));
  });
});

describe('US-012: stato di sincronizzazione', () => {
  it('silenzio durante l\'allenamento, anche con coda', () => {
    assert.equal(syncState({ pending: 3, workoutActive: true }).state, 'locale');
  });
  it('coda, invio, ok', () => {
    assert.equal(syncState({ pending: 2 }).label, 'In coda · 2');
    assert.equal(syncState({ pending: 2, inFlight: true }).state, 'invio');
    assert.equal(syncState({ pending: 0 }).state, 'ok');
  });
  it('errori di configurazione → errore, mai "in attesa di rete"', () => {
    for (const e of ['UNAUTHORIZED', 'SCHEMA_ERROR', 'VERSION_MISMATCH', 'not-json']) {
      assert.equal(syncState({ pending: 1, lastError: e }).state, 'errore', e);
    }
    assert.equal(syncState({ pending: 1, lastError: 'network' }).state, 'coda');
  });
  it('dati non inviati da più di 24 h → errore (fuori dall\'allenamento)', () => {
    const now = Date.now();
    assert.equal(syncState({ pending: 1, oldestDirtyAt: now - 25 * 3600e3, now }).state, 'errore');
  });
  it('backoff 5 s → 15 s → 60 s → 5 min', () => {
    assert.deepEqual([0, 1, 2, 3, 9].map(backoffMs), [5000, 15000, 60000, 300000, 300000]);
  });
});

describe('US-004: end-to-end client ↔ Sync.gs simulato', () => {
  it('rete che cade dopo la scrittura: il reinvio non duplica e alla fine tutto è pulito', () => {
    const g = createGas();
    g.call('setup');
    const token = g.props.TOKEN;
    const server = (body) => ({ status: 200, text: g.call('doPost', { postData: { contents: JSON.stringify(body) } }).text });

    const w = W({ _seq: 1 });
    const state = { workouts: [w], sets: [S(w, { _seq: 2 }), S(w, { n: 2, _seq: 3 })], tombstones: [], seq: 3 };

    // 1° invio: il server scrive ma la risposta si perde
    let b = buildBatch(state, uuid);
    server({ v: 1, token, reqId: uuid(), ops: b.ops });
    // il client non ha ricevuto nulla → righe ancora dirty; l'utente aggiunge una serie
    state.sets.push(S(w, { n: 3, _seq: 4 }));
    state.seq = 4;
    // 2° invio
    b = buildBatch(state, uuid);
    const reqId = uuid();
    const res = checkResponse(server({ v: 1, token, reqId, ops: b.ops }), reqId);
    assert.equal(res.ok, true);
    const ack = applyAck(state, b.ops, res.body.results, b.sentSeq);
    for (const r of [...state.workouts, ...state.sets]) if (ack.clean.has(r.id)) r._dirty = false;

    assert.equal(g.ss.getSheetByName('Serie').rowsAsObjects().length, 3);
    assert.equal(g.ss.getSheetByName('Allenamenti').rowsAsObjects().length, 1);
    assert.ok([...state.workouts, ...state.sets].every((r) => !r._dirty));
    assert.equal(buildBatch(state, uuid).ops.length, 0);
  });
});
