// SPIKE v0.0 — pagina di prova. Nessuna dipendenza esterna.
import { uuid, parseConfig, classifyResponse, summarize, makeRows } from './lib.js';

const $ = (id) => document.getElementById(id);
const TIMEOUT_MS = 30000;

// ---------- IndexedDB minimo (prova anche la persistenza tra aperture) ----------
function openDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('spike-palestra', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv');
      r.result.createObjectStore('gymlog', { autoIncrement: true });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const dbp = openDb();
async function tx(store, mode, fn) {
  const db = await dbp;
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    t.onerror = () => reject(t.error);
  });
}
const kvGet = (k) => tx('kv', 'readonly', (s) => s.get(k));
const kvSet = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const gymAll = () => tx('gymlog', 'readonly', (s) => s.getAll());
const gymAdd = (r) => tx('gymlog', 'readwrite', (s) => s.add(r));
const gymClear = () => tx('gymlog', 'readwrite', (s) => s.clear());

// ---------- registro a schermo ----------
function log(msg, cls = '') {
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = `${new Date().toLocaleTimeString('it-IT')}  ${msg}`;
  $('log').prepend(li);
}

// ---------- rete ----------
function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

/** POST text/plain (simple request: nessun preflight). Restituisce {res, ms, verdict}. */
async function post(url, payload, sentIds, timeoutMs = TIMEOUT_MS) {
  const t0 = performance.now();
  let res;
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: timeoutSignal(timeoutMs),
    });
    res = { status: r.status, text: await r.text(), redirected: r.redirected };
  } catch (e) {
    res = { fetchError: `${e.name}: ${e.message}` };
  }
  const ms = Math.round(performance.now() - t0);
  return { res, ms, verdict: classifyResponse(res, payload.reqId, sentIds) };
}

async function config() {
  const c = await kvGet('config');
  if (!c) { log('Configurazione mancante (sezione 2).', 'err'); return null; }
  return c;
}

async function sendRows(rows, { delayMs = 0, timeoutMs = TIMEOUT_MS, url, token } = {}) {
  const c = await config();
  if (!c) return null;
  const reqId = uuid();
  const payload = { token: token ?? c.token, reqId, rows, delayMs };
  const out = await post(url ?? c.url, payload, rows.map((r) => r.id), timeoutMs);
  const b = out.verdict.body || {};
  const extra = out.verdict.ok ? `ins ${b.inserted} · agg ${b.updated} · server ${b.serverMs} ms` : out.verdict.detail;
  log(`${out.verdict.ok ? 'OK' : 'ERR'} [${out.verdict.kind}] ${out.ms} ms · ${extra}${out.res.redirected ? ' · redirect seguito' : ''}`, out.verdict.ok ? 'ok' : 'err');
  return out;
}

// ---------- ambiente ----------
async function renderEnv() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let instance = await kvGet('instanceId');
  if (!instance) { instance = uuid().slice(0, 8); await kvSet('instanceId', instance); }
  const opens = ((await kvGet('opens')) || 0) + 1;
  await kvSet('opens', opens);
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : 'n/d';
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const rows = [
    ['Modalità', standalone ? 'PWA installata (standalone)' : `${/CriOS/.test(navigator.userAgent) ? 'Chrome' : /FxiOS/.test(navigator.userAgent) ? 'Firefox' : /EdgiOS/.test(navigator.userAgent) ? 'Edge' : 'Safari'} (non installata)`],
    ['Istanza IDB', `${instance}  ← deve essere diversa tra browser e PWA`],
    ['Aperture', `${opens}  ← cresce anche dopo kill dall'app switcher`],
    ['Persistente', String(persisted)],
    ['Quota', est ? `${Math.round(est.usage / 1024)} KB usati / ${Math.round(est.quota / 1048576)} MB` : 'n/d'],
    ['AbortSignal.timeout', typeof AbortSignal?.timeout === 'function' ? 'sì' : 'NO (uso fallback)'],
    ['crypto.randomUUID', typeof crypto?.randomUUID === 'function' ? 'sì' : 'NO (uso fallback)'],
    ['Wake Lock', 'wakeLock' in navigator ? 'sì' : 'no'],
    ['Vibration API', 'vibrate' in navigator ? 'sì' : 'no (atteso su iOS)'],
    ['User agent', navigator.userAgent],
  ];
  $('env').replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
}

async function renderCfg() {
  const c = await kvGet('config');
  $('cfgState').textContent = c ? `Configurato: …${c.url.slice(-18)} · token ${c.token.slice(0, 4)}…` : 'Non configurato.';
}

async function renderStats() {
  const s = summarize(await gymAll());
  $('sTot').textContent = s.total;
  $('sP50').textContent = s.p50 ?? '–';
  $('sP95').textContent = s.p95 ?? '–';
  $('sFail').textContent = s.total ? `OK ${s.ok} · falliti ${s.failed} · max ${s.max ?? '–'} ms (criterio: ≥ 20 invii, p95 < 5000 ms)` : '';
}

// ---------- azioni ----------
function guard(btn, fn) {
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { await fn(); } catch (e) { log(`Eccezione: ${e.message}`, 'err'); } finally { btn.disabled = false; }
  });
}

guard($('btnPaste'), async () => {
  try { $('cfg').value = await navigator.clipboard.readText(); } catch { log('Incolla a mano nel riquadro.', 'warn'); }
});

guard($('btnSave'), async () => {
  const c = parseConfig($('cfg').value);
  if (!c) { log('Formato non valido: serve https://script.google.com/macros/s/…/exec|token (≥ 32 caratteri).', 'err'); return; }
  const t0 = performance.now();
  let ping;
  try {
    const r = await fetch(`${c.url}?action=ping`, { redirect: 'follow', signal: timeoutSignal(TIMEOUT_MS) });
    ping = JSON.parse(await r.text());
  } catch (e) { log(`Ping fallito: ${e.message}`, 'err'); return; }
  if (ping.app !== 'palestra') { log('Il ping non risponde come lo script dello spike.', 'err'); return; }
  await kvSet('config', c);
  $('cfg').value = '';
  log(`Ping OK in ${Math.round(performance.now() - t0)} ms · ${ping.serverV}`, 'ok');
  renderCfg();
});

guard($('btnForget'), async () => { await kvSet('config', null); renderCfg(); log('Configurazione rimossa.'); });

guard($('btnPersist'), async () => {
  if (!navigator.storage?.persist) { log('storage.persist() non disponibile.', 'warn'); return; }
  const r = await navigator.storage.persist();
  log(`storage.persist() → ${r}`, r ? 'ok' : 'warn');
  renderEnv();
});

let wakeLock = null;
guard($('btnWake'), async () => {
  if (!('wakeLock' in navigator)) { log('Wake Lock non supportato.', 'warn'); return; }
  if (wakeLock) { await wakeLock.release(); wakeLock = null; log('Wake Lock rilasciato.'); return; }
  wakeLock = await navigator.wakeLock.request('screen');
  wakeLock.addEventListener('release', () => log('Wake Lock rilasciato dal sistema.', 'warn'));
  log('Wake Lock attivo: lo schermo non dovrebbe spegnersi. Ritocca per rilasciare.', 'ok');
});

guard($('t1'), () => sendRows(makeRows(1)));

guard($('t2'), async () => {
  const rows = makeRows(1);
  log(`T2: invio 5 volte l'id ${rows[0].id.slice(0, 8)}…`);
  for (let i = 0; i < 5; i++) await sendRows(rows);
  log('T2: nel foglio deve esserci 1 riga con scritture = 5 (poi esegui checkDuplicates()).', 'warn');
});

guard($('t3'), () => sendRows(makeRows(25)));

guard($('t4'), async () => {
  const rows = makeRows(3);
  log('T4: il server attende 8 s, il client si arrende dopo 3 s…');
  await sendRows(rows, { delayMs: 8000, timeoutMs: 3000 });
  log('T4: attendo 10 s e reinvio gli stessi id…');
  await new Promise((r) => setTimeout(r, 10000));
  await sendRows(rows);
  log('T4: atteso "ins 0 · agg 3" (il server aveva già scritto, nessun duplicato).', 'warn');
});

guard($('t5'), async () => {
  // GitHub Pages risponde alla POST con una pagina HTML d'errore: deve risultare un errore.
  await sendRows(makeRows(1), { url: location.href });
});

guard($('t6'), () => sendRows(makeRows(1), { token: 'token-sbagliato-'.padEnd(40, 'x') }));

guard($('gym'), async () => {
  const out = await sendRows(makeRows(1));
  if (!out) return;
  await gymAdd({ at: new Date().toISOString(), ms: out.ms, ok: out.verdict.ok, kind: out.verdict.kind, online: navigator.onLine });
  renderStats();
});

guard($('btnCopy'), async () => {
  const data = { env: $('env').innerText, summary: summarize(await gymAll()), log: await gymAll() };
  const txt = JSON.stringify(data, null, 1);
  try { await navigator.clipboard.writeText(txt); log('Risultati copiati negli appunti.', 'ok'); } catch { log('Copia non riuscita.', 'err'); }
});

guard($('btnClear'), async () => { await gymClear(); renderStats(); log('Misure azzerate.'); });

renderEnv();
renderCfg();
renderStats();
