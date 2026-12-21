// Stato condiviso dell'interfaccia. Le viste leggono da qui; i dati veri sono in IndexedDB.

export const app = {
  library: [],        // esercizi: inclusi nell'app + tab Esercizi del foglio
  routines: [],       // dal tab Routine
  routinesAt: null,   // ultimo scaricamento riuscito (ms)
  session: null,      // allenamento in corso
  settings: { defaultRest: 90, sound: true },
  configured: false,
  sheetUrl: null,
  updateReady: false,
  persisted: null,
  standalone: false,
  installHintDismissed: false,
  lastExport: null,
};

let renderFn = () => {};
export const setRender = (fn) => { renderFn = fn; };
/** Ridisegna la schermata corrente (mantiene lo scroll). */
export const rerender = () => renderFn();

export const go = (hash) => {
  if (location.hash === hash) rerender();
  else location.hash = hash;
};
