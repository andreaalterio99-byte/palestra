// Libreria esercizi e routine: inclusi nell'app + scaricati dal foglio (tab Esercizi e Routine).

import { app } from './state.js';
import { getMeta, setMeta } from './db.js';
import { tableToObjects, mergeExercises, parseRoutines } from './lib/sheetdata.js';

let bundled = [];

export async function loadLibrary() {
  try {
    const r = await fetch('./data/esercizi.json');
    bundled = (await r.json()).exercises || [];
  } catch (e) {
    console.error('Libreria inclusa non disponibile', e);
    bundled = [];
  }
  const sheetEx = (await getMeta('exercisesSheet')) || [];
  const routineRows = (await getMeta('routineRows')) || [];
  app.library = mergeExercises(bundled, sheetEx);
  app.routines = parseRoutines(routineRows, app.library);
  app.routinesAt = (await getMeta('routinesAt')) || null;
}

/** Applica il risultato di un pull (Routine/Esercizi). Restituisce i conteggi. */
export async function applyPull(pull) {
  if (!pull) return null;
  if (pull.Esercizi) {
    const rows = tableToObjects(pull.Esercizi);
    await setMeta('exercisesSheet', rows);
    app.library = mergeExercises(bundled, rows);
  }
  if (pull.Routine) {
    const rows = tableToObjects(pull.Routine);
    await setMeta('routineRows', rows);
    app.routinesAt = Date.now();
    await setMeta('routinesAt', app.routinesAt);
  }
  const routineRows = (await getMeta('routineRows')) || [];
  app.routines = parseRoutines(routineRows, app.library);
  return { routines: app.routines.length, exercises: app.library.filter((e) => !e.nascosto).length };
}
