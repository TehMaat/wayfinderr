# Wayfinderr

<!-- standard:inizio · TehMaat/unified-docs v1.3.0 · non modificare qui: si cambia in TehMaat/unified-docs -->
## Standard comune

Queste regole valgono in tutti i repo di TehMaat e arrivano da `TehMaat/unified-docs`. Non si cambiano qui: per cambiarne una si apre una issue su `TehMaat/unified-docs`. Se in questo repo una regola non va bene, l'eccezione si scrive, con il motivo, nella parte locale di questo file (sezione «Eccezioni allo standard»). I file comuni sono elencati in `.github/standard/file.txt` e non si modificano qui; la CI lo controlla. I dettagli stanno in `.github/standard/`: aprili solo quando servono.

- **Lingua**: con il maintainer, nelle issue, nelle PR e nei commit si scrive in italiano. README e docs in due lingue: `README.md` e `docs/en/` in inglese, `README.it.md` e `docs/it/` in italiano. L'interfaccia è in italiano e in inglese, con i testi nei file di traduzione e mai scritti nel codice. Il CHANGELOG è solo in inglese. Dettagli in `lingue.md`.
- **Proposte → issue**: ogni proposta del maintainer (funzione, modifica, problema, idea) diventa una issue con le sezioni dei moduli in `.github/ISSUE_TEMPLATE/` e l'etichetta `da-approvare`. Prima si cerca una issue aperta sullo stesso tema. Dai il link e **fermati**: si scrive codice solo dopo l'okay (etichetta `approvata` o un commento), oppure subito se la proposta dice esplicitamente «vai». Le idee nate durante il lavoro diventano issue nuove. Dettagli in `processo.md`.
- **PR**: un branch per issue. La PR segue `.github/pull_request_template.md`, scrive `Closes #N` e la versione. Codice, test, docs nelle due lingue, screenshot e CHANGELOG cambiano nella stessa PR.
- **Versione**: sta in `VERSION`. Ogni PR che cambia l'app la alza con `python3 .github/standard/bump.py patch|minor` (patch per sole correzioni, minor per novità o cambi di comportamento, major solo se lo chiede il maintainer). Le PR di sole docs, test, CI o Dependabot non la cambiano. Al merge la CI crea tag e release. Dettagli in `versioni.md`.
- **CHANGELOG**: `CHANGELOG.md` nella radice, in inglese, per chi usa l'app. Le voci vanno in `## [Unreleased]`, sotto `### New`, `### Fixed` e `### Upgrade notes`, con il numero della issue o della PR.
- **Commit**: una riga breve in italiano; il corpo solo se serve spiegare un perché.
- **Dati inventati**: negli esempi, nei test, nelle docs e negli screenshot mai nomi, indirizzi, email, host, chiavi o titoli veri. Domini `example.org`, IP `192.0.2.x`, `198.51.100.x`, `203.0.113.x`. Dettagli in `dati.md`.
- **README e docs**: in cima al README ci sono il banner, i badge (con Full Vibe Coded) e l'avviso Full Vibe Coded, seguiti da sezioni fisse; le pagine sono uguali in `docs/en/` e `docs/it/`; le immagini stanno in `docs/img/`. Dettagli in `readme.md`.
- **Branch**: si cancellano da soli dopo il merge e, se abbandonati, dopo 30 giorni. Mai quelli con una PR aperta o un commit negli ultimi 7 giorni; mai quelli `keep/…`.
- **Altri repo**: le loro issue si citano come `TehMaat/<repo>#N`.
<!-- standard:fine -->

## Questo progetto

Wayfinderr fa il rip dei dischi dei film, controlla le tracce italiane e carica ogni MKV sul server con più spazio libero: backend Node in `backend/`, frontend Next.js in `frontend/`, runner di MakeMKV in `makemkv/`, Docker Compose.

- **Versione**: in `VERSION`, `backend/package.json` e `frontend/package.json`, sempre lo stesso numero; `bump.py` li aggiorna insieme. Al merge il workflow «Release» crea tag e release e avvia «Docker images» sul tag.
- **Documentazione e screenshot** nella stessa PR, in inglese e in italiano: i due README e le pagine di `docs/en/` e `docs/it/` (`configuration.md` per le impostazioni, con `.env.example` e il compose; `api.md` per gli endpoint; `usage.md` per funzioni e comportamento; `architecture.md` e i suoi diagrammi per la struttura; `troubleshooting.md`). Diagrammi in Mermaid in `docs/diagrams/<nome>.<lingua>.mmd`, disegnati con `node scripts/docs-diagrams.mjs`. Quando cambia l'interfaccia, screenshot di nuovo con `node scripts/screenshots/run.mjs` (in `docs/img/screenshot/<lingua>/<nome>-<tema>.png`, in inglese e in italiano; una pagina o un dialogo nuovo ha il suo scatto in `scripts/screenshots/shots.mjs`), guardali e committa i PNG. Dettagli in «Documentation and screenshots» di `CONTRIBUTING.md`.
- **Traduzioni** (#120): il testo inglese è la chiave (`t()`, `tn()`, `tk()` di `frontend/lib/i18n.ts`), la traduzione italiana va in `frontend/lib/i18n/it.ts`. I messaggi del backend restano in inglese e li traduce `tr()` nel browser; `npm test` in `frontend` fallisce se manca una traduzione, anche di un messaggio del backend.
- **Banner e anteprima del link**: dati in `.github/progetto.json`, `node .github/standard/immagini.mjs`.
- **Nomi inventati**: niente film, torrent, gruppi di release o tracker veri (host `example.invalid`, titoli di fantasia).

## Eccezioni allo standard

- **Host d'esempio**: `example.invalid` oltre a `example.org`, come nei dati demo di oggi.
