// S3 — Allenamento attivo: card per esercizio, righe serie, barra del recupero, Termina.

import { h, icon, sheet, confirmSheet, toast } from '../ui/dom.js';
import { app, go } from '../state.js';
import * as S from '../workout/session.js';
import { adjust, skip, remaining } from '../workout/timer.js';
import { mutate, toggle, finishWorkout, discardWorkout, addExercisesToSession, wakeLockSupported, unlockAudio } from '../workout/controller.js';
import { initials } from '../lib/search.js';
import { formatKg } from '../lib/number.js';
import { openPicker } from './picker.js';
import { uuid } from '../lib/config.js';
import { exerciseHrefFor } from './exercises.js';

const SS_COLORS = ['var(--superset-1)', 'var(--superset-2)', 'var(--superset-3)'];
const REST_OPTIONS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
let wakeHintShown = false;

export function renderWorkout() {
  const s = app.session;
  if (!s) { go('#/'); return []; }
  const letters = [...new Set(s.exercises.map((e) => e.superserie).filter(Boolean))];
  const ssColor = (l) => SS_COLORS[letters.indexOf(l) % SS_COLORS.length];

  return [
    h('header', { class: 'topbar' },
      h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Riduci' }, icon('down')),
      h('h1', null, s.nome, h('div', { class: 'sub' }, h('span', { 'data-clock': '' }, ''), ' · ', `${S.counts(s).done} serie`)),
      h('button', { class: 'btn success sm', style: { marginRight: '4px' }, onClick: onFinish }, 'Termina')),
    h('main', { class: 'screen full' },
      !wakeLockSupported() && !wakeHintShown && h('div', { class: 'banner small', ref: () => { wakeHintShown = true; } }, 'Lo schermo può spegnersi: il timer riprende giusto al ritorno.'),
      s.exercises.length === 0 && h('div', { class: 'empty' }, 'Nessun esercizio. Aggiungine uno per iniziare.'),
      s.exercises.map((ex, i) => exerciseCard(ex, i, ssColor)),
      h('button', { class: 'btn block primary', style: { marginTop: 'var(--space-2)' }, onClick: () => openPicker({ onAdd: (list) => list.length && addExercisesToSession(list) }) }, icon('plus'), 'Aggiungi esercizio'),
      h('button', { class: 'btn block ghost danger-text', style: { marginTop: 'var(--space-6)' }, onClick: onDiscard }, 'Annulla allenamento')),
    s.restEndsAt != null ? restBar(s) : null,
  ];
}

function exerciseCard(ex, index, ssColor) {
  const sets = ex.sets;
  return h('section', { class: `ex-card${ex.superserie ? ' ss' : ''}`, style: ex.superserie ? { '--ss-color': ssColor(ex.superserie) } : null, 'aria-label': ex.nome },
    h('div', { class: 'ex-head' },
      h('span', { class: 'thumb sm', 'aria-hidden': 'true' }, initials(ex.nome)),
      h('div', { class: 'grow' },
        h('a', { class: 'ex-name ex-link', href: exerciseHrefFor(ex.esercizio_id, ex.nome) }, ex.nome, ' ', ex.superserie ? h('span', { class: 'ss-badge', 'aria-label': `superserie ${ex.superserie}` }, ex.superserie) : null)),
      h('button', { class: 'icon-btn', 'aria-label': `Opzioni ${ex.nome}`, onClick: () => exerciseMenu(ex, index) }, icon('more'))),
    h('div', { class: 'ex-meta' },
      h('button', { class: 'small', style: { color: 'var(--text-accent)', minHeight: '32px' }, onClick: () => restMenu(ex) },
        icon('clock', { style: 'width:14px;height:14px;vertical-align:-2px;margin-right:4px' }),
        ex.recupero_s ? `Recupero ${S.formatClock(ex.recupero_s)}` : 'Recupero spento'),
      ex.target ? h('span', { class: 'muted' }, ` · obiettivo ${[ex.target.kg != null ? `${formatKg(ex.target.kg)} kg` : null, ex.target.repsMin != null ? `${ex.target.repsMin}${ex.target.repsMax && ex.target.repsMax !== ex.target.repsMin ? `–${ex.target.repsMax}` : ''} rip.` : null].filter(Boolean).join(' × ')}`) : null,
      ex.unknown ? h('div', { style: { color: 'var(--set-warmup-fg)' } }, 'Non trovato nella libreria: verrà salvato con questo nome.') : null),
    ex.note ? h('div', { class: 'ex-note' }, ex.note) : null,
    h('div', { class: 'sets', role: 'table', 'aria-label': `Serie di ${ex.nome}` },
      h('div', { class: 'set-head', role: 'row' }, h('span', null, 'Serie'), h('span', null, 'Precedente'), h('span', null, 'Kg'), h('span', null, 'Rip.'), h('span', { class: 'sr-only' }, 'Fatta')),
      sets.map((set, i) => setRow(ex, set, i))),
    h('button', { class: 'btn sm add-set', onClick: () => mutate((s) => S.addSet(s, ex.key, () => uuid())) }, icon('plus', { style: 'width:16px;height:16px' }), 'Aggiungi serie'));
}

function setRow(ex, set, i) {
  const label = S.setLabel(ex, i);
  const prev = S.previousFor(ex, i);
  const sug = S.suggestionFor(ex, i);
  const bodyweight = ex.tipo_misura === 'corpo_libero';
  const kgPh = sug.kg != null ? formatKg(sug.kg) : bodyweight ? '+kg' : 'kg';
  const repsPh = sug.reps != null ? String(sug.reps) : 'rip.';
  let kgInput;
  let repsInput;
  const onField = (field) => (e) => {
    e.target.classList.remove('invalid');
    mutate((s) => S.updateSetField(s, ex.key, set.id, field, e.target.value), { mode: 'soft', render: false });
  };
  const common = { class: 'set-input', type: 'text', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
    onFocus: (e) => { unlockAudio(); setTimeout(() => e.target.select(), 0); },
    onKeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } };
  kgInput = h('input', { ...common, inputmode: 'decimal', value: set.kg, placeholder: kgPh, 'aria-label': `Kg serie ${label}`, onInput: onField('kg') });
  repsInput = h('input', { ...common, inputmode: 'numeric', pattern: '[0-9]*', value: set.reps, placeholder: repsPh, 'aria-label': `Ripetizioni serie ${label}`, onInput: onField('reps') });

  const onCheck = () => {
    const r = toggle(ex.key, set.id);
    if (r.error) {
      (r.field === 'kg' ? kgInput : repsInput).classList.add('invalid');
      toast(r.error);
      return;
    }
  };

  return h('div', { class: `set-row${set.done ? ' done' : ''}`, role: 'row' },
    h('button', { class: `set-badge ${set.tipo}`, 'aria-label': `Serie ${label}, ${S.TIPO_LABEL[set.tipo]}: cambia tipo o elimina`, onClick: () => setMenu(ex, set, label) }, label),
    h('button', { class: 'prev', 'aria-label': prev ? `Precedente ${S.formatPrev(prev)}: copia` : 'Nessun precedente', onClick: () => copyPrev(ex, set, prev) }, S.formatPrev(prev)),
    kgInput,
    repsInput,
    h('button', { class: 'check', 'aria-label': set.done ? `Togli completamento serie ${label}` : `Completa serie ${label}`, 'aria-pressed': set.done ? 'true' : 'false', onClick: onCheck },
      h('span', null, icon('check'))));
}

function copyPrev(ex, set, prev) {
  if (!prev || set.done) return;
  mutate((s) => {
    let n = S.updateSetField(s, ex.key, set.id, 'kg', prev.kg != null ? formatKg(prev.kg) : '');
    n = S.updateSetField(n, ex.key, set.id, 'reps', prev.reps != null ? String(prev.reps) : '');
    return n;
  }, { mode: 'soft' });
}

async function setMenu(ex, set, label) {
  const choice = await sheet({
    title: `Serie ${label}`,
    actions: [
      ...S.TIPI.map((t) => ({ label: `${S.TIPO_LETTER[t] ? S.TIPO_LETTER[t] + ' · ' : ''}${S.TIPO_LABEL[t]}${set.tipo === t ? ' ✓' : ''}`, value: t })),
      { label: 'Elimina serie', value: 'elimina', style: 'danger' },
    ],
  });
  if (!choice) return;
  if (choice === 'elimina') {
    const before = app.session;
    await mutate((s) => S.removeSet(s, ex.key, set.id));
    toast('Serie eliminata', { action: 'Annulla', ms: 5000, onAction: () => mutate(() => before) });
  } else {
    mutate((s) => S.setTipo(s, ex.key, set.id, choice));
  }
}

async function exerciseMenu(ex, index) {
  const n = app.session.exercises.length;
  const choice = await sheet({
    title: ex.nome,
    actions: [
      index > 0 && { label: 'Sposta su', value: 'up' },
      index < n - 1 && { label: 'Sposta giù', value: 'down' },
      { label: 'Cambia recupero', value: 'rest' },
      { label: 'Rimuovi esercizio', value: 'remove', style: 'danger' },
    ].filter(Boolean),
  });
  if (choice === 'up') mutate((s) => S.moveExercise(s, ex.key, -1));
  if (choice === 'down') mutate((s) => S.moveExercise(s, ex.key, 1));
  if (choice === 'rest') restMenu(ex);
  if (choice === 'remove') {
    const before = app.session;
    await mutate((s) => S.removeExercise(s, ex.key));
    toast(`${ex.nome} rimosso`, { action: 'Annulla', ms: 5000, onAction: () => mutate(() => before) });
  }
}

async function restMenu(ex) {
  const v = await sheet({
    title: `Recupero · ${ex.nome}`,
    actions: REST_OPTIONS.map((sec) => ({ label: `${sec ? S.formatClock(sec) : 'Spento'}${ex.recupero_s === sec ? ' ✓' : ''}`, value: String(sec) })),
  });
  if (v != null) mutate((s) => S.setRest(s, ex.key, Number(v)));
}

function restBar(s) {
  const left = remaining(s.restEndsAt);
  return h('div', { class: 'restbar', role: 'timer', 'aria-live': 'off' },
    h('div', { class: 'track', style: { width: '0%' } }),
    h('div', { class: 'grow' }, h('div', { class: 'lbl' }, 'Recupero'), h('div', { class: 'time' }, S.formatClock(left))),
    h('button', { class: 'btn sm', 'aria-label': 'Meno 15 secondi', onClick: () => mutate((x) => adjust(x, -15), { mode: 'soft' }) }, '−15'),
    h('button', { class: 'btn sm', 'aria-label': 'Più 15 secondi', onClick: () => mutate((x) => adjust(x, 15), { mode: 'soft' }) }, '+15'),
    h('button', { class: 'btn sm primary', onClick: () => mutate((x) => skip(x), { mode: 'soft' }) }, 'Salta'));
}

async function onFinish() {
  const s = app.session;
  const { done, open } = S.counts(s);
  let choice;
  if (done === 0) {
    choice = await sheet({ title: 'Nessuna serie completata', message: 'Scartare l\'allenamento?', actions: [{ label: 'Scarta', value: 'discard', style: 'danger' }], cancel: 'Continua' });
    if (choice === 'discard') { await discardWorkout(); go('#/'); }
    return;
  }
  if (open > 0) {
    choice = await sheet({
      title: 'Terminare l\'allenamento?',
      message: `${open} ${open === 1 ? 'serie non completata' : 'serie non completate'}. Dopo potrai correggerlo solo nel foglio.`,
      actions: [
        { label: 'Scarta le serie vuote e termina', value: 'finish', style: 'primary' },
        { label: 'Segna tutte come completate', value: 'all' },
      ],
      cancel: 'Continua',
    });
  } else {
    choice = await sheet({ title: 'Terminare l\'allenamento?', message: 'Dopo potrai correggerlo solo nel foglio.', actions: [{ label: 'Termina', value: 'finish', style: 'primary' }], cancel: 'Continua' });
  }
  if (!choice) return;
  let session = app.session;
  if (choice === 'all') session = S.completeAll(session);
  const id = await finishWorkout(session);
  go(id ? `#/riepilogo/${id}` : '#/');
}

async function onDiscard() {
  const ok = await confirmSheet('Annullare l\'allenamento?', 'Le serie di questo allenamento verranno cancellate dal telefono e dal foglio.', 'Annulla allenamento', 'danger');
  if (!ok) return;
  await discardWorkout();
  go('#/');
}
