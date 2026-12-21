# Spike v0.0 — Il backend Google Sheets regge dall'iPhone in palestra?

Scopo: prima di scrivere l'app vera, verificare che una PWA su GitHub Pages possa scrivere in un Google Sheet tramite Apps Script **senza duplicati e senza falsi "salvato"**, con la rete della palestra. Gate del piano (vedi `.claude/council/sessions/…/plan.md`, T01-T03).

Tempo stimato: 1-2 serate (inferenza).

## 1. Foglio di prova + script (circa 10 minuti)

1. Crea un Google Sheet nuovo, ad esempio "Spike Palestra". Non usare il foglio definitivo.
2. Estensioni → **Apps Script**. Cancella il contenuto di `Codice.gs` e incolla `spike/Code.gs`.
3. Esegui **`setupSpike`** dal menu ▶ e autorizza. La schermata di autorizzazione deve chiedere accesso **solo a questo foglio** (`@OnlyCurrentDoc`).
4. Apri **Esecuzioni → log** e copia il **token**.
5. **Deploy → Nuovo deployment → App web**: *Esegui come: io*, *Chi ha accesso: chiunque*. Copia l'URL che finisce in `/exec`.
6. Esegui `logExecUrl` e annota se il log mostra `/exec` o `/dev` (verifica per la v0.1).

> Per aggiornare lo script in seguito usa **Gestisci deployment → ✏️ → Versione: Nuova versione**. *Nuovo deployment* cambia l'URL.

## 2. Pubblicare la pagina (GitHub Pages)

1. Crea un repo su GitHub, pubblico (Pages gratuito) o privato se hai un piano che lo consente. Nel repo **non ci sono segreti**: token e URL si incollano solo sul telefono.
2. Pusha questa cartella e attiva **Settings → Pages → Deploy from branch → `main` / root**.
3. La pagina sarà su `https://<utente>.github.io/<repo>/spike/`.

## 3. Sull'iPhone

1. Apri l'URL in Safari. Sezione 2: incolla `URL_EXEC|TOKEN` → **Salva e fai ping**.
2. Annota l'**Istanza IDB** mostrata in Safari.
3. Condividi → **Aggiungi alla schermata Home** → apri dall'icona.
4. Nella PWA: l'**Istanza IDB** deve essere **diversa** da quella di Safari, cioè storage separato. Quindi la configurazione va **incollata di nuovo dentro la PWA**. Mandati la stringa con un messaggio a te stesso o con le Note, e cancellala dopo.
5. Tocca **Chiedi storage persistente** e annota il risultato.

## 4. Prove a casa (con il foglio aperto sul computer)

| Prova | Cosa fare | Esito atteso |
|---|---|---|
| T1 | 1 riga | `OK … ins 1`, riga nel tab Spike. Il registro mostra "redirect seguito" (302 verso googleusercontent) |
| T2 | retry ×5 stesso id | 1 sola riga con `scritture = 5` |
| T3 | 25 righe | `ins 25`; annota la latenza |
| T4 | timeout forzato | prima `ERR [network]` (il client si arrende dopo 3 s), poi `ins 0 · agg 3`: il server aveva scritto comunque, nessun duplicato |
| T5 | URL sbagliato | `ERR [not-json]`, **mai** OK |
| T6 | token errato | `ERR [server-error] UNAUTHORIZED`, nessuna riga |
| Kill | chiudi la PWA dall'app switcher e riaprila | il contatore **Aperture** cresce, la configurazione c'è ancora |
| Wake Lock | tocca *Prova Wake Lock* e aspetta oltre il blocco automatico | lo schermo resta acceso (iOS ≥ 18.4) |
| Duplicati | nell'editor Apps Script esegui `checkDuplicates` | `id duplicati: 0` |

Prova anche un deploy "rotto": modifica lo script, salva una nuova versione che richiede una nuova autorizzazione e non autorizzarla, poi T1. Deve risultare `ERR`, mai OK.

## 5. In palestra

Tocca **Invia una riga** almeno **20 volte** durante un allenamento, in punti diversi: spogliatoio, sala pesi, vicino ai macchinari. Poi **Copia risultati** e incollali in una nota.

## Criteri di uscita (decidono il passo successivo)

- [ ] ≥ 20 invii dalla palestra, **p95 < 5000 ms**
- [ ] T2 e T4: **0 duplicati** (`checkDuplicates` = 0)
- [ ] T5 e T6: **nessun falso OK**
- [ ] Storage Safari ≠ PWA (istanze diverse) → setup "incolla nella PWA" confermato
- [ ] Aperture conservate dopo il kill
- [ ] Annotati: `persist()`, `AbortSignal.timeout`, Wake Lock, `/exec` vs `/dev`

**Decisione:** tutti spuntati → si passa alla fase 1 (setup del foglio vero, doPost completo, shell PWA). p95 alto o molti fallimenti → "sync solo a Termina" (era la proposta di Pathfinder). Duplicati o falsi OK → si rivede il backend prima di andare avanti.

## Riportare i risultati

Incolla in chat i risultati copiati (sezione 4 della pagina) e le note della checklist: aggiorno il contratto di accettazione (US-001) e riprendiamo con `/council --resume`.
