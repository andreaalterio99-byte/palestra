// Libreria esercizi: normalizzazione, ricerca, gruppi di filtro, iniziali del segnaposto.

/** Minuscole, senza accenti, spazi compattati. */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Gruppo muscolare → tab di filtro (Petto, Schiena, Spalle, Braccia, Gambe, Core). */
export const MACRO = {
  Petto: 'Petto',
  Dorsali: 'Schiena', 'Schiena alta': 'Schiena', Lombari: 'Schiena', Trapezi: 'Schiena',
  Spalle: 'Spalle',
  Bicipiti: 'Braccia', Tricipiti: 'Braccia', Avambracci: 'Braccia',
  Quadricipiti: 'Gambe', Femorali: 'Gambe', Glutei: 'Gambe', Polpacci: 'Gambe', Adduttori: 'Gambe', Abduttori: 'Gambe',
  Addominali: 'Core', Obliqui: 'Core',
};
export const macroOf = (gruppo) => MACRO[gruppo] ?? 'Altro';

/**
 * Cerca per nome e alias. Ogni parola della query deve comparire (in qualunque ordine).
 * Ordine: nome che inizia con la query o alias identico → alias che inizia con la query →
 * parola del nome che inizia con la query → resto; a parità, alfabetico.
 * Gli esercizi con `nascosto` vengono esclusi.
 */
export function searchExercises(list, query, { macro = null } = {}) {
  const q = norm(query);
  const words = q ? q.split(' ') : [];
  const res = [];
  for (const ex of list) {
    if (ex.nascosto) continue;
    if (macro && macroOf(ex.gruppo) !== macro) continue;
    const name = norm(ex.nome);
    const aliases = (ex.alias ?? []).map(norm);
    const hay = [name, ...aliases].join(' | ');
    if (!words.every((w) => hay.includes(w))) continue;
    let rank = 3;
    if (q && (name.startsWith(q) || aliases.includes(q))) rank = 0;
    else if (q && aliases.some((a) => a.startsWith(q))) rank = 1;
    else if (q && name.split(' ').some((w) => w.startsWith(words[0]))) rank = 2;
    res.push({ ex, rank, name });
  }
  res.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'it'));
  return res.map((r) => r.ex);
}

const STOP = new Set(['con', 'col', 'al', 'alla', 'alle', 'ai', 'di', 'da', 'su', 'in', 'a', 'e', 'the']);
/** Iniziali per il segnaposto senza immagine (regola Artisan R3 §4). */
export function initials(nome) {
  const words = String(nome ?? '')
    .replace(/\(.*?\)/g, ' ')
    .split(/[^A-Za-zÀ-ÿ0-9]+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
