// IndexedDB minimale (nessuna libreria). Ogni scrittura dell'app passa da tx(): una transazione,
// tutto o niente.
//
// Store:
//   meta        chiave → valore (seq, config, active, routines, exercisesSheet, lastOkAt, …)
//   workouts    righe Allenamenti  {…, _dirty: 0|1, _seq, _dirtyAt}
//   sets        righe Serie        {…, _dirty: 0|1, _seq, _dirtyAt}   indici: allenamento_id, esercizio_id, _dirty
//   tombstones  {id, kind: 'set'|'workout', allenamento_id, _seq}

const DB_NAME = 'palestra';
const DB_V = 1;
let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_V);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('workouts')) {
        const w = db.createObjectStore('workouts', { keyPath: 'id' });
        w.createIndex('_dirty', '_dirty');
        w.createIndex('data', 'data');
      }
      if (!db.objectStoreNames.contains('sets')) {
        const s = db.createObjectStore('sets', { keyPath: 'id' });
        s.createIndex('allenamento_id', 'allenamento_id');
        s.createIndex('esercizio_id', 'esercizio_id');
        s.createIndex('_dirty', '_dirty');
      }
      if (!db.objectStoreNames.contains('tombstones')) db.createObjectStore('tombstones', { keyPath: 'id' });
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Database bloccato da un\'altra scheda aperta'));
  });
  return dbPromise;
}

export const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

/** Wrapper con promise per uno store dentro una transazione. */
function wrap(store) {
  return {
    get: (k) => req(store.get(k)),
    getAll: (q) => req(store.getAll(q)),
    put: (v, k) => req(k === undefined ? store.put(v) : store.put(v, k)),
    delete: (k) => req(store.delete(k)),
    clear: () => req(store.clear()),
    count: () => req(store.count()),
    byIndex: (name, value) => req(store.index(name).getAll(value)),
    raw: store,
  };
}

/**
 * Esegue fn dentro una transazione. fn riceve {nomeStore: wrapper}. Si risolve con il valore
 * di fn solo quando la transazione è completata (dati su disco); rifiuta se viene annullata.
 */
export async function tx(stores, mode, fn) {
  const db = await openDb();
  const names = Array.isArray(stores) ? stores : [stores];
  const t = db.transaction(names, mode);
  const done = new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transazione annullata'));
  });
  const wrapped = Object.fromEntries(names.map((n) => [n, wrap(t.objectStore(n))]));
  let result;
  try {
    result = await fn(wrapped);
  } catch (e) {
    try { t.abort(); } catch { /* già chiusa */ }
    await done.catch(() => {});
    throw e;
  }
  await done;
  return result;
}

export const getMeta = (key) => tx('meta', 'readonly', (s) => s.meta.get(key));
export const setMeta = (key, value) => tx('meta', 'readwrite', (s) => (value === undefined ? s.meta.delete(key) : s.meta.put(value, key)));
