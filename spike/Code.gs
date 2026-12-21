/** @OnlyCurrentDoc */
/*
 * SPIKE v0.0 — endpoint minimo per verificare dall'iPhone:
 *  - POST text/plain da GitHub Pages (nessun preflight CORS)
 *  - redirect 302 verso googleusercontent seguito da fetch
 *  - upsert per UUID: i retry non creano righe duplicate
 *  - latenza a freddo / a caldo
 * Non è il backend definitivo (vedi apps-script/ nelle fasi successive).
 *
 * Uso: incolla in Estensioni → Apps Script del foglio di prova,
 * esegui setupSpike(), poi Deploy → Nuovo deployment → App web
 * (Esegui come: io · Chi ha accesso: chiunque).
 */

const APP = 'palestra';
const SPIKE_V = 'spike-0.0.1';
const TAB = 'Spike';
const HEADERS = ['id', 'n', 'quando_client', 'scritto_il', 'scritture', 'req_id'];
const MAX_ROWS_PER_REQ = 50;

/** Crea il tab di prova e il token. Rieseguibile: non tocca i dati esistenti. */
function setupSpike() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(TAB);
  if (!sh) sh = ss.insertSheet(TAB);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) {
    props.setProperty('TOKEN', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  }
  Logger.log('Tab "%s" pronto. Token: %s', TAB, props.getProperty('TOKEN'));
  Logger.log('Dopo il deploy, esegui logExecUrl() per controllare l\'URL /exec.');
}

/** Verifica [SPIKE]: getUrl() restituisce /exec o /dev? */
function logExecUrl() {
  Logger.log(ScriptApp.getService().getUrl());
}

/** Genera un nuovo token (poi va reincollato nella pagina di test). */
function rotateToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  setupSpike();
}

function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'ping') {
    return out_({ ok: true, ping: true });
  }
  return out_({ ok: false, error: { code: 'BAD_REQUEST', message: 'usa ?action=ping o POST' } });
}

function doPost(e) {
  const t0 = Date.now();
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (_) {
    return out_({ ok: false, error: { code: 'BAD_REQUEST', message: 'JSON non valido' } });
  }
  // Il token si controlla per primo: niente lock, niente lettura del foglio prima.
  if (!safeEq_(String(req.token || ''), PropertiesService.getScriptProperties().getProperty('TOKEN') || '')) {
    return out_({ ok: false, error: { code: 'UNAUTHORIZED' } });
  }
  const reqId = String(req.reqId || '');
  const rows = Array.isArray(req.rows) ? req.rows : [];
  if (!rows.length || rows.length > MAX_ROWS_PER_REQ) {
    return out_({ reqId: reqId, ok: false, error: { code: 'BAD_REQUEST', message: '1..' + MAX_ROWS_PER_REQ + ' righe' } });
  }
  for (const r of rows) {
    if (!isUuid_(r.id)) return out_({ reqId: reqId, ok: false, error: { code: 'VALIDATION_ERROR', message: 'id non UUID' } });
  }

  // Ritardo artificiale opzionale per provare i timeout del client (max 40 s).
  const delay = Math.min(Number(req.delayMs) || 0, 40000);
  if (delay > 0) Utilities.sleep(delay);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return out_({ reqId: reqId, ok: false, error: { code: 'LOCK_TIMEOUT' } });
  }
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName(TAB);
    if (!sh) return out_({ reqId: reqId, ok: false, error: { code: 'SCHEMA_ERROR', message: 'manca il tab ' + TAB } });
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const col = {};
    head.forEach(function (h, i) { col[h] = i; });
    for (const h of HEADERS) {
      if (!(h in col)) return out_({ reqId: reqId, ok: false, error: { code: 'SCHEMA_ERROR', message: TAB + ": manca '" + h + "'" } });
    }
    // Indice id → riga (le colonne si trovano per intestazione, l'ordine delle righe non conta)
    const last = sh.getLastRow();
    const idx = {};
    if (last > 1) {
      const ids = sh.getRange(2, col.id + 1, last - 1, 1).getValues();
      ids.forEach(function (v, i) { if (v[0]) idx[String(v[0])] = i + 2; });
    }
    const now = new Date();
    const appends = [];
    let updated = 0;
    for (const r of rows) {
      const rowNum = idx[r.id];
      if (rowNum === -1) continue; // già accodato in questa stessa richiesta
      if (rowNum) {
        const cell = sh.getRange(rowNum, col.scritture + 1);
        cell.setValue((Number(cell.getValue()) || 0) + 1);
        sh.getRange(rowNum, col.scritto_il + 1).setValue(now);
        sh.getRange(rowNum, col.req_id + 1).setValue(text_(reqId));
        updated++;
      } else {
        const line = new Array(head.length).fill('');
        line[col.id] = r.id;
        line[col.n] = Number(r.n) || 0;
        line[col.quando_client] = text_(String(r.quando || ''));
        line[col.scritto_il] = now;
        line[col.scritture] = 1;
        line[col.req_id] = text_(reqId);
        appends.push(line);
        idx[r.id] = -1; // stesso id ripetuto nella stessa richiesta: una sola riga
      }
    }
    if (appends.length) {
      sh.getRange(sh.getLastRow() + 1, 1, appends.length, head.length).setValues(appends);
    }
    SpreadsheetApp.flush();
    return out_({
      reqId: reqId, ok: true,
      acked: rows.map(function (r) { return r.id; }),
      inserted: appends.length, updated: updated,
      serverMs: Date.now() - t0
    });
  } catch (x) {
    return out_({ reqId: reqId, ok: false, error: { code: 'INTERNAL', message: String(x) } });
  } finally {
    lock.releaseLock();
  }
}

/** Conta gli id duplicati nel tab di prova (deve restituire 0). */
function checkDuplicates() {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB);
  const last = sh.getLastRow();
  if (last < 2) { Logger.log('Nessuna riga.'); return 0; }
  const ids = sh.getRange(2, 1, last - 1, 1).getValues().map(function (v) { return v[0]; });
  const seen = {}; let dup = 0;
  ids.forEach(function (id) { if (seen[id]) dup++; seen[id] = true; });
  Logger.log('Righe: %s · id duplicati: %s', ids.length, dup);
  return dup;
}

// ---------- utilità ----------

function out_(o) {
  o.app = APP;
  o.serverV = SPIKE_V;
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Confronto a tempo costante (il costo è nullo, il rischio reale è basso). */
function safeEq_(a, b) {
  if (!a || !b) return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function isUuid_(s) {
  return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

/** Formula injection: il testo che inizia con = + - @ viene scritto come testo. */
function text_(s) {
  s = String(s).slice(0, 500);
  return /^[=+\-@\t\r\n]/.test(s) ? "'" + s : s;
}
