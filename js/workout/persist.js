// Dal "cosa c'è ora nella sessione" al "cosa scrivere in IndexedDB". Pura: tests/persist.test.js.
//
// Regole (US-004):
//  - una riga cambiata (o nuova) diventa dirty con _seq = seq + 1;
//  - una riga identica a quella salvata non viene toccata (non rimanda dati già confermati);
//  - una serie che non c'è più (spunta tolta, serie eliminata) → tombstone, così il server la cancella;
//  - una serie che ricompare con lo stesso id → il tombstone viene rimosso;
//  - finché non c'è almeno una serie completata non si crea la riga Allenamenti.

const plain = (row) => {
  const o = {};
  for (const [k, v] of Object.entries(row || {})) if (!k.startsWith('_')) o[k] = v ?? null;
  return o;
};
const same = (a, b) => {
  const pa = plain(a);
  const pb = plain(b);
  const keys = new Set([...Object.keys(pa), ...Object.keys(pb)]);
  for (const k of keys) if ((pa[k] ?? null) !== (pb[k] ?? null)) return false;
  return true;
};

/**
 * @param {{workout, sets}} rows        righe calcolate dalla sessione (toRows)
 * @param {object|undefined} existingWorkout
 * @param {object[]} existingSets      righe già salvate per questo allenamento
 * @param {Set<string>} tombstoneIds   tombstone presenti
 * @returns {{changed:boolean, seq:number, putWorkout?, putSets:[], deleteSets:string[], addTombstones:[], dropTombstones:string[]}}
 */
export function planPersist({ rows, existingWorkout, existingSets, tombstoneIds = new Set(), seq, now = Date.now() }) {
  const nextSeq = seq + 1;
  const dirty = (row, prev) => ({ ...row, _dirty: 1, _seq: nextSeq, _dirtyAt: prev?._dirty ? prev._dirtyAt ?? now : now });
  const out = { changed: false, seq, putWorkout: undefined, putSets: [], deleteSets: [], addTombstones: [], dropTombstones: [] };

  const keepWorkout = existingWorkout || rows.sets.length > 0;
  if (keepWorkout && (!existingWorkout || !same(existingWorkout, rows.workout))) out.putWorkout = dirty(rows.workout, existingWorkout);

  const prevById = new Map(existingSets.map((s) => [s.id, s]));
  const nextIds = new Set();
  for (const s of rows.sets) {
    nextIds.add(s.id);
    const prev = prevById.get(s.id);
    if (!prev || !same(prev, s)) out.putSets.push(dirty(s, prev));
    if (tombstoneIds.has(s.id)) out.dropTombstones.push(s.id);
  }
  for (const prev of existingSets) {
    if (nextIds.has(prev.id)) continue;
    out.deleteSets.push(prev.id);
    out.addTombstones.push({ id: prev.id, kind: 'set', allenamento_id: prev.allenamento_id, _seq: nextSeq });
  }
  out.changed = !!(out.putWorkout || out.putSets.length || out.deleteSets.length || out.dropTombstones.length);
  if (out.changed) out.seq = nextSeq;
  return out;
}
