import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumber, formatKg } from '../js/lib/number.js';

describe('US-008: numeri con tastiera italiana', () => {
  it('accetta virgola e punto', () => {
    assert.equal(parseNumber('72,5'), 72.5);
    assert.equal(parseNumber('72.5'), 72.5);
    assert.equal(parseNumber(' 80 '), 80);
  });
  it('vuoto o non valido → null', () => {
    for (const s of ['', '  ', 'abc', '7,5,5', '1e3', null, undefined, NaN]) assert.equal(parseNumber(s), null, String(s));
  });
  it('formatKg usa la virgola', () => {
    assert.equal(formatKg(72.5), '72,5');
    assert.equal(formatKg(80), '80');
    assert.equal(formatKg(null), '');
  });
});
