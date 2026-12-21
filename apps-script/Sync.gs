/*
 * Sync v0.1 — unico endpoint POST dell'app (design.md §Contratto API, round3/architect.md §2-3).
 *
 * Richiesta (Content-Type: text/plain, nessun preflight CORS):
 *   { v: 1, token, reqId, ops: Op[0..20], pull?: { tabs: [...], da?: 'YYYY-MM-DD' } }
 *   Op = { opId, type: 'saveWorkout', workout, sets[0..200], deletedSetIds[0..30] }
 *      | { opId, type: 'deleteWorkout', id, rev_app }
 * Risposta (sempre HTTP 200, l'esito è nel body):
 *   { app: 'palestra', v: 1, serverV, reqId, ok, error?, results?, pull?, warnings? }
 *
 * Garanzie:
 *  - upsert per UUID di riga: riapplicare la stessa op non crea duplicati;
 *  - rev_app per allenamento: un'op più vecchia di quella già scritta viene saltata (stale);
 *  - il server non cancella mai "ciò che manca": solo id elencati, copiati prima in _Cestino;
 *  - righe senza id (scritte a mano) e colonne extra non vengono mai toccate;
 *  - intestazione mancante → SCHEMA_ERROR, zero scritture.
 */

const API_V = [1];
const MAX_OPS = 20;
const MAX_SETS = 200;
const MAX_DELETED_SETS = 30;
const MAX_STR = 500;
const LOG_MAX_ROWS = 2500;
const PULL_TABS = ['Routine', 'Esercizi', 'Allenamenti', 'Serie'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function doPost(e) {
  const t0 = Date.now();
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (_) {
    return reply_({ ok: false, error: apiError_('BAD_REQUEST', 'JSON non valido') });
  }
  if (!req || typeof req !== 'object') return reply_({ ok: false, error: apiError_('BAD_REQUEST', 'body non valido') });

  // 1. Token: prima di tutto, nessun lock e nessuna lettura del foglio prima. Risposta fissa.
  const expected = PropertiesService.getScriptProperties().getProperty('TOKEN') || '';
  if (!safeEq_(String(req.token || ''), expected)) {
    return reply_({ ok: false, error: apiError_('UNAUTHORIZED', '') });
  }
  const reqId = typeof req.reqId === 'string' ? req.reqId.slice(0, 64) : '';

  // 2. Forma della richiesta
  if (API_V.indexOf(req.v) < 0) return reply_({ reqId: reqId, ok: false, error: apiError_('VERSION_MISMATCH', 'v=' + req.v + ', attese ' + API_V.join(',')) });
  const ops = req.ops === undefined ? [] : req.ops;
  if (!Array.isArray(ops) || ops.length > MAX_OPS) return reply_({ reqId: reqId, ok: false, error: apiError_('BAD_REQUEST', 'ops: array di 0..' + MAX_OPS) });
  if (req.pull !== undefined) {
    const pe = validatePull_(req.pull);
    if (pe) return reply_({ reqId: reqId, ok: false, error: pe });
  }

  // 3. Lock
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return reply_({ reqId: reqId, ok: false, error: apiError_('LOCK_TIMEOUT', '') });

  const ss = SpreadsheetApp.getActive();
  const warnings = [];
  let written = 0;
  let trashed = 0;
  try {
    const A = openTable_(ss, 'Allenamenti');
    const S = openTable_(ss, 'Serie');
    const results = [];
    const trash = [];

    for (const op of ops) {
      const err = validateOp_(op);
      if (err) { results.push({ opId: op && typeof op.opId === 'string' ? op.opId : null, ok: false, error: err }); continue; }
      const wid = op.type === 'saveWorkout' ? op.workout.id : op.id;
      const rev = op.type === 'saveWorkout' ? op.workout.rev_app : op.rev_app;
      const acked = allIds_(op);
      const row = A.idx[wid];
      if (row > 0) {
        const revOnSheet = Number(A.sheet.getRange(row, A.col.rev_app + 1).getValue()) || 0;
        if (revOnSheet >= rev) { results.push({ opId: op.opId, ok: true, acked: acked, stale: true }); continue; }
      }
      if (op.type === 'deleteWorkout') {
        trash.push({ t: A, id: wid, opId: op.opId });
        idsWhere_(S, 'allenamento_id', wid).forEach(function (sid) { trash.push({ t: S, id: sid, opId: op.opId }); });
      } else {
        upsert_(A, op.workout);
        op.sets.forEach(function (s) { upsert_(S, s); });
        written += 1 + op.sets.length;
        op.deletedSetIds.forEach(function (sid) { trash.push({ t: S, id: sid, opId: op.opId }); });
      }
      results.push({ opId: op.opId, ok: true, acked: acked });
    }

    flushAppends_(A);
    flushAppends_(S);
    trashed = moveToTrash_(ss, trash, warnings);
    SpreadsheetApp.flush();

    const pull = req.pull ? readTabs_(ss, req.pull, warnings) : undefined;
    log_(ss, reqId, ops.length, written, trashed, 'ok', Date.now() - t0);
    const out = { reqId: reqId, ok: true, results: results };
    if (pull) out.pull = pull;
    if (warnings.length) out.warnings = warnings;
    return reply_(out);
  } catch (x) {
    const code = x && x.code === 'SCHEMA_ERROR' ? 'SCHEMA_ERROR' : 'INTERNAL';
    const message = x && x.message ? x.message : String(x);
    try { log_(ss, reqId, ops.length, written, trashed, code + ': ' + message, Date.now() - t0); } catch (_) { /* log best-effort */ }
    return reply_({ reqId: reqId, ok: false, error: apiError_(code, message) });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Validazione (whitelist)
// ---------------------------------------------------------------------------

function validatePull_(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.tabs)) return apiError_('BAD_REQUEST', 'pull.tabs mancante');
  for (const t of p.tabs) if (PULL_TABS.indexOf(t) < 0) return apiError_('BAD_REQUEST', 'pull: tab non ammesso ' + t);
  if (p.da !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(p.da))) return apiError_('BAD_REQUEST', 'pull.da: YYYY-MM-DD');
  return null;
}

function validateOp_(op) {
  const bad = function (field, msg) { return apiError_('VALIDATION_ERROR', msg, field); };
  if (!op || typeof op !== 'object') return bad('op', 'op non valida');
  if (!isUuid_(op.opId)) return bad('opId', 'opId non UUID');
  if (op.type === 'deleteWorkout') {
    if (!isUuid_(op.id)) return bad('id', 'id non UUID');
    if (!isPosInt_(op.rev_app)) return bad('rev_app', 'rev_app intero > 0');
    return null;
  }
  if (op.type !== 'saveWorkout') return bad('type', 'type sconosciuto');
  const w = op.workout;
  if (!w || typeof w !== 'object') return bad('workout', 'workout mancante');
  if (!isUuid_(w.id)) return bad('workout.id', 'id non UUID');
  if (!isIso_(w.data)) return bad('workout.data', 'data ISO');
  if (w.fine != null && w.fine !== '' && !isIso_(w.fine)) return bad('workout.fine', 'data ISO');
  if (!isStr_(w.nome, true)) return bad('workout.nome', 'testo obbligatorio ≤ ' + MAX_STR);
  if (!isStr_(w.routine) || !isStr_(w.note)) return bad('workout', 'testo ≤ ' + MAX_STR);
  if (w.durata_min != null && !(isInt_(w.durata_min) && w.durata_min >= 0 && w.durata_min <= 1440)) return bad('workout.durata_min', '0..1440');
  if (!isPosInt_(w.rev_app)) return bad('workout.rev_app', 'intero > 0');
  if (!Array.isArray(op.sets) || op.sets.length > MAX_SETS) return bad('sets', 'array di 0..' + MAX_SETS);
  if (!Array.isArray(op.deletedSetIds) || op.deletedSetIds.length > MAX_DELETED_SETS) return bad('deletedSetIds', 'array di 0..' + MAX_DELETED_SETS);
  for (const id of op.deletedSetIds) if (!isUuid_(id)) return bad('deletedSetIds', 'id non UUID');
  for (let i = 0; i < op.sets.length; i++) {
    const s = op.sets[i];
    const f = function (k) { return 'sets[' + i + '].' + k; };
    if (!s || typeof s !== 'object') return bad(f(''), 'serie non valida');
    if (!isUuid_(s.id)) return bad(f('id'), 'id non UUID');
    if (s.allenamento_id !== w.id) return bad(f('allenamento_id'), 'non coincide con workout.id');
    if (!isIso_(s.data)) return bad(f('data'), 'data ISO');
    if (!isStr_(s.esercizio, true)) return bad(f('esercizio'), 'testo obbligatorio');
    if (!isStr_(s.esercizio_id) || !isStr_(s.allenamento) || !isStr_(s.superserie) || !isStr_(s.note)) return bad(f(''), 'testo ≤ ' + MAX_STR);
    if (!isPosInt_(s.ordine)) return bad(f('ordine'), 'intero ≥ 1');
    if (!isPosInt_(s.n)) return bad(f('n'), 'intero ≥ 1');
    if (TIPI_SERIE.indexOf(s.tipo) < 0) return bad(f('tipo'), TIPI_SERIE.join('|'));
    if (s.kg != null && !(typeof s.kg === 'number' && s.kg >= 0 && s.kg <= 1000)) return bad(f('kg'), '0..1000 o null');
    if (s.reps != null && !(isInt_(s.reps) && s.reps >= 0 && s.reps <= 1000)) return bad(f('reps'), 'intero 0..1000 o null');
    if (s.rpe != null && !(typeof s.rpe === 'number' && s.rpe >= 1 && s.rpe <= 10)) return bad(f('rpe'), '1..10 o null');
    if (s.completata_il != null && s.completata_il !== '' && !isIso_(s.completata_il)) return bad(f('completata_il'), 'data ISO');
  }
  return null;
}

function allIds_(op) {
  if (op.type === 'deleteWorkout') return [op.id];
  return [op.workout.id].concat(op.sets.map(function (s) { return s.id; }), op.deletedSetIds);
}

// ---------------------------------------------------------------------------
// Tabelle: colonne per intestazione, indice id → riga
// ---------------------------------------------------------------------------

function openTable_(ss, name) {
  const sheet = ss.getSheetByName(name);
  if (!sheet) throw schemaError_('manca il tab ' + name + ' (riesegui setup())');
  const col = headerIndex_(sheet);
  for (const c of SCHEMA[name].cols) {
    if (!(c[0] in col)) throw schemaError_(name + ": manca '" + c[0] + "' (riesegui setup())");
  }
  const t = { name: name, sheet: sheet, col: col, width: sheet.getLastColumn(), idx: {}, appends: [], pending: {} };
  reindex_(t);
  return t;
}

function reindex_(t) {
  t.idx = {};
  const last = t.sheet.getLastRow();
  if (last < 2) return;
  const ids = t.sheet.getRange(2, t.col.id + 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    const id = String(ids[i][0] || '');
    if (id && !(id in t.idx)) t.idx[id] = i + 2;
  }
}

/** Righe esistenti: read-modify-write delle sole colonne note presenti nell'oggetto. Nuove: accodate. */
function upsert_(t, obj) {
  const known = SCHEMA[t.name].cols;
  const row = t.idx[obj.id];
  let line;
  if (row > 0) {
    line = t.sheet.getRange(row, 1, 1, t.width).getValues()[0];
  } else if (t.pending[obj.id]) {
    line = t.pending[obj.id];
  } else {
    line = new Array(t.width).fill('');
  }
  for (const c of known) {
    const h = c[0];
    if (!Object.prototype.hasOwnProperty.call(obj, h)) continue;
    line[t.col[h]] = toCell_(obj[h], c[1]);
  }
  if (row > 0) {
    t.sheet.getRange(row, 1, 1, t.width).setValues([line]);
  } else if (!t.pending[obj.id]) {
    t.pending[obj.id] = line;
    t.appends.push(line);
  }
}

function flushAppends_(t) {
  if (!t.appends.length) return;
  const start = t.sheet.getLastRow() + 1;
  t.sheet.getRange(start, 1, t.appends.length, t.width).setValues(t.appends);
  t.appends.forEach(function (line, i) { t.idx[String(line[t.col.id])] = start + i; });
  t.appends = [];
  t.pending = {};
}

function idsWhere_(t, header, value) {
  const last = t.sheet.getLastRow();
  if (last < 2) return [];
  const width = t.width;
  const rows = t.sheet.getRange(2, 1, last - 1, width).getValues();
  const out = [];
  rows.forEach(function (r) { if (String(r[t.col[header]]) === value && r[t.col.id]) out.push(String(r[t.col.id])); });
  return out;
}

/**
 * Copia ogni riga in _Cestino (riga_json con tutte le colonne, anche quelle personali),
 * poi la elimina. Prima di eliminare rilegge la cella id: se non coincide (foglio riordinato
 * a mano) ricostruisce l'indice e riprova una volta, altrimenti salta con una warning.
 * Id assente = già cancellato = successo. Eliminazione dal basso verso l'alto.
 */
function moveToTrash_(ss, items, warnings) {
  if (!items.length) return 0;
  const bin = ss.getSheetByName('_Cestino');
  if (!bin) throw schemaError_('manca il tab _Cestino (riesegui setup())');
  const now = new Date();
  const toDelete = {}; // nome tab → {t, rows: []}
  const binRows = [];
  const seen = {};
  for (const it of items) {
    const key = it.t.name + ':' + it.id;
    if (seen[key]) continue;
    seen[key] = true;
    let row = it.t.idx[it.id];
    if (!(row > 0)) continue;
    let cell = String(it.t.sheet.getRange(row, it.t.col.id + 1).getValue());
    if (cell !== it.id) {
      reindex_(it.t);
      row = it.t.idx[it.id];
      cell = row > 0 ? String(it.t.sheet.getRange(row, it.t.col.id + 1).getValue()) : '';
      if (cell !== it.id) {
        if (row > 0) warnings.push({ tab: it.t.name, id: it.id, msg: 'id non trovato alla riga attesa: cancellazione saltata' });
        continue;
      }
    }
    const values = it.t.sheet.getRange(row, 1, 1, it.t.width).getValues()[0];
    const head = it.t.sheet.getRange(1, 1, 1, it.t.width).getValues()[0];
    const obj = {};
    head.forEach(function (h, i) { if (h !== '') obj[h] = cellOut_(values[i]); });
    binRows.push([now, sanitize_(it.opId), it.t.name, it.id, JSON.stringify(obj)]);
    (toDelete[it.t.name] = toDelete[it.t.name] || { t: it.t, rows: [] }).rows.push(row);
  }
  if (binRows.length) {
    const bcol = headerIndex_(bin);
    const w = bin.getLastColumn();
    const lines = binRows.map(function (r) {
      const line = new Array(w).fill('');
      ['quando', 'opId', 'tab', 'id', 'riga_json'].forEach(function (h, i) { line[bcol[h]] = r[i]; });
      return line;
    });
    bin.getRange(bin.getLastRow() + 1, 1, lines.length, w).setValues(lines);
  }
  let n = 0;
  Object.keys(toDelete).forEach(function (name) {
    const g = toDelete[name];
    g.rows.sort(function (a, b) { return b - a; }).forEach(function (r) { g.t.sheet.deleteRow(r); n++; });
    reindex_(g.t);
  });
  return n;
}

// ---------------------------------------------------------------------------
// Pull
// ---------------------------------------------------------------------------

function readTabs_(ss, pull, warnings) {
  const out = {};
  const da = pull.da ? new Date(pull.da + 'T00:00:00') : null;
  for (const name of pull.tabs) {
    const sh = ss.getSheetByName(name);
    if (!sh) { warnings.push({ tab: name, msg: 'tab assente' }); continue; }
    if (name === 'Esercizi') fillMissingExerciseIds_(sh);
    const last = sh.getLastRow();
    const width = sh.getLastColumn();
    if (!width) { out[name] = { headers: [], rows: [] }; continue; }
    const headers = sh.getRange(1, 1, 1, width).getValues()[0].map(String);
    let rows = last > 1 ? sh.getRange(2, 1, last - 1, width).getValues() : [];
    rows = rows.filter(function (r) { return r.some(function (v) { return v !== '' && v !== null; }); });
    if (da && (name === 'Allenamenti' || name === 'Serie')) {
      const di = headers.indexOf('data');
      rows = rows.filter(function (r) { return !isDate_(r[di]) || r[di] >= da; });
    }
    out[name] = { headers: headers, rows: rows.map(function (r) { return r.map(cellOut_); }) };
  }
  return out;
}

/** Esercizi aggiunti a mano senza id: assegna slug(nome), univoco. Non tocca mai un id esistente. */
function fillMissingExerciseIds_(sh) {
  const col = headerIndex_(sh);
  if (!('id' in col) || !('nome' in col)) return;
  const last = sh.getLastRow();
  if (last < 2) return;
  const ids = sh.getRange(2, col.id + 1, last - 1, 1).getValues();
  const names = sh.getRange(2, col.nome + 1, last - 1, 1).getValues();
  const used = {};
  ids.forEach(function (r) { if (r[0]) used[String(r[0])] = true; });
  let changed = false;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] || !names[i][0]) continue;
    const base = slug_(String(names[i][0])) || 'esercizio';
    let id = base;
    for (let k = 2; used[id]; k++) id = base + '-' + k;
    used[id] = true;
    ids[i][0] = id;
    changed = true;
  }
  if (changed) sh.getRange(2, col.id + 1, ids.length, 1).setValues(ids);
}

// ---------------------------------------------------------------------------
// _Log
// ---------------------------------------------------------------------------

function log_(ss, reqId, ops, written, trashed, esito, ms) {
  const sh = ss.getSheetByName('_Log');
  if (!sh) return;
  const col = headerIndex_(sh);
  const w = sh.getLastColumn();
  const line = new Array(w).fill('');
  const vals = { quando: new Date(), reqId: sanitize_(reqId), ops: ops, scritte: written, cestinate: trashed, esito: sanitize_(esito), ms: ms };
  Object.keys(vals).forEach(function (h) { if (h in col) line[col[h]] = vals[h]; });
  sh.getRange(sh.getLastRow() + 1, 1, 1, w).setValues([line]);
  if (sh.getLastRow() - 1 > LOG_MAX_ROWS) sh.deleteRows(2, 500);
}

// ---------------------------------------------------------------------------
// Conversioni e utilità
// ---------------------------------------------------------------------------

/** Valore JSON → cella. Date ISO → Date vera; testo → sanitizzato; null → vuoto. */
function toCell_(v, type) {
  if (v === null || v === undefined) return '';
  if (type === T.DATETIME) {
    if (v === '') return '';
    const d = new Date(v);
    return isNaN(d.getTime()) ? '' : d;
  }
  if (type === T.TEXT) return sanitize_(v);
  return v;
}

/** Cella → JSON. Date → ISO; vuoto → null. */
function cellOut_(v) {
  if (isDate_(v)) return v.toISOString();
  if (v === '' || v === undefined) return null;
  return v;
}

/** Formula injection: testo che inizia con = + - @ (o tab/a capo) scritto come testo. */
function sanitize_(s) {
  s = String(s).slice(0, MAX_STR);
  return /^[=+\-@\t\r\n]/.test(s) ? "'" + s : s;
}

function reply_(o) {
  o.app = 'palestra';
  o.v = API_V[API_V.length - 1];
  o.serverV = SERVER_V;
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function apiError_(code, message, field) {
  const e = { code: code, message: message || '' };
  if (field) e.field = field;
  return e;
}

function schemaError_(message) {
  const e = new Error(message);
  e.code = 'SCHEMA_ERROR';
  return e;
}

function safeEq_(a, b) {
  if (!a || !b) return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function isUuid_(s) { return typeof s === 'string' && UUID_RE.test(s); }
function isInt_(n) { return typeof n === 'number' && Number.isInteger(n); }
function isPosInt_(n) { return isInt_(n) && n >= 1; }
function isStr_(s, required) {
  if (s === undefined || s === null) return !required;
  return typeof s === 'string' && s.length <= MAX_STR && (!required || s.trim() !== '');
}
function isIso_(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(s) && !isNaN(new Date(s).getTime()); }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }

function slug_(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
