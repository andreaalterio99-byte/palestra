import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

// Node 18 non espone crypto globale come il browser
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import { uuid, parseConfig, classifyResponse, percentile, summarize, makeRows } from '../spike/lib.js';

const URL_OK = 'https://script.google.com/macros/s/AKfycbx123_abc-DEF/exec';
const TOKEN = 'a'.repeat(64);
const ok = (o) => ({ status: 200, text: JSON.stringify({ app: 'palestra', ok: true, ...o }) });

describe('uuid', () => {
  it('produce UUID v4 validi anche senza randomUUID', () => {
    const fake = { getRandomValues: (a) => a.fill(255) };
    assert.match(uuid(fake), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.match(uuid(), /^[0-9a-f-]{36}$/);
  });
});

describe('parseConfig', () => {
  it('accetta URL|token', () => {
    assert.deepEqual(parseConfig(` ${URL_OK}|${TOKEN} `), { url: URL_OK, token: TOKEN });
  });
  it('accetta il formato #setup= base64url', () => {
    const b64 = Buffer.from(JSON.stringify({ u: URL_OK, t: TOKEN })).toString('base64url');
    assert.deepEqual(parseConfig(`https://x.github.io/app/#setup=${b64}`), { url: URL_OK, token: TOKEN });
  });
  it('rifiuta URL /dev, domini diversi e token corti', () => {
    assert.equal(parseConfig(`${URL_OK.replace('/exec', '/dev')}|${TOKEN}`), null);
    assert.equal(parseConfig(`https://evil.example/macros/s/x/exec|${TOKEN}`), null);
    assert.equal(parseConfig(`${URL_OK}|corto`), null);
    assert.equal(parseConfig(''), null);
  });
});

describe('classifyResponse (ack rigoroso)', () => {
  const ids = ['i1', 'i2'];
  it('ok solo con JSON, app, ok, eco reqId e tutti gli id', () => {
    assert.equal(classifyResponse(ok({ reqId: 'r', acked: ids }), 'r', ids).ok, true);
  });
  it('errore di rete', () => {
    assert.equal(classifyResponse({ fetchError: 'TypeError: Load failed' }, 'r', ids).kind, 'network');
  });
  it('HTML con 200 (deploy rotto / pagina di login) non è un successo', () => {
    const v = classifyResponse({ status: 200, text: '<!DOCTYPE html><html>Accedi</html>' }, 'r', ids);
    assert.equal(v.ok, false);
    assert.equal(v.kind, 'not-json');
  });
  it('JSON di un altro servizio', () => {
    assert.equal(classifyResponse({ status: 200, text: '{"ok":true}' }, 'r', ids).kind, 'wrong-app');
  });
  it('errore applicativo (es. token errato)', () => {
    const v = classifyResponse({ status: 200, text: '{"app":"palestra","ok":false,"error":{"code":"UNAUTHORIZED"}}' }, 'r', ids);
    assert.equal(v.kind, 'server-error');
    assert.equal(v.detail, 'UNAUTHORIZED');
  });
  it('reqId diverso (risposta di un\'altra richiesta)', () => {
    assert.equal(classifyResponse(ok({ reqId: 'altro', acked: ids }), 'r', ids).kind, 'wrong-req');
  });
  it('ack parziale: la richiesta resta da reinviare', () => {
    assert.equal(classifyResponse(ok({ reqId: 'r', acked: ['i1'] }), 'r', ids).kind, 'partial-ack');
  });
});

describe('statistiche', () => {
  it('percentile nearest-rank', () => {
    assert.equal(percentile([5, 1, 4, 2, 3], 50), 3);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
    assert.equal(percentile([], 95), null);
  });
  it('summarize conta solo gli ok nelle latenze', () => {
    const s = summarize([{ ok: true, ms: 800 }, { ok: true, ms: 1200 }, { ok: false, ms: 30000 }]);
    assert.deepEqual([s.total, s.ok, s.failed, s.max], [3, 2, 1, 1200]);
  });
  it('makeRows genera id distinti e numerati', () => {
    const r = makeRows(25, 1);
    assert.equal(new Set(r.map((x) => x.id)).size, 25);
    assert.equal(r[24].n, 25);
  });
});
