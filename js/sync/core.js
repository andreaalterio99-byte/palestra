// Logica pura della sync lato client (nessun IndexedDB, nessuna rete): testata in tests/sync.test.js.
// Contratto: apps-script/Sync.gs · Algoritmo: round3/architect.md §4.
//
// Stato locale (specchio degli store IndexedDB):
//   workouts:   [{...WorkoutRow, _dirty, _seq}]
//   sets:       [{...SetRow, _dirty, _seq}]
//   tombstones: [{id, kind: 'set'|'workout', allenamento_id, _seq}]
//   seq:        contatore monotono del telefono (meta.seq)

export const API_V = 1;
export const MAX_OPS = 20;
export const MAX_DELETED_SETS = 30;

const strip = (row) => Object.fromEntries(Object.entries(row).filter(([k, v]) => !k.startsWith('_') && v !== undefined));

/**
 * Prepara il batch da inviare. Ogni allenamento con righe dirty o tombstone diventa un'op.
 * L'op porta lo stato completo delle righe non confermate, quindi riapplicarla è innocuo.
 * @returns {{sentSeq:number, ops:object[], sentIds:string[], more:boolean}}
 */
export function buildBatch({ workouts, sets, tombstones, seq }, newId) {
  const sentSeq = seq;
  const byWorkout = new Map();
  const touch = (wid) => {
    if (!byWorkout.has(wid)) byWorkout.set(wid, { sets: [], deleted: [], deleteWorkout: false, maxSeq: 0 });
    return byWorkout.get(wid);
  };
  for (const w of workouts) if (w._dirty) touch(w.id).maxSeq = Math.max(touch(w.id).maxSeq, w._seq || 0);
  for (const s of sets) if (s._dirty) { const e = touch(s.allenamento_id); e.sets.push(s); e.maxSeq = Math.max(e.maxSeq, s._seq || 0); }
  for (const t of tombstones) {
    const e = touch(t.kind === 'workout' ? t.id : t.allenamento_id);
    if (t.kind === 'workout') e.deleteWorkout = true; else e.deleted.push(t.id);
    e.maxSeq = Math.max(e.maxSeq, t._seq || 0);
  }
  const wById = new Map(workouts.map((w) => [w.id, w]));
  // Prima gli allenamenti con le modifiche più vecchie: nessuno resta indietro per sempre.
  const entries = [...byWorkout.entries()].sort((a, b) => a[1].maxSeq - b[1].maxSeq);
  const ops = [];
  const sentIds = [];
  let more = false;
  for (const [wid, e] of entries) {
    if (ops.length >= MAX_OPS) { more = true; break; }
    if (e.deleteWorkout) {
      ops.push({ opId: newId(), type: 'deleteWorkout', id: wid, rev_app: sentSeq });
      sentIds.push(wid);
      continue;
    }
    const w = wById.get(wid);
    if (!w) continue; // serie orfane: il workout è stato rimosso localmente senza tombstone (non dovrebbe succedere)
    const deleted = e.deleted.slice(0, MAX_DELETED_SETS);
    if (e.deleted.length > MAX_DELETED_SETS) more = true;
    ops.push({ opId: newId(), type: 'saveWorkout', workout: { ...strip(w), rev_app: sentSeq }, sets: e.sets.map(strip), deletedSetIds: deleted });
    sentIds.push(wid, ...e.sets.map((s) => s.id), ...deleted);
  }
  return { sentSeq, ops, sentIds, more };
}

/**
 * Verifica a livello di richiesta (ack rigoroso). Tutto ciò che non è esattamente la risposta
 * attesa è un fallimento: nessuna riga perde il flag dirty.
 * @returns {{ok:true, body} | {ok:false, kind:string, code?:string, detail:string}}
 */
export function checkResponse(res, reqId) {
  if (res.fetchError) return { ok: false, kind: 'network', detail: res.fetchError };
  let body;
  try { body = JSON.parse(res.text); } catch { return { ok: false, kind: 'not-json', detail: `HTTP ${res.status}` }; }
  if (!body || body.app !== 'palestra') return { ok: false, kind: 'wrong-app', detail: 'risposta di un altro servizio' };
  if (body.ok !== true) {
    const code = body.error?.code ?? 'ERRORE';
    return { ok: false, kind: 'server', code, detail: body.error?.message ?? '' };
  }
  if (body.reqId !== reqId) return { ok: false, kind: 'wrong-req', detail: 'reqId diverso' };
  if (!Array.isArray(body.results)) return { ok: false, kind: 'bad-body', detail: 'results mancante' };
  return { ok: true, body };
}

/**
 * Applica le conferme per singolo id. Una riga perde _dirty solo se:
 * l'op è ok, il suo id è in `acked`, e non è stata modificata durante il volo (_seq ≤ sentSeq).
 * @returns {{clean:Set<string>, dropTombstones:Set<string>, invalid:{opId, error}[]}}
 */
export function applyAck({ workouts, sets, tombstones }, ops, results, sentSeq) {
  const acked = new Set();
  const invalid = [];
  const opById = new Map(ops.map((o) => [o.opId, o]));
  for (const r of results) {
    if (!opById.has(r.opId)) continue; // risultato per un'op mai inviata: ignorato
    if (r.ok && Array.isArray(r.acked)) r.acked.forEach((id) => acked.add(id));
    else if (!r.ok) invalid.push({ opId: r.opId, error: r.error });
  }
  const clean = new Set();
  for (const row of [...workouts, ...sets]) {
    if (row._dirty && acked.has(row.id) && (row._seq ?? 0) <= sentSeq) clean.add(row.id);
  }
  const dropTombstones = new Set(tombstones.filter((t) => acked.has(t.id) && (t._seq ?? 0) <= sentSeq).map((t) => t.id));
  return { clean, dropTombstones, invalid };
}

/**
 * Applica uno snapshot dello storico (Allenamenti o Serie) scaricato con "Ricarica storico".
 * - le righe locali dirty non vengono mai sovrascritte né rimosse;
 * - le righe del foglio sostituiscono quelle locali con lo stesso id;
 * - righe locali pulite assenti dal foglio (nella finestra `da`) = cancellate a mano → rimosse,
 *   ma se sono troppe (> 20 o > 10% della finestra) serve conferma esplicita.
 * @returns {{upserts:object[], removals:string[], needsConfirm:boolean, reason?:string}}
 */
export function mergeSnapshot(localRows, sheetRows, { inWindow = () => true, idFor = (r) => r.id } = {}) {
  const sheetById = new Map();
  for (const r of sheetRows) sheetById.set(idFor(r), r);
  const localById = new Map(localRows.map((r) => [r.id, r]));
  const upserts = [];
  for (const [id, r] of sheetById) {
    const loc = localById.get(id);
    if (loc?._dirty) continue;
    upserts.push({ ...r, id, _dirty: false });
  }
  const windowRows = localRows.filter((r) => inWindow(r));
  const removals = windowRows.filter((r) => !r._dirty && !sheetById.has(r.id)).map((r) => r.id);
  const tooMany = removals.length > 20 || removals.length > 0.1 * windowRows.length;
  return {
    upserts,
    removals,
    needsConfirm: tooMany,
    reason: tooMany ? `Il foglio ha ${removals.length} righe in meno di quelle sul telefono.` : undefined,
  };
}

/** Id locale stabile per una riga scritta a mano nel foglio (senza id): sola lettura. */
export function manualId(row) {
  const key = [row.data, row.allenamento, row.esercizio, row.n].map((v) => String(v ?? '')).join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `m:${h.toString(16).padStart(8, '0')}`;
}

/**
 * Stato per l'indicatore unico (US-012, Artisan R3 §2).
 * @returns {{state:'locale'|'invio'|'coda'|'ok'|'errore', pending:number, label:string, stale:boolean}}
 */
export function syncState({ pending, inFlight, lastError, oldestDirtyAt, workoutActive, now = Date.now() }) {
  const stale = pending > 0 && oldestDirtyAt != null && now - oldestDirtyAt > 24 * 3600 * 1000;
  const blocking = lastError && ['UNAUTHORIZED', 'SCHEMA_ERROR', 'VERSION_MISMATCH', 'wrong-app', 'not-json'].includes(lastError);
  if ((blocking || stale) && !workoutActive) {
    return { state: 'errore', pending, stale, label: blocking ? 'Errore · tocca' : `Non inviati da oltre 24 h · ${pending}` };
  }
  if (inFlight) return { state: 'invio', pending, stale, label: 'Invio…' };
  if (workoutActive) return { state: 'locale', pending, stale, label: '' }; // durante l'allenamento: silenzio
  if (pending > 0) return { state: 'coda', pending, stale, label: `In coda · ${pending}` };
  return { state: 'ok', pending: 0, stale: false, label: 'Inviato al foglio' };
}

/** Backoff dei tentativi: 5 s → 15 s → 60 s → 5 min (poi resta a 5 min). */
export function backoffMs(attempt) {
  return [5000, 15000, 60000, 300000][Math.min(Math.max(attempt, 0), 3)];
}
