// Operazioni sui dati locali (IndexedDB). Ogni funzione che scrive usa una sola transazione.

import { tx, getMeta, setMeta } from './db.js';
import { toRows, prevFromRows } from './workout/session.js';
import { planPersist } from './workout/persist.js';
import { mergeSnapshot } from './sync/core.js';
import { isAssisted } from './lib/stats.js';

const ALL = ['meta', 'workouts', 'sets', 'tombstones'];

export { getMeta, setMeta };

/** Salva solo la sessione (valori digitati, timer): chiamata a ogni tasto, con debounce. */
export const saveActive = (session) => setMeta('active', session);

/**
 * Salva sessione + righe per il foglio in una transazione.
 * final: chiude l'allenamento (fine, durata) e cancella la sessione attiva.
 * @returns {Promise<{changed:boolean}>}
 */
export function persistSession(session, { final = false, fine = null, now = Date.now() } = {}) {
  return tx(ALL, 'readwrite', async (s) => {
    const seq = (await s.meta.get('seq')) || 0;
    const rows = toRows(session, { fine: final ? fine ?? now : null });
    const existingWorkout = await s.workouts.get(session.id);
    const existingSets = await s.sets.byIndex('allenamento_id', session.id);
    const tomb = await s.tombstones.getAll();
    const plan = planPersist({ rows, existingWorkout, existingSets, tombstoneIds: new Set(tomb.map((t) => t.id)), seq, now });
    if (plan.putWorkout) await s.workouts.put(plan.putWorkout);
    for (const row of plan.putSets) await s.sets.put(row);
    for (const id of plan.deleteSets) await s.sets.delete(id);
    for (const t of plan.addTombstones) await s.tombstones.put(t);
    for (const id of plan.dropTombstones) await s.tombstones.delete(id);
    if (plan.changed) await s.meta.put(plan.seq, 'seq');
    if (final) await s.meta.delete('active');
    else await s.meta.put(session, 'active');
    return { changed: plan.changed };
  });
}

/** Scarta l'allenamento in corso: se qualcosa era già stato salvato, lo cancella anche dal foglio. */
export function discardSession(session) {
  return tx(ALL, 'readwrite', async (s) => {
    const seq = (await s.meta.get('seq')) || 0;
    const w = await s.workouts.get(session.id);
    const sets = await s.sets.byIndex('allenamento_id', session.id);
    for (const x of sets) { await s.sets.delete(x.id); await s.tombstones.delete(x.id); }
    const tomb = await s.tombstones.getAll();
    for (const t of tomb) if (t.allenamento_id === session.id) await s.tombstones.delete(t.id);
    if (w) {
      await s.workouts.delete(session.id);
      await s.tombstones.put({ id: session.id, kind: 'workout', _seq: seq + 1 });
      await s.meta.put(seq + 1, 'seq');
    }
    await s.meta.delete('active');
  });
}

/** Serie dell'ultima volta per un esercizio (esclude l'allenamento indicato). */
export async function previousSets(ex, excludeWorkoutId) {
  return tx(['workouts', 'sets'], 'readonly', async (s) => {
    let rows = ex.id ? await s.sets.byIndex('esercizio_id', ex.id) : [];
    if (!rows.length) rows = (await s.sets.getAll()).filter((r) => r.esercizio === ex.nome);
    rows = rows.filter((r) => r.allenamento_id !== excludeWorkoutId);
    if (!rows.length) return [];
    const byW = new Map();
    for (const r of rows) {
      if (!byW.has(r.allenamento_id)) byW.set(r.allenamento_id, []);
      byW.get(r.allenamento_id).push(r);
    }
    let best = null;
    for (const [wid, list] of byW) {
      const w = await s.workouts.get(wid);
      const when = w?.data || list[0].data || '';
      if (!best || when > best.when) best = { when, list };
    }
    return prevFromRows(best.list);
  });
}

/** Esercizi usati di recente (id o nome), dal più recente. */
export async function recentExercises(limit = 8) {
  const sets = await tx('sets', 'readonly', (s) => s.sets.getAll());
  sets.sort((a, b) => String(b.completata_il || b.data).localeCompare(String(a.completata_il || a.data)));
  const out = [];
  const seen = new Set();
  for (const r of sets) {
    const k = r.esercizio_id || `nome:${r.esercizio}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ id: r.esercizio_id, nome: r.esercizio });
    if (out.length >= limit) break;
  }
  return out;
}

/** Storico: allenamenti con conteggi e stato di invio, dal più recente. */
export async function listWorkouts() {
  return tx(['workouts', 'sets', 'tombstones'], 'readonly', async (s) => {
    const [ws, sets, tomb] = await Promise.all([s.workouts.getAll(), s.sets.getAll(), s.tombstones.getAll()]);
    const info = new Map(ws.map((w) => [w.id, { serie: 0, pending: !!w._dirty }]));
    for (const x of sets) {
      const i = info.get(x.allenamento_id);
      if (!i) continue;
      i.serie++;
      if (x._dirty) i.pending = true;
    }
    for (const t of tomb) { const i = info.get(t.allenamento_id); if (i) i.pending = true; }
    return ws
      .map((w) => ({ ...w, ...info.get(w.id) }))
      .sort((a, b) => String(b.data).localeCompare(String(a.data)));
  });
}

export async function getWorkout(id) {
  return tx(['workouts', 'sets', 'tombstones'], 'readonly', async (s) => {
    const w = await s.workouts.get(id);
    if (!w) return null;
    const sets = await s.sets.byIndex('allenamento_id', id);
    const tomb = (await s.tombstones.getAll()).filter((t) => t.allenamento_id === id);
    return { workout: w, sets, pending: !!w._dirty || sets.some((x) => x._dirty) || tomb.length > 0 };
  });
}

/** Ultima data per routine (per "Ultima volta"). */
export async function lastByRoutine() {
  const ws = await tx('workouts', 'readonly', (s) => s.workouts.getAll());
  const m = {};
  for (const w of ws) if (w.routine && (!m[w.routine] || w.data > m[w.routine])) m[w.routine] = w.data;
  return m;
}

/** Contatori per Impostazioni e per l'indicatore di sync. */
export async function stats() {
  return tx(['workouts', 'sets', 'tombstones'], 'readonly', async (s) => {
    const [ws, sets, tomb] = await Promise.all([s.workouts.getAll(), s.sets.getAll(), s.tombstones.getAll()]);
    const dirtyW = new Set();
    let oldest = null;
    let setsDirty = 0;
    for (const w of ws) if (w._dirty) { dirtyW.add(w.id); oldest = Math.min(oldest ?? Infinity, w._dirtyAt ?? Infinity); }
    for (const x of sets) if (x._dirty) { setsDirty++; dirtyW.add(x.allenamento_id); oldest = Math.min(oldest ?? Infinity, x._dirtyAt ?? Infinity); }
    for (const t of tomb) dirtyW.add(t.kind === 'workout' ? t.id : t.allenamento_id);
    return {
      workouts: ws.length,
      sets: sets.length,
      setsConfirmed: sets.filter((x) => !x._dirty && !x._manual).length,
      setsDirty,
      pendingWorkouts: dirtyW.size,
      tombstones: tomb.length,
      oldestDirtyAt: Number.isFinite(oldest) ? oldest : null,
    };
  });
}

/**
 * Applica lo storico scaricato dal foglio. Le righe dirty non vengono mai toccate.
 * Se il foglio ha molte righe in meno, `confirm(reason)` decide se rimuoverle anche dal telefono.
 */
export async function applyHistory({ workouts, sets }, { da, confirm }) {
  const inWindow = (r) => !da || String(r.data) >= da;
  const local = await tx(['workouts', 'sets'], 'readonly', async (s) => ({ ws: await s.workouts.getAll(), ss: await s.sets.getAll() }));
  const active = await getMeta('active');
  const keep = (r) => active && (r.id === active.id || r.allenamento_id === active.id);
  const mw = mergeSnapshot(local.ws.filter((r) => !keep(r)), workouts, { inWindow });
  const ms = mergeSnapshot(local.ss.filter((r) => !keep(r)), sets, { inWindow });
  let removeOk = true;
  if (mw.needsConfirm || ms.needsConfirm) removeOk = await confirm(ms.reason || mw.reason);
  await tx(['workouts', 'sets'], 'readwrite', async (s) => {
    for (const r of mw.upserts) await s.workouts.put({ ...r, _dirty: 0 });
    for (const r of ms.upserts) await s.sets.put({ ...r, _dirty: 0 });
    if (removeOk) {
      for (const id of mw.removals) await s.workouts.delete(id);
      for (const id of ms.removals) await s.sets.delete(id);
    }
  });
  return { added: mw.upserts.length + ms.upserts.length, removed: removeOk ? mw.removals.length + ms.removals.length : 0 };
}

/** Backup completo: righe con id, senza la configurazione (il token non esce mai dal telefono). */
export async function exportBackup() {
  const data = await tx(['workouts', 'sets', 'tombstones'], 'readonly', async (s) => ({
    workouts: await s.workouts.getAll(),
    sets: await s.sets.getAll(),
    tombstones: await s.tombstones.getAll(),
  }));
  const strip = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_') || k === '_manual'));
  return {
    app: 'palestra',
    kind: 'backup',
    v: 1,
    exportedAt: new Date().toISOString(),
    workouts: data.workouts.map(strip),
    sets: data.sets.map(strip),
    tombstones: data.tombstones,
  };
}

/** Importa un backup: le righe diventano dirty e verranno (ri)scritte nel foglio, senza duplicati. */
export async function importBackup(json) {
  if (!json || json.app !== 'palestra' || json.kind !== 'backup' || !Array.isArray(json.workouts) || !Array.isArray(json.sets)) {
    throw new Error('Il file non è un backup di questa app.');
  }
  const now = Date.now();
  return tx(ALL, 'readwrite', async (s) => {
    const seq = ((await s.meta.get('seq')) || 0) + 1;
    let w = 0;
    let n = 0;
    for (const r of json.workouts) {
      if (!r || !r.id || !r.data) continue;
      await s.workouts.put({ ...r, _dirty: r._manual ? 0 : 1, _seq: seq, _dirtyAt: now });
      w++;
    }
    for (const r of json.sets) {
      if (!r || !r.id || !r.allenamento_id) continue;
      await s.sets.put({ ...r, _dirty: r._manual ? 0 : 1, _seq: seq, _dirtyAt: now });
      n++;
    }
    await s.meta.put(seq, 'seq');
    return { workouts: w, sets: n };
  });
}

/**
 * Righe Serie di un esercizio (chiave = id della libreria, oppure "nome:…" per gli esercizi liberi)
 * più la mappa degli allenamenti, per le statistiche.
 */
export async function exerciseData(key, nome = null) {
  return tx(['workouts', 'sets'], 'readonly', async (s) => {
    let rows;
    if (key.startsWith('nome:')) {
      const n = key.slice(5);
      rows = (await s.sets.getAll()).filter((r) => !r.esercizio_id && r.esercizio === n);
    } else {
      rows = await s.sets.byIndex('esercizio_id', key);
      // stesse serie scritte a mano nel foglio senza id esercizio ma con lo stesso nome
      if (nome) rows = rows.concat((await s.sets.getAll()).filter((r) => !r.esercizio_id && r.esercizio === nome));
    }
    const workouts = new Map();
    for (const r of rows) if (!workouts.has(r.allenamento_id)) workouts.set(r.allenamento_id, await s.workouts.get(r.allenamento_id));
    return { rows, workouts };
  });
}

/** Esercizi con almeno una serie: ultima data, numero di allenamenti, peso massimo. */
export async function exerciseIndex() {
  const { sets, ws } = await tx(['workouts', 'sets'], 'readonly', async (s) => ({ sets: await s.sets.getAll(), ws: await s.workouts.getAll() }));
  const wDate = new Map(ws.map((w) => [w.id, w.data]));
  const map = new Map();
  for (const r of sets) {
    const key = r.esercizio_id ? r.esercizio_id : `nome:${r.esercizio}`;
    if (!map.has(key)) map.set(key, { key, nome: r.esercizio, esercizio_id: r.esercizio_id || '', last: '', workouts: new Set(), maxKg: null });
    const e = map.get(key);
    const d = wDate.get(r.allenamento_id) || r.data || '';
    if (d > e.last) { e.last = d; e.nome = r.esercizio; }
    e.workouts.add(r.allenamento_id);
    if (r.tipo !== 'riscaldamento' && r.kg != null && (e.maxKg == null || (isAssisted(key) ? r.kg < e.maxKg : r.kg > e.maxKg))) e.maxKg = r.kg;
  }
  return [...map.values()].map((e) => ({ ...e, workouts: e.workouts.size })).sort((a, b) => b.last.localeCompare(a.last));
}
