# Backend Apps Script (v0.1)

File da incollare nel progetto Apps Script del foglio **Palestra** (Estensioni → Apps Script):

| File | Contenuto |
|---|---|
| `Code.gs` | schema dei tab, `setup()`, Dashboard, `setupLink()`, `rotateToken()`, `doGet` (ping) |
| `Sync.gs` | `doPost`: sync idempotente (upsert per UUID, `rev_app`, `_Cestino`, pull, `_Log`) |
| `Seed.gs` | libreria esercizi di partenza: **generato** da `python3 tools/build_library.py`, non modificarlo a mano |

> Da usare **dopo** lo spike (`spike/README.md`). Lo spike usa un foglio di prova separato.

## Primo setup
1. Foglio Google vuoto "Palestra" → Estensioni → Apps Script → crea i tre file e incolla il contenuto.
2. Esegui **`setup()`** e autorizza: la schermata deve chiedere accesso solo a questo foglio. È idempotente: rieseguila quando vuoi, serve anche a ripararlo (aggiunge tab o colonne mancanti, non tocca i dati).
3. **Deploy → Nuovo deployment → App web**, *Esegui come: io*, *Chi ha accesso: chiunque*. Copia l'URL `/exec`.
4. Impostazioni progetto → Proprietà script: aggiungi `EXEC_URL` = l'URL `/exec`. Facoltativo: `PAGES_URL` = indirizzo GitHub Pages dell'app.
5. Esegui **`setupLink()`** (lo fa anche `setup()` alla fine) e incolla la stringa che compare nel log **dentro l'app installata** (Impostazioni → Incolla configurazione).

> Con clasp si può evitare il passo 4: un file `Deploy.gs` fuori dal repo con `const DEPLOY_EXEC_URL = '…/exec'` e `const DEPLOY_PAGES_URL = '…'` viene letto da `setupLink()`.

## Aggiornare lo script
Sempre **Gestisci deployment → ✏️ → Versione: Nuova versione**. *Nuovo deployment* cambia l'URL e l'app smette di sincronizzare.

## Cose utili
- `rebuildDashboard()`: ricrea il tab Dashboard, ad esempio dopo aver spostato colonne in `Serie`.
- `rotateToken()`: genera un token nuovo, poi reincolla il link nell'app.
- `_Cestino`: ogni riga cancellata dall'app viene copiata qui (colonna `riga_json`) prima di essere eliminata.
- `_Log`: una riga per richiesta (esito, ms). Si accorcia da solo oltre 2.500 righe.

## Da verificare sul foglio reale (non testabile in locale)
- Le formule del Dashboard usano `MAP`/`LAMBDA`/`FILTER`: controlla che il grafico si popoli dopo i primi allenamenti.
- La schermata di autorizzazione deve mostrare solo l'accesso a "questo foglio" (`@OnlyCurrentDoc`).
