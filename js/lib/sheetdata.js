// Conversione dei tab scaricati dal foglio (pull) in oggetti: routine, esercizi, storico.
// Funzioni pure, testate in tests/sheetdata.test.js.

import { norm } from './search.js';
import { manualId } from '../sync/core.js';

/** {headers, rows} → [{header: valore}] (righe completamente vuote escluse). */
export function tableToObjects(table) {
  if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows)) return [];
  const heads = table.headers.map((h) => String(h ?? '').trim());
  return table.rows
    .filter((r) => Array.isArray(r) && r.some((v) => v !== null && v !== ''))
    .map((r) => {
      const o = {};
      heads.forEach((h, i) => { if (h && !(h in o)) o[h] = r[i] ?? null; });
      return o;
    });
}

const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]/)).map((x) => String(x).trim()).filter(Boolean);
const numOrNull = (v) => {
  if (v === null || v === '' || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const truthy = (v) => v === true || /^(true|vero|sì|si|x|1)$/i.test(String(v ?? '').trim());

/**
 * Libreria: esercizi inclusi nell'app + tab Esercizi del foglio. Il foglio vince per id;
 * le righe del foglio senza id (non ancora assegnato dal server) sono aggiunte con id provvisorio.
 */
export function mergeExercises(bundled, sheetRows = []) {
  const byId = new Map(bundled.map((e) => [e.id, { ...e }]));
  for (const r of sheetRows) {
    const nome = String(r.nome ?? '').trim();
    if (!nome) continue;
    const id = String(r.id ?? '').trim() || `foglio:${norm(nome).replace(/ /g, '-')}`;
    const prev = byId.get(id) || {};
    byId.set(id, {
      ...prev,
      id,
      nome,
      gruppo: String(r.gruppo ?? prev.gruppo ?? '').trim(),
      secondari: r.secondari != null ? list(r.secondari) : prev.secondari || [],
      attrezzo: String(r.attrezzo ?? prev.attrezzo ?? '').trim(),
      tipo_misura: String(r.tipo_misura ?? prev.tipo_misura ?? 'peso_reps').trim() || 'peso_reps',
      alias: r.alias != null ? list(r.alias) : prev.alias || [],
      img: String(r.img ?? prev.img ?? '').trim(),
      nascosto: truthy(r.nascosto),
    });
  }
  return [...byId.values()];
}

/** Trova un esercizio della libreria dal testo della routine: id, nome o alias (senza accenti). */
export function resolveExercise(library, text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const q = norm(t);
  return (
    library.find((e) => e.id === t) ||
    library.find((e) => norm(e.nome) === q) ||
    library.find((e) => (e.alias || []).some((a) => norm(a) === q)) ||
    null
  );
}

/**
 * Tab Routine (formato long: una riga per esercizio) → routine ordinate.
 * Un esercizio sconosciuto resta nella routine con `unknown: true` (avviso, non scarto).
 */
export function parseRoutines(rows, library) {
  const map = new Map();
  rows.forEach((r, i) => {
    const nome = String(r.routine ?? '').trim();
    const esercizio = String(r.esercizio ?? '').trim();
    if (!nome || !esercizio) return;
    if (!map.has(nome)) map.set(nome, { nome, cartella: '', note: '', items: [], first: i });
    const rt = map.get(nome);
    const cartella = String(r.cartella ?? '').trim();
    if (cartella && !rt.cartella) rt.cartella = cartella;
    const ex = resolveExercise(library, esercizio);
    rt.items.push({
      ordine: numOrNull(r.ordine) ?? 1000 + i,
      riga: i,
      esercizio: ex ? ex.nome : esercizio,
      esercizio_id: ex ? ex.id : '',
      gruppo: ex?.gruppo || '',
      tipo_misura: ex?.tipo_misura || 'peso_reps',
      serie: numOrNull(r.serie),
      riscaldamento: numOrNull(r.riscaldamento),
      reps_min: numOrNull(r.reps_min),
      reps_max: numOrNull(r.reps_max),
      kg_target: numOrNull(r.kg_target),
      recupero_s: numOrNull(r.recupero_s),
      superserie: String(r.superserie ?? '').trim().toUpperCase(),
      note: String(r.note ?? '').trim(),
      unknown: !ex,
    });
  });
  const out = [...map.values()];
  for (const rt of out) rt.items.sort((a, b) => a.ordine - b.ordine || a.riga - b.riga);
  out.sort((a, b) => a.cartella.localeCompare(b.cartella, 'it') || a.first - b.first);
  return out.map(({ first, ...rt }) => rt);
}

const dayKey = (iso) => String(iso ?? '').slice(0, 10);

/**
 * Storico dal foglio (Allenamenti + Serie) → righe locali.
 * Righe scritte a mano senza id: id stabile `m:…` e `_manual: 1` (sola lettura). Le serie senza
 * allenamento_id sono raggruppate per giorno + nome allenamento; se manca la riga in Allenamenti
 * ne viene creata una sintetica.
 */
export function historyFromSheet(workoutRows, setRows) {
  const workouts = new Map();
  for (const r of workoutRows) {
    if (!r.data) continue;
    const manual = !r.id;
    const id = manual ? manualId({ data: dayKey(r.data), allenamento: r.nome }) : String(r.id);
    workouts.set(id, {
      id,
      data: r.data,
      nome: String(r.nome ?? '') || 'Allenamento',
      routine: String(r.routine ?? ''),
      durata_min: numOrNull(r.durata_min),
      note: String(r.note ?? ''),
      fine: r.fine || null,
      ...(manual ? { _manual: 1 } : {}),
    });
  }
  const sets = [];
  for (const r of setRows) {
    if (!r.data || !r.esercizio) continue;
    let wid = r.allenamento_id ? String(r.allenamento_id) : '';
    if (!wid) {
      wid = manualId({ data: dayKey(r.data), allenamento: r.allenamento });
      if (!workouts.has(wid)) {
        workouts.set(wid, { id: wid, data: r.data, nome: String(r.allenamento ?? '') || 'Allenamento', routine: '', durata_min: null, note: '', fine: null, _manual: 1 });
      }
    }
    const manual = !r.id;
    sets.push({
      id: manual ? manualId(r) : String(r.id),
      allenamento_id: wid,
      data: r.data,
      allenamento: String(r.allenamento ?? ''),
      ordine: numOrNull(r.ordine) ?? 1,
      esercizio: String(r.esercizio),
      esercizio_id: String(r.esercizio_id ?? ''),
      n: numOrNull(r.n) ?? 1,
      tipo: ['normale', 'riscaldamento', 'drop', 'cedimento'].includes(r.tipo) ? r.tipo : 'normale',
      kg: numOrNull(r.kg),
      reps: numOrNull(r.reps),
      rpe: numOrNull(r.rpe),
      superserie: String(r.superserie ?? ''),
      note: String(r.note ?? ''),
      completata_il: r.completata_il || null,
      ...(manual ? { _manual: 1 } : {}),
    });
  }
  return { workouts: [...workouts.values()], sets };
}
