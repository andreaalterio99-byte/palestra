// Numeri inseriti con la tastiera italiana: accetta "72,5" e "72.5".

/** Restituisce un numero finito oppure null (campo vuoto o non valido). */
export function parseNumber(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  const s = String(input ?? '').trim().replace(/\s/g, '');
  if (!s) return null;
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Formato per la UI: virgola decimale, niente zeri inutili (72,5 · 80). */
export function formatKg(n) {
  if (n == null || !Number.isFinite(n)) return '';
  return String(Math.round(n * 100) / 100).replace('.', ',');
}
