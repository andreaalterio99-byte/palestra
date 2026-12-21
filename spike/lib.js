// SPIKE v0.0 — funzioni pure, testate con node:test (tests/spike.test.js)

export const APP = 'palestra';

/** UUID v4: crypto.randomUUID se c'è (Safari ≥ 15.4), altrimenti getRandomValues. */
export function uuid(cryptoObj = globalThis.crypto) {
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
  const b = cryptoObj.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Configurazione incollata dall'utente. Formati accettati:
 *   "https://script.google.com/macros/s/…/exec|TOKEN"
 *   "…#setup=<base64url({"u":"…","t":"…"})>"   (formato previsto per la v0.1)
 * Restituisce {url, token} oppure null.
 */
export function parseConfig(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const m = s.match(/#setup=([A-Za-z0-9_-]+=*)/);
  if (m) {
    try {
      const json = JSON.parse(base64UrlDecode(m[1]));
      return validConfig({ url: json.u, token: json.t });
    } catch {
      return null;
    }
  }
  const parts = s.split('|');
  if (parts.length !== 2) return null;
  return validConfig({ url: parts[0].trim(), token: parts[1].trim() });
}

function validConfig(c) {
  if (!c.url || !c.token) return null;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(c.url)) return null;
  if (c.token.length < 32) return null;
  return c;
}

function base64UrlDecode(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof atob === 'function') return decodeURIComponent(escape(atob(pad)));
  return Buffer.from(pad, 'base64').toString('utf8');
}

/**
 * Ack rigoroso (design §Algoritmo client): una risposta conta come successo
 * solo se è JSON valido, ha app === 'palestra', fa eco del reqId, ok === true
 * e contiene in `acked` tutti gli id inviati. Tutto il resto è un fallimento.
 *
 * @param {{fetchError?: string, status?: number, text?: string}} res
 * @param {string} reqId
 * @param {string[]} sentIds
 */
export function classifyResponse(res, reqId, sentIds = []) {
  if (res.fetchError) return { ok: false, kind: 'network', detail: res.fetchError };
  let body;
  try {
    body = JSON.parse(res.text);
  } catch {
    const head = String(res.text || '').slice(0, 80).replace(/\s+/g, ' ');
    return { ok: false, kind: 'not-json', detail: `HTTP ${res.status}: ${head}` };
  }
  if (!body || body.app !== APP) return { ok: false, kind: 'wrong-app', detail: 'manca app=palestra', body };
  if (body.ok !== true) {
    const code = body.error && body.error.code ? body.error.code : 'ERRORE';
    return { ok: false, kind: 'server-error', detail: code, body };
  }
  if (body.reqId !== reqId) return { ok: false, kind: 'wrong-req', detail: 'reqId diverso', body };
  const acked = new Set(Array.isArray(body.acked) ? body.acked : []);
  const missing = sentIds.filter((id) => !acked.has(id));
  if (missing.length) return { ok: false, kind: 'partial-ack', detail: `${missing.length} id non confermati`, body };
  return { ok: true, kind: 'ok', body };
}

/** Percentile con interpolazione "nearest rank" (p in 0..100). */
export function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const rank = Math.ceil((p / 100) * v.length);
  return v[Math.min(Math.max(rank, 1), v.length) - 1];
}

/** Riassunto delle misure registrate in palestra. */
export function summarize(log) {
  const ok = log.filter((r) => r.ok);
  const ms = ok.map((r) => r.ms);
  return {
    total: log.length,
    ok: ok.length,
    failed: log.length - ok.length,
    p50: percentile(ms, 50),
    p95: percentile(ms, 95),
    max: ms.length ? Math.max(...ms) : null,
  };
}

/** Righe di prova con UUID nuovi. */
export function makeRows(count, startN = 1, newId = uuid) {
  const now = new Date().toISOString();
  return Array.from({ length: count }, (_, i) => ({ id: newId(), n: startN + i, quando: now }));
}
