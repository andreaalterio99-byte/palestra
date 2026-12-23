// Finto ambiente Apps Script in memoria, per testare apps-script/*.gs con node:test.
// Copre solo le API usate dal progetto; i metodi di formattazione registrano le chiamate e basta.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

function a1ToRC(a1) {
  // "B4" → {r:4,c:2}; "A4:A" → {r:4,c:1,r2:null,c2:1}; "A3:D3"
  const m = a1.match(/^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/);
  if (!m) throw new Error('A1 non supportato: ' + a1);
  const col = (L) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  return { r: m[2] ? +m[2] : 1, c: col(m[1]), r2: m[4] ? +m[4] : null, c2: m[3] ? col(m[3]) : col(m[1]) };
}

class Range {
  constructor(sheet, row, col, rows = 1, cols = 1) { Object.assign(this, { sheet, row, col, rows, cols }); }
  getValues() {
    return Array.from({ length: this.rows }, (_, i) => Array.from({ length: this.cols }, (_, j) => this.sheet._get(this.row + i, this.col + j)));
  }
  getValue() { return this.sheet._get(this.row, this.col); }
  setValues(v) {
    if (v.length !== this.rows || v.some((r) => r.length !== this.cols)) throw new Error(`setValues: dimensioni ${v.length}x${v[0]?.length} ≠ ${this.rows}x${this.cols}`);
    v.forEach((r, i) => r.forEach((x, j) => this.sheet._set(this.row + i, this.col + j, x)));
    return this;
  }
  setValue(x) { this.sheet._set(this.row, this.col, x); return this; }
  setFormula(f) { this.sheet.formulas[`${this.row},${this.col}`] = f; this.sheet._set(this.row, this.col, f); return this; }
  setFontWeight() { return this; }
  setNumberFormat(f) { this.sheet.calls.push(['format', this.col, f]); return this; }
  setDataValidation(v) {
    this.sheet.calls.push(['validation', this.col, v]);
    // Come Sheets: una casella di controllo scrive FALSE nelle celle vuote.
    if (v && 'requireCheckbox' in v) for (let r = this.row; r < this.row + Math.min(this.rows, 200); r++) if (this.sheet._get(r, this.col) === '') this.sheet._set(r, this.col, false);
    return this;
  }
  getDisplayValue() { return String(this.sheet._get(this.row, this.col)); }
  protect() {
    const p = { desc: '', getDescription: () => p.desc, setDescription: (d) => { p.desc = d; return p; }, setWarningOnly: () => p };
    this.sheet.protections.push(p);
    return p;
  }
}

class Sheet {
  constructor(name) { Object.assign(this, { name, data: [], formulas: {}, calls: [], protections: [], charts: [], frozen: 0 }); }
  _get(r, c) { return this.data[r - 1]?.[c - 1] ?? ''; }
  _set(r, c, x) { while (this.data.length < r) this.data.push([]); this.data[r - 1][c - 1] = x; }
  getName() { return this.name; }
  getLastRow() {
    for (let r = this.data.length; r > 0; r--) if ((this.data[r - 1] || []).some((x) => x !== '' && x != null)) return r;
    return 0;
  }
  getLastColumn() { return this.data.reduce((m, row) => Math.max(m, row.reduce((k, x, j) => (x !== '' && x != null ? j + 1 : k), 0)), 0); }
  getMaxRows() { return 1000; }
  getRange(a, b, c, d) {
    if (typeof a === 'string') { const p = a1ToRC(a); return new Range(this, p.r, p.c, p.r2 ? p.r2 - p.r + 1 : (p.r2 === null && a.includes(':') ? 1000 - p.r + 1 : 1), p.c2 - p.c + 1); }
    return new Range(this, a, b, c ?? 1, d ?? 1);
  }
  setFrozenRows(n) { this.frozen = n; }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  deleteRows(r, n) { this.data.splice(r - 1, n); }
  getProtections() { return this.protections; }
  newChart() {
    const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => ({ chart: true }) : () => b) });
    return b;
  }
  insertChart(c) { this.charts.push(c); }
  /** Righe di dati come oggetti {intestazione: valore} (per i test). */
  rowsAsObjects() {
    const [head, ...rows] = this.data;
    return rows.filter((r) => r.some((x) => x !== '' && x != null)).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  }
}

export function createGas({ files = ['apps-script/Seed.gs', 'apps-script/Code.gs', 'apps-script/Sync.gs'], root = new URL('../../', import.meta.url) } = {}) {
  const sheets = [];
  const props = {};
  const logs = [];
  const ss = {
    tz: null, locale: null,
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n) => { if (sheets.some((s) => s.name === n)) throw new Error('esiste già ' + n); const s = new Sheet(n); sheets.push(s); return s; },
    deleteSheet: (s) => sheets.splice(sheets.indexOf(s), 1),
    getSheets: () => sheets,
    setSpreadsheetTimeZone: (t) => { ss.tz = t; },
    setSpreadsheetLocale: (l) => { ss.locale = l; },
  };
  const builder = () => {
    const spec = {};
    const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => ({ ...spec }) : (...args) => { spec[k] = args; return b; }) });
    return b;
  };
  const context = {
    SpreadsheetApp: {
      getActive: () => ss,
      newDataValidation: builder,
      ProtectionType: { RANGE: 'RANGE' },
      flush: () => {},
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; },
      }),
    },
    Utilities: {
      getUuid: () => randomUUID(),
      base64EncodeWebSafe: (s) => Buffer.from(s, 'utf8').toString('base64url'),
      sleep: () => {},
    },
    Logger: { log: (...a) => logs.push(a.join(' ')) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TESTID/exec' }) },
    Charts: { ChartType: { LINE: 'LINE' } },
    ContentService: {
      createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }),
      MimeType: { JSON: 'json' },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    console,
  };
  vm.createContext(context);
  // Le dichiarazioni top-level (const/function) dei .gs condividono lo scope, come in Apps Script.
  const src = files.map((f) => readFileSync(new URL(f, root), 'utf8')).join('\n;\n');
  const exp = ['SCHEMA', 'SEED_ESERCIZI', 'TAB', 'HEADERS'].map((k) => `${k}: typeof ${k} === 'undefined' ? undefined : ${k}`).join(', ');
  vm.runInContext(`${src}\n;globalThis.__exports = { ${exp} };`, context);
  return { context, ss, sheets, props, logs, call: (fn, ...a) => context[fn](...a), ...context.__exports };
}
