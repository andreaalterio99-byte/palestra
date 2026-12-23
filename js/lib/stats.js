// Statistiche per esercizio: sessioni, metriche per il grafico, record. Funzioni pure (tests/stats.test.js).
// I riscaldamenti sono esclusi da tutte le statistiche.

/**
 * Massimale stimato (1RM) con la formula di Epley: kg × (1 + reps/30).
 * Fonte: B. Epley, "Poundage Chart", Boyd Epley Workout, 1985 (formula di letteratura, stima e non misura;
 * meno affidabile oltre ~10-12 ripetizioni).
 */
export function e1rm(kg, reps) {
  if (kg == null || reps == null || !(reps >= 1) || !(kg > 0)) return null;
  return reps === 1 ? kg : Math.round(kg * (1 + reps / 30) * 10) / 10;
}

/** Esercizi assistiti: i kg sono l'aiuto della macchina, quindi meno è meglio e volume/massimale non hanno senso. */
const ASSISTED = new Set(['trazioni-assistite-macchina', 'trazioni-supine-assistite-macchina']);
export const isAssisted = (id) => ASSISTED.has(id);
/** true se il peso a è migliore di b. */
const heavier = (a, b, assisted) => (assisted ? a < b : a > b);

/** Serie a migliore della serie b: peso (o meno aiuto), poi ripetizioni. */
export function betterSet(a, b) {
  if (!b) return true;
  const as = isAssisted(a.esercizio_id);
  const none = as ? Infinity : 0;
  const ka = a.kg ?? none; const kb = b.kg ?? none;
  return ka === kb ? (a.reps ?? 0) > (b.reps ?? 0) : heavier(ka, kb, as);
}

const work = (s) => s.tipo !== 'riscaldamento';

/** Chiave di un esercizio: id della libreria, oppure il nome per gli esercizi liberi. */
export const exerciseKey = (row) => (row.esercizio_id ? row.esercizio_id : `nome:${row.esercizio}`);

/**
 * Righe Serie di un esercizio → una voce per allenamento, ordinate dalla più vecchia.
 * @param rows        righe Serie (di un solo esercizio)
 * @param workoutsById Map id → riga Allenamenti (per data e nome)
 */
export function sessionsOf(rows, workoutsById = new Map()) {
  const byW = new Map();
  for (const r of rows) {
    if (!byW.has(r.allenamento_id)) byW.set(r.allenamento_id, []);
    byW.get(r.allenamento_id).push(r);
  }
  const out = [];
  for (const [wid, list] of byW) {
    const w = workoutsById.get(wid);
    const sets = [...list].sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
    const ws = sets.filter(work);
    let maxKg = null; let bestE1rm = null; let volume = 0; let maxReps = null; let bestSet = null; let bestSetVol = null;
    for (const s of ws) {
      const as = isAssisted(s.esercizio_id);
      if (s.kg != null && (maxKg == null || heavier(s.kg, maxKg, as))) maxKg = s.kg;
      const e = as ? null : e1rm(s.kg, s.reps);
      if (e != null && (bestE1rm == null || e > bestE1rm)) bestE1rm = e;
      if (!as && s.kg != null && s.reps != null) {
        volume += s.kg * s.reps;
        const v = s.kg * s.reps;
        if (bestSetVol == null || v > bestSetVol) bestSetVol = v;
      }
      if (s.reps != null && (maxReps == null || s.reps > maxReps)) maxReps = s.reps;
      if (betterSet(s, bestSet)) bestSet = s;
    }
    out.push({
      workoutId: wid,
      data: w?.data || sets[0]?.data || '',
      nome: w?.nome || sets[0]?.allenamento || '',
      sets,
      workSets: ws.length,
      maxKg,
      bestE1rm,
      volume: Math.round(volume * 10) / 10,
      maxReps,
      bestSet,
      bestSetVol,
    });
  }
  return out.sort((a, b) => String(a.data).localeCompare(String(b.data)));
}

export const METRICS = {
  peso: { label: 'Peso massimo', unit: 'kg', get: (s) => s.maxKg },
  massimale: { label: 'Massimale stimato', unit: 'kg', get: (s) => s.bestE1rm },
  volume: { label: 'Volume sessione', unit: 'kg', get: (s) => (s.volume > 0 ? s.volume : null) },
  reps: { label: 'Ripetizioni max', unit: 'rip.', get: (s) => s.maxReps },
};

export const RANGES = {
  '3m': { label: 'Ultimi 3 mesi', months: 3 },
  '1a': { label: 'Ultimo anno', months: 12 },
  tutto: { label: 'Tutto', months: null },
};

/** Punti del grafico per una metrica e un intervallo. */
export function seriesFor(sessions, metric, range = 'tutto', now = Date.now()) {
  const m = METRICS[metric];
  const months = RANGES[range]?.months;
  let from = -Infinity;
  if (months) { const d = new Date(now); d.setMonth(d.getMonth() - months); from = d.getTime(); }
  return sessions
    .map((s) => ({ t: Date.parse(s.data), v: m.get(s), s }))
    .filter((p) => Number.isFinite(p.t) && p.t >= from && p.v != null);
}

/** Record personali. byReps: peso migliore per ogni numero esatto di ripetizioni (1..12). */
export function records(sessions) {
  const assisted = sessions.some((s) => s.sets.some((x) => isAssisted(x.esercizio_id)));
  const best = (get, less = false) => {
    let r = null;
    for (const s of sessions) {
      for (const x of s.sets.filter(work)) {
        const v = get(x);
        if (v != null && (r == null || heavier(v, r.value, less))) r = { value: v, set: x, data: s.data };
      }
    }
    return r;
  };
  const maxKg = best((x) => x.kg, assisted);
  const bestE1rm = assisted ? null : best((x) => e1rm(x.kg, x.reps));
  const setVolume = assisted ? null : best((x) => (x.kg != null && x.reps != null ? Math.round(x.kg * x.reps * 10) / 10 : null));
  const maxReps = best((x) => x.reps);
  let sessionVolume = null;
  for (const s of sessions) if (s.volume > 0 && (!sessionVolume || s.volume > sessionVolume.value)) sessionVolume = { value: s.volume, data: s.data };
  const byReps = [];
  for (let r = 1; r <= 12; r++) {
    const b = best((x) => (x.reps === r && x.kg != null ? x.kg : null), assisted);
    if (b) byReps.push({ reps: r, kg: b.value, data: b.data });
  }
  return { maxKg, bestE1rm, setVolume, sessionVolume, maxReps, byReps };
}

// ---------------------------------------------------------------------------
// Geometria del grafico (pura): scale, tacche "tonde", coordinate dei punti.
// ---------------------------------------------------------------------------

/** Tacche leggibili tra min e max (1, 2, 2.5, 5 × 10^k). */
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) { const d = Math.abs(min) * 0.1 || 1; min -= d; max += d; }
  const raw = (max - min) / Math.max(1, count - 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) || 10 * pow;
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.5 && ticks.length < 12; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if (ticks[ticks.length - 1] < max) ticks.push(Math.round((ticks[ticks.length - 1] + step) * 1000) / 1000);
  return ticks;
}

/**
 * @returns {{x:(t)=>number, y:(v)=>number, ticks:number[], pts:{x,y,p}[]}}
 * Area del grafico: [left, right] × [top, bottom]. Un solo punto: centrato.
 */
export function chartGeometry(points, { width, height, left = 40, right = 12, top = 12, bottom = 28 }) {
  const vs = points.map((p) => p.v);
  const ticks = niceTicks(Math.min(...vs), Math.max(...vs));
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const t0 = Math.min(...points.map((p) => p.t));
  const t1 = Math.max(...points.map((p) => p.t));
  const W = width - left - right;
  const H = height - top - bottom;
  const x = (t) => (t1 === t0 ? left + W / 2 : left + ((t - t0) / (t1 - t0)) * W);
  const y = (v) => (y1 === y0 ? top + H / 2 : top + H - ((v - y0) / (y1 - y0)) * H);
  return { x, y, ticks, pts: points.map((p) => ({ x: x(p.t), y: y(p.v), p })) };
}
