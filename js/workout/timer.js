// Timer di recupero: tutto calcolato dal timestamp di fine (restEndsAt), mai da tick accumulati,
// così il tempo residuo resta corretto dopo background, blocco schermo o chiusura dell'app.

/** Secondi residui (arrotondati per eccesso), 0 se finito o assente. */
export function remaining(restEndsAt, now = Date.now()) {
  if (restEndsAt == null) return 0;
  return Math.max(0, Math.ceil((restEndsAt - now) / 1000));
}

/** ±delta secondi. Se il recupero è finito, -15 lo chiude e +15 lo riapre da adesso. */
export function adjust(session, deltaSec, now = Date.now()) {
  const base = session.restEndsAt != null && session.restEndsAt > now ? session.restEndsAt : now;
  const end = base + deltaSec * 1000;
  if (end <= now) return { ...session, restEndsAt: null, restFromSet: null };
  const total = Math.max(session.restTotal || 0, Math.ceil((end - now) / 1000));
  return { ...session, restEndsAt: end, restTotal: total };
}

export function skip(session) {
  return { ...session, restEndsAt: null, restFromSet: null };
}

/** Frazione trascorsa 0..1 per la barra di avanzamento. */
export function progress(session, now = Date.now()) {
  if (session.restEndsAt == null || !session.restTotal) return 1;
  const left = Math.max(0, session.restEndsAt - now) / 1000;
  return Math.min(1, Math.max(0, 1 - left / session.restTotal));
}
