// Converte l'esportazione CSV di Hevy in un backup importabile dall'app (Impostazioni → Importa backup).
// Uso: node tools/hevy_import.mjs workout_data.csv uscita.json ["5 lug 2026" ...giorni di push-down con corda]
// Gli id sono derivati dal contenuto: rifare l'importazione sovrascrive, non duplica.
// I file con i dati personali vanno tenuti FUORI dal repo (pubblico).
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

/** Stesso esercizio con un altro nome: Hevy → id della nostra libreria. */
export const MAP = {
  'Panca Piana (Bilanciere)': 'panca-piana-bilanciere',
  'Panca Inclinata (Bilanciere)': 'panca-inclinata-bilanciere',
  'Panca Inclinata (Manubrio)': 'panca-inclinata-manubri',
  'Chest Press (Macchina)': 'chest-press-macchina',
  'Farfalla (Pec Deck)': 'pectoral-machine',
  'Butterfly (Pec Deck)': 'pectoral-machine',
  Piegamenti: 'piegamenti',
  'Pullover (Manubrio)': 'pullover-manubrio',
  Trazione: 'trazioni-alla-sbarra',
  'Trazione Presa Supina': 'trazioni-presa-supina',
  'Trazione (Assistita)': 'trazioni-assistite-macchina',
  'Lat Pulldown (Cavo)': 'lat-machine-avanti',
  'Lat pulldown - Presa Stretta (Cavo)': 'lat-machine-presa-stretta',
  'Rematore Seduto (Macchina)': 'rematore-macchina',
  'Rematore Manubrio': 'rematore-a-un-braccio-manubrio',
  'Rematore Inclinato (Bilanciere)': 'rematore-bilanciere',
  'Scrollata di Spalle (Manubrio)': 'shrug-manubri',
  'Lento in Avanti (Manubrio)': 'lento-avanti-manubri',
  'alzate laterali': 'alzate-laterali-manubri',
  'Alzate Laterali (Cavo)': 'alzate-laterali-ai-cavi',
  'Croci Inverse Deltoide Posteriore (Macchina)': 'reverse-pectoral-machine',
  'Curl Bicipiti (Bilanciere)': 'curl-bilanciere',
  'Curl Bicipiti con EZ Bar': 'curl-bilanciere-ez',
  'Curl Bicipiti (Manubrio)': 'curl-manubri',
  'Bicipiti Martello (Manubrio)': 'curl-a-martello-manubri',
  'Curl Bicipiti (Cavo)': 'curl-ai-cavi',
  'Curl Bicipiti (Macchina)': 'curl-macchina',
  'Pushdown Tricipiti': 'push-down-ai-cavi-barra',
  'Estensione Tricipiti (Manubrio)': 'estensioni-sopra-la-testa-manubrio',
  'Estensione Tricipiti Sopra la Testa (Cavo)': 'estensioni-sopra-la-testa-ai-cavi',
  'Dip Tricipiti': 'dip-alle-parallele-tricipiti',
  'Leg Press (Macchina)': 'leg-press',
  'Leg Extension (Macchina)': 'leg-extension',
  'Leg Curl Sdraiato (Macchina)': 'leg-curl-sdraiato',
  'Goblet Squat con Kettlebell': 'goblet-squat',
  'Hip Thrust (Bilanciere)': 'hip-thrust-bilanciere',
  'Hip Thrust (macchina)': 'hip-thrust-macchina',
  'Hip Thrust (Machine)': 'hip-thrust-macchina',
  'Abduzione Anche (Macchina)': 'abductor-machine',
  'Adduzione Anche (Macchina)': 'adductor-machine',
  'Calf Raise in Piedi (Macchina)': 'calf-in-piedi-macchina',
  'Calf Press (Macchina)': 'calf-alla-leg-press',
  Crunch: 'crunch',
  'Leg Press Orizzontale (Macchina)': 'leg-press-orizzontale-macchina',
  'Lat Pulldown Presa Inversa (Cavo)': 'lat-machine-presa-inversa',
  'Lat Pulldown (Macchina)': 'lat-pulldown-macchina',
  'Trazione Presa Stretta': 'trazioni-presa-stretta',
  'Trazione Supina (Assistita)': 'trazioni-supine-assistite-macchina',
  'Macchina Tricipiti': 'macchina-tricipiti',
  'Pushdown Tricipiti a Braccio Singolo (Cavo)': 'push-down-a-un-braccio-ai-cavi',
  'Estensione dei tricipiti con cavo a braccio singolo': 'estensioni-tricipiti-a-un-braccio-ai-cavi',
  'Estensione Tricipiti Braccio Singolo (Manubrio)': 'estensioni-tricipiti-a-un-braccio-manubrio',
  'Croci Petto Inclinate (Manubrio)': 'croci-inclinate-manubri',
  'Chest Press Convergente (Macchina)': 'chest-press-convergente-macchina',
  'Piegamenti Declinati': 'piegamenti-declinati',
  'Alzate Laterali (Macchina)': 'alzate-laterali-macchina',
  'Glutes Machine': 'glutes-machine',
  'Calf Raise Gamba Singola in Piedi': 'calf-a-una-gamba-in-piedi',
  'Knee Raise Sdraiato': 'knee-raise-sdraiato',
  'Addominali Forbice': 'forbici-addominali',
};
const TIPO = { normal: 'normale', warmup: 'riscaldamento', failure: 'cedimento', dropset: 'drop' };
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

/** CSV con virgolette, virgole e a capo dentro i campi. */
export function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const rome = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const wall = (ms) => { const p = Object.fromEntries(rome.formatToParts(ms).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); };
/** "19 dic 2026, 18:25" (ora italiana) → ISO UTC, ora legale compresa. */
export function parseDate(s) {
  const m = s.match(/^(\d+) (\w{3}) (\d{4}), (\d+):(\d+)$/);
  if (!m || !MESI.includes(m[2])) throw new Error(`Data non riconosciuta: ${s}`);
  const want = Date.UTC(+m[3], MESI.indexOf(m[2]), +m[1], +m[4], +m[5]);
  let t = want;
  for (let i = 0; i < 2; i++) t += want - wall(t);
  return new Date(t).toISOString();
}

export function stableId(...parts) {
  const h = createHash('sha1').update(`palestra-hevy|${parts.join('|')}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** @param ropeDates giorni (es. "5 lug 2026") in cui "Pushdown Tricipiti" era con la corda: Hevy non li distingue. */
export function convert(csv, library, { ropeDates = [] } = {}) {
  const byId = new Map(library.map((e) => [e.id, e]));
  for (const id of Object.values(MAP)) if (!byId.has(id)) throw new Error(`Id non in libreria: ${id}`);
  const groups = new Map();
  for (const r of parseCsv(csv)) {
    const k = `${r.start_time}|${r.title}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const workouts = []; const sets = []; const unmatched = new Set();
  for (const [k, rows] of groups) {
    const a = rows[0]; const id = stableId('w', k); const data = parseDate(a.start_time); const fine = parseDate(a.end_time);
    workouts.push({ id, data, nome: a.title.trim() || 'Allenamento', routine: '', durata_min: Math.round((Date.parse(fine) - Date.parse(data)) / 60000), note: (a.description || '').slice(0, 500), fine });
    let ordine = 0; let n = 0; let prev = null;
    rows.forEach((r) => {
      if (r.exercise_title !== prev || r.set_index === '0') { ordine++; n = 0; prev = r.exercise_title; }
      n++;
      const tipo = TIPO[r.set_type];
      if (!tipo) throw new Error(`Tipo di serie sconosciuto: ${r.set_type}`);
      const name = r.exercise_title.trim();
      const rope = name === 'Pushdown Tricipiti' && ropeDates.includes(r.start_time.split(',')[0]);
      const ex = byId.get(rope ? 'push-down-ai-cavi-corda' : MAP[name]);
      if (!ex) unmatched.add(r.exercise_title.trim());
      sets.push({
        id: stableId('s', k, ordine, n), allenamento_id: id, data, allenamento: a.title.trim(), ordine,
        esercizio: ex ? ex.nome : r.exercise_title.trim(), esercizio_id: ex ? ex.id : '', n, tipo,
        kg: r.weight_kg === '' ? null : Number(r.weight_kg), reps: r.reps === '' ? null : Number(r.reps), rpe: r.rpe === '' ? null : Number(r.rpe),
        superserie: r.superset_id === '' ? '' : String.fromCharCode(65 + Number(r.superset_id)),
        note: n === 1 ? r.exercise_notes.replace(/\\n/g, '\n').trim().slice(0, 500) : '', // nota dell'esercizio: sulla prima serie
        completata_il: null, // Hevy non esporta l'orario della singola serie
      });
    });
  }
  return { backup: { app: 'palestra', kind: 'backup', v: 1, exportedAt: new Date().toISOString(), workouts, sets, tombstones: [] }, unmatched: [...unmatched].sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , src, out, ...ropeDates] = process.argv;
  if (!src || !out) { console.error('Uso: node tools/hevy_import.mjs workout_data.csv uscita.json'); process.exit(1); }
  const lib = JSON.parse(readFileSync(new URL('../data/esercizi.json', import.meta.url))).exercises;
  const { backup, unmatched } = convert(readFileSync(src, 'utf8'), lib, { ropeDates });
  writeFileSync(out, JSON.stringify(backup));
  console.log(`${backup.workouts.length} allenamenti, ${backup.sets.length} serie, ${backup.sets.filter((s) => s.note).length} note\nNon in libreria: ${unmatched.join(' · ')}`);
}
