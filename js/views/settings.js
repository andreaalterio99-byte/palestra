// S9 — Impostazioni: collegamento al foglio, sync, preferenze, backup, storico, info app.

import { h, icon, sheet, confirmSheet, toast, fmtDate, fmtTime, ago } from '../ui/dom.js';
import { app, rerender } from '../state.js';
import { topbar, backLink, syncView } from './common.js';
import { parseConfig, shortUrl } from '../lib/config.js';
import { ping, syncNow, saveConfig, syncStatus } from '../sync/engine.js';
import { applyPull } from '../library.js';
import { getMeta, setMeta, exportBackup, importBackup, applyHistory } from '../store.js';
import { historyFromSheet, tableToObjects } from '../lib/sheetdata.js';
import { APP_VERSION } from '../version.js';

const CONNECT_ERR = {
  network: 'Non riesco a raggiungere lo script. Controlla l\'URL e la connessione.',
  timeout: 'Lo script non ha risposto in tempo. Riprova con una connessione migliore.',
  'not-json': 'L\'URL risponde con una pagina invece che con i dati: non è il deploy /exec giusto, o lo script non è autorizzato.',
  'wrong-app': 'L\'URL non è lo script di questa app.',
  UNAUTHORIZED: 'Token non valido. Copia di nuovo la configurazione generata da setup().',
  SCHEMA_ERROR: 'Il foglio non ha i tab o le colonne attese: esegui setup() nello script.',
};

export function renderSettings(info) {
  const { stats, config, invalid, persisted } = info;
  const st = syncStatus();
  const v = syncView();
  const msg = h('div', { class: 'small', role: 'status', 'aria-live': 'polite' });
  const ta = h('textarea', { placeholder: 'Incolla qui la configurazione (URL|token oppure il link con #setup=)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Configurazione' });

  async function connect() {
    const cfg = parseConfig(ta.value);
    if (!cfg) { msg.textContent = 'La configurazione deve avere la forma URL|token (oppure il link generato da setup()).'; msg.style.color = 'var(--sync-error)'; return; }
    msg.style.color = ''; msg.textContent = 'Verifico lo script…';
    const p = await ping(cfg.url);
    if (!p.ok) { msg.textContent = CONNECT_ERR[p.kind] || p.detail || 'Errore'; msg.style.color = 'var(--sync-error)'; return; }
    msg.textContent = 'Script trovato. Verifico il token e scarico routine ed esercizi…';
    const r = await syncNow({ config: cfg, pull: { tabs: ['Routine', 'Esercizi'] } });
    if (!r.ok) { msg.textContent = CONNECT_ERR[r.error] || `Errore: ${r.error}${r.detail ? ` (${r.detail})` : ''}`; msg.style.color = 'var(--sync-error)'; return; }
    await saveConfig(cfg);
    app.configured = true;
    const c = await applyPull(r.pull);
    ta.value = '';
    toast(`Collegato. Trovate ${c?.routines ?? 0} routine e ${c?.exercises ?? 0} esercizi.`, { ms: 5000 });
    rerender();
  }

  async function verify() {
    msg.style.color = ''; msg.textContent = 'Verifico…';
    const r = await syncNow({ pull: { tabs: ['Routine', 'Esercizi'] } });
    if (r.ok) {
      const c = await applyPull(r.pull);
      msg.textContent = `Collegamento a posto. ${c.routines} routine, ${c.exercises} esercizi.`;
    } else if (r.skipped) {
      msg.textContent = 'Un invio è già in corso: riprova tra poco.';
    } else {
      msg.textContent = CONNECT_ERR[r.error] || `Errore: ${r.error}${r.detail ? ` (${r.detail})` : ''}`;
      msg.style.color = 'var(--sync-error)';
    }
    setTimeout(rerender, 1500);
  }

  async function paste() {
    try { ta.value = await navigator.clipboard.readText(); } catch { toast('Incolla a mano: tieni premuto nel campo.'); }
  }

  async function disconnect() {
    if (!(await confirmSheet('Scollegare il foglio?', 'I dati restano sul telefono. Per ricollegarti servirà di nuovo la configurazione.', 'Scollega', 'danger'))) return;
    await saveConfig(null);
    await setMeta('config', undefined);
    app.configured = false;
    rerender();
  }

  async function doExport() {
    const data = await exportBackup();
    const name = `palestra-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const file = new File([blob], name, { type: 'application/json' });
    let shared = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); shared = true; } catch (e) { if (e.name === 'AbortError') return; }
    }
    if (!shared) {
      const a = h('a', { href: URL.createObjectURL(blob), download: name });
      document.body.appendChild(a); a.click(); a.remove();
    }
    app.lastExport = Date.now();
    await setMeta('lastExport', app.lastExport);
    toast(`Backup: ${data.workouts.length} allenamenti, ${data.sets.length} serie.`);
    rerender();
  }

  function doImport() {
    const input = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      try {
        const json = JSON.parse(await f.text());
        if (!(await confirmSheet('Importare il backup?', `${json.workouts?.length ?? 0} allenamenti e ${json.sets?.length ?? 0} serie. Quelli già presenti non vengono duplicati e verranno inviati al foglio.`, 'Importa'))) return;
        const r = await importBackup(json);
        toast(`Importati ${r.workouts} allenamenti e ${r.sets} serie.`);
        syncNow().catch(console.error);
        rerender();
      } catch (e) {
        toast(e.message || 'File non valido');
      }
    });
    document.body.appendChild(input);
    input.click();
  }

  async function reloadHistory() {
    const ok = await confirmSheet('Ricaricare lo storico dal foglio?', 'Scarica gli ultimi 12 mesi di Allenamenti e Serie (può pesare qualche centinaio di KB: meglio con il Wi-Fi). I dati non ancora inviati non vengono toccati.', 'Ricarica');
    if (!ok) return;
    const d = new Date(); d.setFullYear(d.getFullYear() - 1);
    const da = d.toISOString().slice(0, 10);
    toast('Scarico lo storico…', { ms: 10000 });
    const r = await syncNow({ pull: { tabs: ['Allenamenti', 'Serie'], da } });
    if (!r.ok) { toast(CONNECT_ERR[r.error] || `Errore: ${r.error}`); return; }
    const hist = historyFromSheet(tableToObjects(r.pull?.Allenamenti), tableToObjects(r.pull?.Serie));
    const res = await applyHistory(hist, {
      da,
      confirm: (reason) => confirmSheet('Righe mancanti nel foglio', `${reason}\nSe le hai cancellate tu nel foglio, rimuovile anche dal telefono. Altrimenti annulla e controlla il foglio.`, 'Rimuovi dal telefono', 'danger'),
    });
    toast(`Storico aggiornato: ${res.added} righe dal foglio${res.removed ? `, ${res.removed} rimosse` : ''}.`);
    rerender();
  }

  async function requestPersist() {
    try {
      app.persisted = await navigator.storage.persist();
      await setMeta('persisted', app.persisted);
    } catch { app.persisted = false; }
    rerender();
  }

  const defaultRest = h('select', { 'aria-label': 'Recupero predefinito', onChange: async (e) => {
    app.settings.defaultRest = Number(e.target.value);
    await setMeta('settings', app.settings);
  } }, [30, 45, 60, 75, 90, 120, 150, 180, 240].map((s) => h('option', { value: String(s), selected: app.settings.defaultRest === s }, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)));
  const sound = h('input', { type: 'checkbox', checked: app.settings.sound, style: { width: '24px', height: '24px' }, onChange: async (e) => {
    app.settings.sound = e.target.checked;
    await setMeta('settings', app.settings);
  } });

  const lastOk = st.lastOkAt ? `${ago(st.lastOkAt) === 'oggi' ? 'oggi' : ago(st.lastOkAt)} alle ${fmtTime(new Date(st.lastOkAt).toISOString())}` : 'mai';

  return [
    topbar('Impostazioni', { left: backLink('#/') }),
    h('main', { class: 'screen' },
      h('h3', null, 'Foglio Google'),
      h('div', { class: 'card' },
        config
          ? [
            h('dl', { class: 'kv' },
              h('dt', null, 'Stato'), h('dd', null, v.title),
              h('dt', null, 'Script'), h('dd', { class: 'small' }, shortUrl(config.url)),
              h('dt', null, 'Ultimo invio riuscito'), h('dd', null, lastOk)),
            st.lastError ? h('p', { class: 'small', style: { color: 'var(--sync-error)' } }, `Ultimo errore: ${CONNECT_ERR[st.lastError] || st.lastError}${st.lastErrorDetail ? ` (${st.lastErrorDetail})` : ''}`) : null,
            h('div', { class: 'btns', style: { marginTop: 'var(--space-3)' } },
              h('button', { class: 'btn sm primary', onClick: verify }, 'Sincronizza ora'),
              h('button', { class: 'btn sm ghost danger-text', onClick: disconnect }, 'Scollega')),
            h('p', { class: 'small muted', style: { marginTop: 'var(--space-3)' } }, 'Per cambiare foglio o token incolla qui sotto la nuova configurazione.'),
          ]
          : h('p', { class: 'secondary' }, 'Incolla la configurazione prodotta da setup() nel foglio (stringa URL|token o link con #setup=). Resta solo su questo telefono.'),
        ta,
        h('div', { class: 'btns', style: { marginTop: 'var(--space-2)' } },
          h('button', { class: 'btn sm', onClick: paste }, 'Incolla'),
          h('button', { class: 'btn sm primary', onClick: connect }, 'Verifica e collega')),
        msg),

      invalid.length ? [
        h('h3', null, 'Da correggere'),
        h('div', { class: 'card small' },
          h('p', { class: 'secondary' }, 'Il foglio ha rifiutato questi allenamenti (dati non validi). Restano sul telefono.'),
          invalid.map((i) => h('div', null, `${i.nome || i.workoutId}: ${i.error?.field || ''} ${i.error?.message || i.error?.code || ''}`))),
      ] : null,

      h('h3', null, 'Allenamento'),
      h('div', { class: 'card' },
        h('label', { class: 'row between' }, h('span', null, 'Recupero predefinito'), h('span', { style: { width: '110px' } }, defaultRest)),
        h('label', { class: 'row between', style: { marginTop: 'var(--space-3)' } }, h('span', null, 'Suono a fine recupero'), sound)),

      h('h3', null, 'Dati'),
      h('div', { class: 'card' },
        h('dl', { class: 'kv' },
          h('dt', null, 'Allenamenti sul telefono'), h('dd', null, String(stats.workouts)),
          h('dt', null, 'Serie sul telefono'), h('dd', null, String(stats.sets)),
          h('dt', null, 'Serie confermate dal foglio'), h('dd', null, String(stats.setsConfirmed)),
          h('dt', null, 'In attesa di invio'), h('dd', { style: stats.pendingWorkouts ? { color: 'var(--sync-queued)' } : null }, `${stats.pendingWorkouts} allenamenti`),
          h('dt', null, 'Ultimo backup'), h('dd', null, app.lastExport ? ago(app.lastExport) : 'mai')),
        h('div', { class: 'btns', style: { marginTop: 'var(--space-3)' } },
          h('button', { class: 'btn sm primary', onClick: doExport }, 'Esporta backup (JSON)'),
          h('button', { class: 'btn sm', onClick: doImport }, 'Importa backup'),
          config && h('button', { class: 'btn sm', onClick: reloadHistory }, 'Ricarica storico dal foglio'))),

      h('h3', null, 'App'),
      h('div', { class: 'card' },
        h('dl', { class: 'kv' },
          h('dt', null, 'Versione'), h('dd', null, APP_VERSION),
          h('dt', null, 'Modalità'), h('dd', null, app.standalone ? 'installata' : 'browser'),
          h('dt', null, 'Uso offline'), h('dd', null, navigator.serviceWorker?.controller ? 'pronto' : 'non attivo (riapri l\'app)'),
          h('dt', null, 'Archivio persistente'), h('dd', null, persisted == null ? 'sconosciuto' : persisted ? 'sì' : 'no')),
        persisted ? null : h('div', { class: 'btns', style: { marginTop: 'var(--space-3)' } }, h('button', { class: 'btn sm', onClick: requestPersist }, 'Chiedi archivio persistente')),
        app.updateReady && h('div', { class: 'btns', style: { marginTop: 'var(--space-3)' } },
          h('button', { class: 'btn sm primary', disabled: !!app.session, onClick: () => window.__applyUpdate?.() }, app.session ? 'Aggiorna dopo l\'allenamento' : 'Aggiorna alla nuova versione')),
        h('p', { class: 'small muted', style: { marginTop: 'var(--space-3)' } }, 'Esercizi: libreria propria in italiano. I dati restano su questo telefono e nel tuo foglio Google.'))),
  ];
}

export async function settingsInfo(stats) {
  return {
    stats,
    config: await getMeta('config'),
    invalid: (await getMeta('invalid')) || [],
    persisted: app.persisted,
  };
}
