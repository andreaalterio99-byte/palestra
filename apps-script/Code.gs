/** @OnlyCurrentDoc */
/*
 * Backend del foglio "Palestra" — v0.1: schema, setup(), Dashboard, configurazione.
 * Il doPost (sync) è in Sync.gs.
 *
 * Ownership dei tab (design.md §Schema):
 *   Allenamenti, Serie → li scrive l'app (la mano può correggere)
 *   Routine            → solo a mano
 *   Esercizi           → seed di setup() + mano
 *   _Log, _Cestino     → server
 *   Dashboard          → setup() (unico tab con formule)
 *
 * Uso: Estensioni → Apps Script, incolla Code.gs, Sync.gs e Seed.gs, esegui setup().
 * setup() è idempotente: rieseguirla non tocca i dati, aggiunge solo ciò che manca.
 */

const SERVER_V = '0.1.1';

// Tipi di colonna → formato cella. Le colonne si individuano SEMPRE per intestazione.
const T = { TEXT: '@', DATETIME: 'dd/mm/yyyy hh:mm', INT: '0', NUM: '0.##', BOOL: 'bool' };

const SCHEMA = {
  Allenamenti: {
    cols: [
      ['data', T.DATETIME], ['nome', T.TEXT], ['routine', T.TEXT], ['durata_min', T.INT],
      ['note', T.TEXT], ['fine', T.DATETIME], ['id', T.TEXT], ['rev_app', T.INT],
    ],
    technical: ['id', 'rev_app'],
  },
  Serie: {
    cols: [
      ['data', T.DATETIME], ['allenamento', T.TEXT], ['ordine', T.INT], ['esercizio', T.TEXT],
      ['n', T.INT], ['tipo', T.TEXT], ['kg', T.NUM], ['reps', T.INT], ['rpe', T.NUM],
      ['superserie', T.TEXT], ['note', T.TEXT], ['completata_il', T.DATETIME],
      ['id', T.TEXT], ['allenamento_id', T.TEXT], ['esercizio_id', T.TEXT],
    ],
    technical: ['id', 'allenamento_id', 'esercizio_id'],
  },
  Routine: {
    cols: [
      ['routine', T.TEXT], ['ordine', T.INT], ['esercizio', T.TEXT], ['serie', T.INT],
      ['riscaldamento', T.INT], ['reps_min', T.INT], ['reps_max', T.INT], ['kg_target', T.NUM],
      ['recupero_s', T.INT], ['superserie', T.TEXT], ['cartella', T.TEXT], ['note', T.TEXT],
    ],
    technical: [],
  },
  Esercizi: {
    cols: [
      ['nome', T.TEXT], ['gruppo', T.TEXT], ['secondari', T.TEXT], ['attrezzo', T.TEXT],
      ['tipo_misura', T.TEXT], ['alias', T.TEXT], ['img', T.TEXT], ['nascosto', T.BOOL], ['id', T.TEXT],
    ],
    technical: ['id'],
  },
  _Log: {
    cols: [['quando', T.DATETIME], ['reqId', T.TEXT], ['ops', T.INT], ['scritte', T.INT],
      ['cestinate', T.INT], ['esito', T.TEXT], ['ms', T.INT]],
    technical: [],
  },
  _Cestino: {
    cols: [['quando', T.DATETIME], ['opId', T.TEXT], ['tab', T.TEXT], ['id', T.TEXT], ['riga_json', T.TEXT]],
    technical: [],
  },
};

const TIPI_SERIE = ['normale', 'riscaldamento', 'drop', 'cedimento'];
const TIPI_MISURA = ['peso_reps', 'corpo_libero'];
const PROTECTION_TAG = 'palestra:tecnica';

// ---------------------------------------------------------------------------
// setup()
// ---------------------------------------------------------------------------

function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone('Europe/Rome');
  ss.setSpreadsheetLocale('it_IT');

  const report = [];
  for (const name of Object.keys(SCHEMA)) {
    report.push(ensureTab_(ss, name, SCHEMA[name]));
  }
  applyValidations_(ss);
  const seeded = seedExercises_(ss);
  if (seeded) report.push('Esercizi: inseriti ' + seeded + ' esercizi di partenza');
  if (ensureDashboard_(ss)) report.push('Dashboard: creata');
  if (ensureToken_()) report.push('Token: generato (vedi setupLink())');

  const msg = report.filter(String).join('\n') || 'Nessuna modifica: il foglio era già a posto.';
  Logger.log(msg);
  setupLink(); // stampa la configurazione da incollare nell'app
  return msg;
}

/** Crea il tab se manca, aggiunge in fondo alla riga 1 le intestazioni mancanti, applica i formati. */
function ensureTab_(ss, name, def) {
  let sh = ss.getSheetByName(name);
  const out = [];
  if (!sh) {
    sh = ss.insertSheet(name);
    out.push(name + ': creato');
  }
  const lastCol = sh.getLastColumn();
  const head = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  const missing = def.cols.map(function (c) { return c[0]; }).filter(function (h) { return head.indexOf(h) < 0; });
  if (missing.length) {
    sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]);
    if (head.length) out.push(name + ': aggiunte colonne ' + missing.join(', '));
  }
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');

  const col = headerIndex_(sh);
  const rows = Math.max(sh.getMaxRows() - 1, 1);
  for (const c of def.cols) {
    const range = sh.getRange(2, col[c[0]] + 1, rows, 1);
    if (c[1] === T.BOOL) continue; // casella di controllo: la imposta applyValidations_
    range.setNumberFormat(c[1]);
  }
  protectTechnical_(sh, def.technical, col);
  return out.join('\n');
}

/** Protezione "solo avviso" sulle colonne che l'app usa come chiavi. */
function protectTechnical_(sh, technical, col) {
  if (!technical.length) return;
  const existing = sh.getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .map(function (p) { return p.getDescription(); });
  for (const h of technical) {
    const tag = PROTECTION_TAG + ':' + h;
    if (existing.indexOf(tag) >= 0) continue;
    sh.getRange(1, col[h] + 1, sh.getMaxRows(), 1).protect().setDescription(tag).setWarningOnly(true);
  }
}

function applyValidations_(ss) {
  const serie = ss.getSheetByName('Serie');
  const es = ss.getSheetByName('Esercizi');
  const rou = ss.getSheetByName('Routine');
  const cs = headerIndex_(serie), ce = headerIndex_(es), cr = headerIndex_(rou);
  const n = function (sh) { return Math.max(sh.getMaxRows() - 1, 1); };
  const col = function (sh, c) { return sh.getRange(2, c + 1, n(sh), 1); };

  col(serie, cs.tipo).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(TIPI_SERIE, true).setAllowInvalid(false).build());
  col(serie, cs.kg).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireNumberBetween(0, 1000).setAllowInvalid(false).setHelpText('kg tra 0 e 1000 (vuoto = corpo libero)').build());
  col(serie, cs.reps).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireNumberBetween(0, 1000).setAllowInvalid(false).build());
  col(serie, cs.rpe).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireNumberBetween(1, 10).setAllowInvalid(false).build());

  // Nome esercizio: tendina dalla libreria, ma solo avviso (le righe a mano restano libere).
  const nomi = es.getRange(2, ce.nome + 1, n(es), 1);
  const dropdown = SpreadsheetApp.newDataValidation().requireValueInRange(nomi, true).setAllowInvalid(true).build();
  col(serie, cs.esercizio).setDataValidation(dropdown);
  col(rou, cr.esercizio).setDataValidation(dropdown);

  col(es, ce.tipo_misura).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(TIPI_MISURA, true).setAllowInvalid(false).build());
  col(es, ce.nascosto).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
}

/** Scrive la libreria di partenza SOLO se il tab Esercizi non ha righe. Non sovrascrive mai. */
function seedExercises_(ss) {
  const sh = ss.getSheetByName('Esercizi');
  const col = headerIndex_(sh);
  // Le caselle di "nascosto" riempiono le righe di FALSE: getLastRow() non basta, si guarda la colonna nome.
  const last = sh.getLastRow();
  if (last > 1 && sh.getRange(2, col.nome + 1, last - 1, 1).getValues().some(function (r) { return r[0] !== ''; })) return 0;
  const order = ['nome', 'gruppo', 'secondari', 'attrezzo', 'tipo_misura', 'alias', 'img', 'nascosto', 'id'];
  const width = sh.getLastColumn();
  const rows = SEED_ESERCIZI.map(function (r) {
    const line = new Array(width).fill('');
    order.forEach(function (h, i) { line[col[h]] = r[i]; });
    return line;
  });
  sh.getRange(2, 1, rows.length, width).setValues(rows);
  return rows.length;
}

function ensureToken_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('TOKEN')) return false;
  props.setProperty('TOKEN', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  return true;
}

// ---------------------------------------------------------------------------
// Dashboard (grafici nel foglio, US-014). Unico tab con formule.
// ---------------------------------------------------------------------------

function ensureDashboard_(ss) {
  const old = ss.getSheetByName('Dashboard');
  if (old && old.getRange('A4').getDisplayValue() !== '#ERROR!') return false;
  if (old) ss.deleteSheet(old); // formule illeggibili (v0.1.0 usava la virgola come separatore): si ricrea
  buildDashboard_(ss, ss.insertSheet('Dashboard'));
  return true;
}

/** Ricrea il Dashboard (utile se hai spostato colonne in Serie). Cancella solo il tab Dashboard. */
function rebuildDashboard() {
  const ss = SpreadsheetApp.getActive();
  const old = ss.getSheetByName('Dashboard');
  if (old) ss.deleteSheet(old);
  buildDashboard_(ss, ss.insertSheet('Dashboard'));
}

/** Con locale it_IT gli argomenti si separano con ";" (accettato da ogni locale). Le stringhe non si toccano. */
function f_(formula) {
  return formula.replace(/"[^"]*"|,/g, function (m) { return m === ',' ? ';' : m; });
}

function buildDashboard_(ss, sh) {
  const s = ss.getSheetByName('Serie');
  const c = headerIndex_(s);
  const r = function (h) { const L = colLetter_(c[h] + 1); return 'Serie!' + L + '2:' + L; };
  const es = ss.getSheetByName('Esercizi');
  const nomeEs = colLetter_(headerIndex_(es).nome + 1);

  sh.getRange('A1').setValue('Esercizio').setFontWeight('bold');
  sh.getRange('B1').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(es.getRange(nomeEs + '2:' + nomeEs), true).setAllowInvalid(true).build());
  sh.getRange('B1').setValue(SEED_ESERCIZI.length ? SEED_ESERCIZI[0][0] : '');
  sh.getRange('D1').setValue('Scegli l\'esercizio in B1. Riscaldamenti esclusi. e1RM = kg × (1 + reps/30) (Epley).');
  sh.getRange('A3:D3').setValues([['Giorno', 'Peso max (kg)', 'Volume (kg×reps)', 'e1RM migliore']]).setFontWeight('bold');

  // Celle vuote → 0; testo scritto a mano nelle colonne numeriche → 0 (IFERROR), mai #VALUE.
  const day = 'IFERROR(INT(' + r('data') + '),0)';
  const num = function (h) { return 'IFERROR(--' + r(h) + ',0)'; };
  const cond = r('esercizio') + '=$B$1, ' + r('tipo') + '<>"riscaldamento"';
  sh.getRange('A4').setFormula(f_('=IFERROR(SORT(UNIQUE(FILTER(' + day + ', ' + cond + ', ' + day + '>0))))'));
  sh.getRange('B4').setFormula(f_('=MAP(A4:A, LAMBDA(d, IF(d="",, MAX(FILTER(' + num('kg') + ', ' + cond +
    ', ' + day + '=d)))))'));
  sh.getRange('C4').setFormula(f_('=MAP(A4:A, LAMBDA(d, IF(d="",, SUMPRODUCT((' + r('esercizio') + '=$B$1)*(' +
    r('tipo') + '<>"riscaldamento")*(' + day + '=d)*' + num('kg') + '*' + num('reps') + '))))'));
  sh.getRange('D4').setFormula(f_('=MAP(A4:A, LAMBDA(d, IF(d="",, ROUND(MAX(FILTER(' + num('kg') + '*(1+' + num('reps') +
    '/30), ' + cond + ', ' + day + '=d)), 1))))'));
  sh.getRange('A4:A').setNumberFormat('dd/mm/yyyy');

  const chart = sh.newChart()
    .setChartType(Charts.ChartType.LINE)
    .addRange(sh.getRange('A3:B400'))
    .addRange(sh.getRange('D3:D400'))
    .setPosition(3, 6, 0, 0)
    .setOption('title', 'Peso max ed e1RM')
    .build();
  sh.insertChart(chart);
}

// ---------------------------------------------------------------------------
// Configurazione dell'app
// ---------------------------------------------------------------------------

/**
 * Scrive nel log la stringa da incollare DENTRO la PWA installata (Impostazioni → Incolla configurazione).
 * URL, in ordine: Script Property EXEC_URL, costante DEPLOY_EXEC_URL (file Deploy.gs opzionale,
 * fuori dal repo), ScriptApp.getService().getUrl().
 */
function setupLink() {
  const props = PropertiesService.getScriptProperties();
  const deployUrl = typeof DEPLOY_EXEC_URL === 'string' ? DEPLOY_EXEC_URL : '';
  const deployPages = typeof DEPLOY_PAGES_URL === 'string' ? DEPLOY_PAGES_URL : '';
  const url = props.getProperty('EXEC_URL') || deployUrl || ScriptApp.getService().getUrl();
  if (!/\/exec$/.test(url)) {
    Logger.log('Attenzione: l\'URL non finisce in /exec (%s). Imposta la Script Property EXEC_URL con l\'URL del deploy.', url);
  }
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ u: url, t: props.getProperty('TOKEN') }));
  const link = (props.getProperty('PAGES_URL') || deployPages || '') + '#setup=' + payload;
  Logger.log('Incolla questo nella PWA (poi cancellalo dalle note):\n%s', link);
  return link;
}

function rotateToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  ensureToken_();
  return setupLink();
}

function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'ping') {
    return ContentService.createTextOutput(JSON.stringify({ app: 'palestra', serverV: SERVER_V, v: [1] }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(JSON.stringify({ app: 'palestra', ok: false }))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------
// utilità
// ---------------------------------------------------------------------------

/** {intestazione → indice 0-based}. */
function headerIndex_(sh) {
  const n = sh.getLastColumn();
  const head = n ? sh.getRange(1, 1, 1, n).getValues()[0] : [];
  const col = {};
  head.forEach(function (h, i) { if (h !== '' && !(h in col)) col[String(h)] = i; });
  return col;
}

function colLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
