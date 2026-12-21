// Motore di sync: collega la logica pura (core.js) a IndexedDB e alla rete.
// Un solo invio alla volta; trigger: spunta (debounce), Termina, apertura, ritorno in primo piano,
// evento online, pulsante. Backoff 5 s → 5 min sui fallimenti.

import { tx, getMeta, setMeta } from '../db.js';
import { buildBatch, checkResponse, applyAck, backoffMs, API_V } from './core.js';
import { uuid } from '../lib/config.js';

const TIMEOUT_MS = 25000;

const state = {
  inFlight: false,
  attempt: 0,
  lastError: null, // codice: UNAUTHORIZED, SCHEMA_ERROR, network, not-json, …
  lastErrorDetail: '',
  lastOkAt: null,
  retryTimer: null,
  debounceTimer: null,
  configured: false,
};
const listeners = new Set();

export const syncStatus = () => ({ ...state });
export function onSyncChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((fn) => { try { fn(syncStatus()); } catch (e) { console.error(e); } });

export async function initSync() {
  state.lastOkAt = (await getMeta('lastOkAt')) ?? null;
  state.configured = !!(await getMeta('config'));
  emit();
}

/** Richiesta di sync con attesa (debounce): più tocchi ravvicinati = un solo invio. */
export function requestSync(delayMs = 4000) {
  clearTimeout(state.debounceTimer);
  state.debounceTimer = setTimeout(() => { syncNow().catch((e) => console.error(e)); }, delayMs);
}

async function post(url, body) {
  const ctrl = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? null : new AbortController();
  const signal = ctrl ? ctrl.signal : AbortSignal.timeout(TIMEOUT_MS);
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      cache: 'no-store',
      signal,
    });
    return { status: r.status, text: await r.text() };
  } catch (e) {
    return { fetchError: e && e.name === 'TimeoutError' ? 'timeout' : String(e && e.message || e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Ping GET: verifica che l'URL sia lo script giusto (senza token). */
export async function ping(url) {
  try {
    const r = await fetch(`${url}?action=ping`, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined });
    const text = await r.text();
    const body = JSON.parse(text);
    return body && body.app === 'palestra' ? { ok: true, serverV: body.serverV } : { ok: false, kind: 'wrong-app' };
  } catch (e) {
    return { ok: false, kind: e instanceof SyntaxError ? 'not-json' : 'network', detail: String(e.message || e) };
  }
}

/**
 * Invia la coda e, se richiesto, scarica dei tab.
 * @param {{pull?: {tabs:string[], da?:string}, config?: {url, token}}} opts
 * @returns {Promise<{ok:boolean, sent:number, pull?:object, error?:string, detail?:string, skipped?:boolean}>}
 */
export async function syncNow({ pull = null, config = null } = {}) {
  clearTimeout(state.debounceTimer);
  if (state.inFlight) return { ok: false, skipped: true, error: 'busy' };
  const cfg = config || (await getMeta('config'));
  state.configured = !!cfg;
  if (!cfg) { emit(); return { ok: false, error: 'NO_CONFIG' }; }

  state.inFlight = true;
  emit();
  try {
    const local = await tx(['meta', 'workouts', 'sets', 'tombstones'], 'readonly', async (s) => ({
      seq: (await s.meta.get('seq')) || 0,
      workouts: await s.workouts.getAll(),
      sets: await s.sets.byIndex('_dirty', 1),
      tombstones: await s.tombstones.getAll(),
    }));
    // core.js vuole tutte le righe Allenamenti a cui si riferiscono serie dirty: le passiamo tutte.
    const batch = buildBatch(local, () => uuid());
    if (!batch.ops.length && !pull) {
      state.lastError = null;
      state.attempt = 0;
      return { ok: true, sent: 0 };
    }
    const reqId = uuid();
    const body = { v: API_V, token: cfg.token, reqId, ops: batch.ops };
    if (pull) body.pull = pull;
    const res = await post(cfg.url, body);
    const chk = checkResponse(res, reqId);
    if (!chk.ok) return fail(chk.code || chk.kind, chk.detail, batch.ops.length > 0);

    // Conferme: rilegge le righe dentro la transazione, così una modifica fatta durante l'invio resta dirty.
    const ids = new Set(batch.sentIds);
    const invalid = await tx(['meta', 'workouts', 'sets', 'tombstones'], 'readwrite', async (s) => {
      const ws = [];
      const ss = [];
      for (const id of ids) {
        const w = await s.workouts.get(id);
        if (w) ws.push(w);
        const x = await s.sets.get(id);
        if (x) ss.push(x);
      }
      const tomb = (await s.tombstones.getAll()).filter((t) => ids.has(t.id));
      const ack = applyAck({ workouts: ws, sets: ss, tombstones: tomb }, batch.ops, chk.body.results, batch.sentSeq);
      for (const w of ws) if (ack.clean.has(w.id)) { const { _dirtyAt, ...rest } = w; await s.workouts.put({ ...rest, _dirty: 0 }); }
      for (const x of ss) if (ack.clean.has(x.id)) { const { _dirtyAt, ...rest } = x; await s.sets.put({ ...rest, _dirty: 0 }); }
      for (const id of ack.dropTombstones) await s.tombstones.delete(id);
      const prevInvalid = (await s.meta.get('invalid')) || [];
      const sentW = new Set(batch.ops.map((o) => (o.type === 'saveWorkout' ? o.workout.id : o.id)));
      const keepOld = prevInvalid.filter((i) => !sentW.has(i.workoutId));
      const fresh = ack.invalid.map((i) => {
        const op = batch.ops.find((o) => o.opId === i.opId);
        return { workoutId: op ? (op.type === 'saveWorkout' ? op.workout.id : op.id) : null, nome: op?.workout?.nome || '', error: i.error, at: Date.now() };
      });
      const all = [...keepOld, ...fresh];
      await s.meta.put(all, 'invalid');
      await s.meta.put(Date.now(), 'lastOkAt');
      return fresh;
    });
    state.lastError = null;
    state.lastErrorDetail = '';
    state.attempt = 0;
    state.lastOkAt = Date.now();
    clearTimeout(state.retryTimer);
    if (batch.more) setTimeout(() => syncNow().catch(console.error), 500);
    return { ok: true, sent: batch.ops.length, pull: chk.body.pull, invalid, warnings: chk.body.warnings };
  } catch (e) {
    console.error(e);
    return fail('local', String(e && e.message || e), true);
  } finally {
    state.inFlight = false;
    emit();
  }
}

function fail(code, detail, retry) {
  state.lastError = code;
  state.lastErrorDetail = detail || '';
  if (retry && !['UNAUTHORIZED', 'SCHEMA_ERROR', 'VERSION_MISMATCH'].includes(code)) {
    const wait = backoffMs(state.attempt);
    state.attempt++;
    clearTimeout(state.retryTimer);
    state.retryTimer = setTimeout(() => syncNow().catch(console.error), wait);
  }
  return { ok: false, error: code, detail };
}

export async function saveConfig(cfg) {
  await setMeta('config', cfg);
  state.configured = !!cfg;
  state.lastError = null;
  state.attempt = 0;
  emit();
}
