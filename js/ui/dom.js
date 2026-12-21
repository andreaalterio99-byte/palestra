// Mini helper DOM senza librerie: h() crea elementi, sheet() e toast() per i dialoghi.

const SVG_TAGS = new Set(['svg', 'path', 'polyline', 'circle', 'line', 'rect', 'g', 'text']);

/** h('div', {class, onClick, value, ...}, ...figli). Figli: nodi, stringhe, numeri, array, null. */
export function h(tag, props, ...children) {
  const el = SVG_TAGS.has(tag)
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else if (k === 'ref' && typeof v === 'function') v(el);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, kids) {
  for (const c of kids) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(target, ...nodes) {
  target.replaceChildren();
  append(target, nodes);
}

// ---------- icone (tratto, 24×24) ----------
const P = {
  dumbbell: 'M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  back: 'M15 18l-6-6 6-6',
  down: 'M6 9l6 6 6-6',
  chevron: 'M9 6l6 6-6 6',
  chart: 'M4 19h16M6 16l4-5 3 3 5-7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14',
  cloud: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z',
  cloudUp: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18zM12 15v-5M9.5 12.5L12 10l2.5 2.5',
  cloudOff: 'M3 3l18 18M8 8.3A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18h10M20.5 15.5A4 4 0 0 0 17.5 10a6 6 0 0 0-6.7-4.9',
  phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
};
export function icon(name, extra = {}) {
  return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 3 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', ...extra },
    h('path', { d: P[name] || '' }));
}

// ---------- action sheet ----------
/**
 * sheet({title, message, actions:[{label, value, style}]}) → Promise(value | null).
 * Tocco fuori o "Annulla" → null.
 */
export function sheet({ title, message, actions = [], cancel = 'Annulla', content = null }) {
  return new Promise((resolve) => {
    const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', onClick: (e) => { if (e.target === overlay) close(null); } },
      h('div', { class: 'sheet' },
        title && h('h4', null, title),
        message && h('div', { class: 'msg' }, message),
        content,
        actions.map((a) => h('button', { class: `btn ${a.style || ''}`, onClick: () => close(a.value) }, a.label)),
        cancel && h('button', { class: 'btn ghost', onClick: () => close(null) }, cancel)));
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    const first = overlay.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  });
}

export const confirmSheet = (title, message, okLabel = 'Conferma', style = 'primary') =>
  sheet({ title, message, actions: [{ label: okLabel, value: true, style }] }).then((v) => v === true);

// ---------- toast ----------
let toastEl = null;
let toastTimer = null;
/** toast(testo, {action, onAction, ms}) — un solo toast alla volta. */
export function toast(text, { action = null, onAction = null, ms = 4000 } = {}) {
  if (toastEl) toastEl.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: `toast${document.querySelector('.restbar') ? ' above-rest' : ''}`, role: 'status' },
    h('div', { class: 'grow' }, text),
    action && h('button', { class: 'btn ghost sm', onClick: () => { el.remove(); toastEl = null; onAction && onAction(); } }, action));
  toastEl = el;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => { el.remove(); if (toastEl === el) toastEl = null; }, ms);
}

/** Formatta date ISO in italiano. */
export const fmtDate = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('it-IT', opts);
};
export const fmtTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
};
export function ago(iso, now = Date.now()) {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return 'oggi';
  if (days === 1) return 'ieri';
  if (days < 7) return `${days} giorni fa`;
  if (days < 14) return '1 settimana fa';
  if (days < 60) return `${Math.floor(days / 7)} settimane fa`;
  return fmtDate(iso, { day: 'numeric', month: 'short', year: 'numeric' });
}
