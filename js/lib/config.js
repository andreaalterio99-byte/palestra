// Configurazione del collegamento al foglio e id univoci. Funzioni pure (tests/config.test.js).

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
 *   "…#setup=<base64url({"u":"…","t":"…"})>"   (stringa prodotta da setupLink())
 * Restituisce {url, token} oppure null.
 */
export function parseConfig(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const m = s.match(/#setup=([A-Za-z0-9_-]+=*)/);
  if (m) {
    try {
      const json = JSON.parse(base64UrlDecode(m[1]));
      return validConfig({ url: String(json.u || '').trim(), token: String(json.t || '').trim() });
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
  if (typeof atob === 'function') {
    const bin = atob(pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(pad, 'base64').toString('utf8');
}

/** URL abbreviato per la UI: mai il token. */
export function shortUrl(url) {
  const m = String(url || '').match(/\/s\/([^/]+)\/exec$/);
  return m ? `…/s/${m[1].slice(0, 6)}…${m[1].slice(-4)}/exec` : '';
}
