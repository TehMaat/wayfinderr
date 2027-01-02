# Guida all'uso

[English](../en/usage.md)

Cosa fa ogni pagina di Wayfinderr, e come si imposta ogni funzione. Per installarlo, prima vedi
[Installazione](installation.md); ogni impostazione è in [Configurazione](configuration.md).

> Gli screenshot mostrano dati inventati (film, server, torrent): li prende
> `scripts/screenshots/run.mjs` dall'app vera, e si rifanno ogni volta che cambia l'interfaccia.

- [Come funziona](#come-funziona)
- [Creare l'account](#creare-laccount)
- [Utenti](#utenti)
- [Dashboard](#dashboard)
- [Caricamenti](#caricamenti)
- [Server](#server)
- [Rip automatico](#rip-automatico)
- [Togliere il torrent d'origine](#togliere-il-torrent-dorigine)
- [File .torrent d'origine](#file-torrent-dorigine)
- [Pubblicazione sul tracker](#pubblicazione-sul-tracker)
- [Pubblicazione locale](#pubblicazione-locale)
- [Merge con Dyadrr](#merge-con-dyadrr)
- [Mancanti](#mancanti)
- [Piano](#piano)
- [Log](#log)
- [Aspetto](#aspetto)

## Come funziona

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/workflow.it-dark.svg">
  <img src="../img/diagrams/workflow.it-light.svg" alt="Come passa un film in Wayfinderr">
</picture>

1. **Rip** (facoltativo): un disco di un film (ISO, cartella Blu-ray o DVD, o un archivio RAR che ne contiene uno) che finisce di scaricare viene riconosciuto su TMDB e passato a MakeMKV, che lo scrive nella cartella osservata. Anche MakeMKV usato a mano salva lì.
2. **Controllo**: ogni `.mkv` nuovo nella cartella osservata viene letto con ffprobe. Con il merge acceso, un file senza audio italiano, o con un gemello dello stesso film in giro, viene tenuto finché non decidi.
3. **Caricamento**: lo prende via SFTP, con nuovi tentativi, il server con più spazio libero in cui il file ci sta. Poi il torrent d'origine si può togliere da qBittorrent e il file si può pubblicare sul tracker.

La barra laterale segue lo stesso percorso, in tre gruppi dopo la **Dashboard**:

| Gruppo | Pagine | A cosa serve |
|---|---|---|
| **Progettazione** | Mancanti, Piano | Cosa manca, cosa stai facendo, cosa è arrivato. Solo con il modulo di pubblicazione acceso. |
| **Lavorazione** | Rip, Merge, Caricamenti | I file, nell'ordine in cui passano. |
| **Sistema** | Server, Client, Log, Impostazioni, Utenti e Accesso (amministratori) | Dove Wayfinderr manda i file, e come è impostato. |

Il piano agisce finché il file non esiste (sorgenti, .torrent, invio a un client); da lì in poi si lavora in Rip, Merge e Caricamenti. L'elenco dei server resta in fondo.

## Creare l'account

Wayfinderr resta chiuso finché non esiste il suo primo utente, l'amministratore.

1. Apri http://localhost:3000: alla prima visita compare la schermata di configurazione.
2. Copia il **codice di configurazione** (valido una volta) dal log del backend: `docker compose logs wayfinderr-backend | grep "setup code"` (`docker logs wayfinderr-backend` se il container ha quel nome; in locale, il terminale del backend). Per scegliere tu il codice, imposta `WAYFINDERR_SETUP_CODE` nel backend.
3. Scegli un nome utente e una password (almeno 8 caratteri).

Chiunque abbia il codice può creare l'amministratore: tratta quella riga del log come un segreto, e crealo prima di rendere l'app raggiungibile da fuori della LAN. Poi aggiungi gli altri utenti nella pagina **Utenti** ([Utenti](#utenti)).

Un accesso dura 7 giorni, rinnovati mentre usi Wayfinderr (cookie HttpOnly; la pagina **Accesso** cambia l'uno e l'altro). Il menu dell'account in fondo alla barra laterale (il tuo nome utente) ha **Cambia password** (esce dai tuoi altri dispositivi), **Chiave API** (la tua, per gli script e gli altri servizi, mandata come `X-Api-Key`), **ListO** (la tua lista lì, quando un amministratore ne ha impostato l'indirizzo: [ListO](#listo)), **Collega a …** il tuo account OIDC quando un amministratore l'ha configurato ([Accesso con OIDC](#accesso-con-oidc)), **Esci** e **Esci da tutti i dispositivi** (solo i tuoi). Dopo 5 tentativi falliti in 15 minuti, un client deve aspettare prima di riprovare.

![Schermata di accesso](../img/screenshot/it/login-dark.png)

## Utenti

Ogni persona ha un suo utente, creato da un amministratore. Tutti vedono e fanno tutto (caricamenti, rip, merge, server, client); un **amministratore** ha in più le pagine **Utenti** e **Accesso** nella barra laterale. Ogni utente ha la sua password, le sue sessioni e la sua chiave API, e il log dice chi ha fatto cosa (campo `user` nella pagina **Log**).

![Utenti](../img/screenshot/it/users-dark.png)

**Aggiungere un utente**: **Utenti** → **Aggiungi utente**, con un nome utente, una password iniziale e, se deve gestire anche gli utenti, **Amministratore**. Dagli la password: al primo accesso ne sceglie una sua prima di tutto il resto.

![Aggiungi utente](../img/screenshot/it/user-add-dark.png)

![Primo accesso: una password sua](../img/screenshot/it/new-password-dark.png)

Il menu **⋯** di un utente ha **Nuova password…** (per una dimenticata: le sue sessioni finiscono, al prossimo accesso ne sceglie una nuova), **Esci da tutti i dispositivi…**, **Nuova chiave API…** (la vecchia smette; la nuova la vede nel suo menu dell'account), **Scollega da …** (il suo account OIDC, vedi sotto), **Rendi amministratore** / **Togli amministratore**, **Disattiva…** (esce subito, niente accesso né chiave API finché non viene riattivato) ed **Elimina…**. Resta sempre almeno un amministratore attivo, e nessuno può disattivare o eliminare se stesso.

### Accesso

La pagina **Accesso** (amministratori) decide quanto dura un accesso (**Durata della sessione**: `30m`, `12h`, `7d`…, 7 giorni se non cambiata) e se si rinnova durante l'uso (**Rinnova durante l'uso**, acceso se non cambiato: un dispositivo in uso resta collegato; spento, conta dall'accesso). Una durata più breve chiude anche le sessioni già aperte da più tempo. Si possono dare invece nel compose (`SESSION_TTL`, `SESSION_SLIDING`, vedi [Configurazione](configuration.md#accesso)): il compose vince sempre, e la pagina mostra il campo come *Impostato nel compose*, in sola lettura.

![Accesso](../img/screenshot/it/access-dark.png)

### Accesso con OIDC

Gli utenti possono accedere anche con un provider OIDC (Authentik, Authelia, Keycloak, Pocket ID…), dopo aver collegato il loro account. Ogni utente lo crea comunque qui un amministratore e tiene la sua password: il provider non crea mai utenti, e un account non collegato a nessun utente non entra mai.

**Configurare il provider** (un amministratore):

1. Nel provider, aggiungi un'applicazione OIDC per Wayfinderr (*confidential* con un client secret, o *public* senza), con il **Redirect URI** mostrato nella pagina **Accesso**: l'indirizzo pubblico seguito da `/api/auth/oidc/callback`, per esempio `https://wayfinderr.example.org/api/auth/oidc/callback`.
2. Nella pagina **Accesso**, in **Accesso con OIDC**: **Nome del provider** (compare sui pulsanti), **Issuer**, **Client ID**, **Client secret**, **Scope** (basta `openid profile`) e **Indirizzo pubblico** (l'indirizzo a cui apri Wayfinderr). **Salva**, poi **Prova**: legge il documento di discovery del provider con le impostazioni salvate.
![Accesso con OIDC nella pagina Accesso](../img/screenshot/it/access-oidc-dark.png)

3. Accendi **Attivo** e salva. Tutto questo si può dare invece nel compose (`OIDC_ENABLED`, `OIDC_PROVIDER_NAME`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `PUBLIC_URL`, vedi [Configurazione](configuration.md#accesso)); vince il compose. Il client secret, una volta salvato, non si vede più.

**Collegare il tuo account** (ogni utente, anche gli amministratori): accedi con la password, apri il menu dell'account (il tuo nome utente in fondo alla barra laterale) → **Collega a …**. Wayfinderr ti manda al provider; accedi lì e torni, collegato. Da quel momento il pulsante **Accedi con …** della schermata di accesso funziona per te, e la password pure. **Scollega da …** nello stesso menu lo annulla; un amministratore può scollegare chiunque dal menu **⋯** della pagina **Utenti**, dove la colonna **Account collegato** mostra il nome con cui è collegato ogni utente.

![Collega al provider](../img/screenshot/it/account-oidc-dark.png)

Una sessione aperta con il provider dura come una aperta con la password (la **Durata della sessione** qui sopra). **Esci** chiude solo la sessione di Wayfinderr: resti collegato al provider, quindi il prossimo **Accedi con …** potrebbe non chiedere neanche la password.

### Nessuno riesce a entrare

Dalla riga di comando del backend (server e cronologia restano sempre):

```bash
docker compose exec wayfinderr-backend node dist/cli.js user-list                # gli utenti, il loro ruolo e stato
docker compose exec wayfinderr-backend node dist/cli.js user-password <username> # una password nuova a caso, da cambiare al prossimo accesso
docker compose exec wayfinderr-backend node dist/cli.js user-enable <username>   # riattiva un utente disattivato
docker compose exec wayfinderr-backend node dist/cli.js user-admin <username>    # lo rende amministratore (e lo riattiva)
docker compose exec wayfinderr-backend node dist/cli.js oidc-unlink <username> # scollega il suo account OIDC: solo password
docker compose exec wayfinderr-backend node dist/cli.js oidc-off                 # spegne l'accesso con OIDC (se impostato nella pagina Accesso)
docker compose exec wayfinderr-backend node dist/cli.js auth-status              # le impostazioni di accesso e da dove arriva ognuna
docker compose exec wayfinderr-backend node dist/cli.js reset-auth               # cancella tutti gli utenti e le impostazioni della pagina Accesso
# in locale: cd backend && npm run build && node dist/cli.js <comando>
```

Dopo `reset-auth` riapri la pagina e ricrea l'amministratore con il codice nuovo del log. Questi comandi non cambiano mai un'impostazione del compose: cambiala nel `.env`.

## Dashboard

![Dashboard](../img/screenshot/it/dashboard-dark.png)

La prima pagina: cosa si sta caricando adesso (avanzamento, velocità, tempo mancante), i contatori (completati, in caricamento, in coda, falliti), lo spazio libero di ogni server e dei dischi di questa macchina (cartella osservata, download, database; una barra per disco). Un avviso mostra i rip e i merge che aspettano una scelta. La barra in basso mostra la velocità totale, la coda, i server collegati e se gli aggiornamenti dal vivo sono attivi.

## Caricamenti

![Caricamenti](../img/screenshot/it/uploads-dark.png)

Ogni file che Wayfinderr ha visto, dal più recente: stato, dimensione, server, tracce italiane, torrent d'origine e pubblicazione. Cerca per nome del file, della pubblicazione o del torrent, o per hash; filtra per stato; scegli le colonne da mostrare. Seleziona più caricamenti per riprovarli, fermarli o cancellarli insieme.

Un file viene preso quando la sua dimensione è ferma da 30 secondi. La cartella osservata, sottocartelle comprese, viene anche riletta ogni 30 secondi, così i file che l'osservatore perde (Docker Desktop, condivisioni di rete) vengono presi comunque entro un minuto o due. Vanno insieme fino a `MAX_CONCURRENT_UPLOADS` caricamenti, uno per server. Un caricamento si scrive in un file temporaneo `.part`, se ne controlla la dimensione, poi si rinomina; uno fallito si riprova con attese crescenti, e i caricamenti non finiti quando Wayfinderr si ferma ripartono all'avvio successivo. Con `DELETE_AFTER_UPLOAD=true` il file locale si cancella quando è arrivato sul server.

Apri un caricamento per i dettagli: il trasferimento, il file e le sue tracce (video, ogni traccia audio e di sottotitoli), il torrent d'origine e la pubblicazione sul tracker.

![Dettagli del caricamento](../img/screenshot/it/upload-details-dark.png)

### Scaricare un file o un estratto

Finché il file di un caricamento è ancora su questa macchina (nella cartella dove è arrivato, o estratto accanto ai download), si può scaricare dal browser: comodo quando Wayfinderr gira su un server in cloud e vuoi guardare un rip, o i due file di una coppia prima di unirli. **Scarica** nella pagina del caricamento e su ogni file tenuto in **Merge**, e **Scarica il file** / **Scarica un estratto…** nel menu di un caricamento:

- **File intero**: l'MKV così com'è. Un download interrotto riprende (il browser chiede la parte che manca); un download in pausa per più di 5 minuti viene chiuso dal proxy del frontend, e riprende allo stesso modo.
- **Un estratto…**: pochi minuti tagliati senza ricodificare, per controllare le tracce, la sincronia o come il film comincia e finisce senza scaricare decine di GB. I primi minuti, gli ultimi, o da un punto (`1:52:30`), 5 minuti di base (fino a 30); il dialogo mostra la parte del film e quanto pesa più o meno. I primi e gli ultimi minuti dei due file di una coppia mostrano dove cominciano o finiscono in modo diverso (l'*edge mismatch* che segnala Dyadrr). L'estratto costa pochi secondi di una CPU (niente decodifica, niente GPU), legge solo la sua parte del file, e va dritto al browser senza file temporanei. Tiene tutte le tracce; copiato così com'è, il video parte dal fotogramma chiave prima dell'inizio, qualche secondo prima, e il tempo dell'estratto parte da 0: il suo nome dice da dove viene (`Film (2001) 2160p - 01.52.30-01.57.30.mkv`).

Un film pubblicato in locale, letto dove è in seeding, non si scarica da qui: ha il suo .torrent. Scaricare non cambia niente: un file tenuto resta tenuto, e un caricamento o un merge non lo aspettano.

![Scaricare un estratto](../img/screenshot/it/download-clip-dark.png)

#### Estratti nei punti di un report

Gli avvisi e i rifiuti di Dyadrr dicono quanti punti del film non tornano (`16 measure(s) match within a frame…`, `4 of 30 checkpoints are inconclusive`), non dove. Nel report di una coppia, sotto ognuno di quelli che riguardano punti del film, **Estratti a** elenca quei punti con il loro orario sul video migliore e, quando hanno trovato corrispondenza, quanto sono lontani dallo spostamento S (`45:12 +26.9 ms`):

| Codice | Punti |
|---|---|
| `SUBFRAME_JUMPS` | ancore, punti di conferma e ricerche oltre i confini a meno di un fotogramma da S, oltre la tolleranza |
| `MANY_INCONCLUSIVE` | i punti di conferma non conclusivi (silenzio, o un picco a S non unico) |
| `CHECKPOINT_CONTRADICTION` | le ancore e i punti di conferma a un altro spostamento; se non ce ne sono, le ricerche oltre i confini dove il film continua a un altro spostamento |
| `CHECKPOINT_UNMATCHED` | i punti di conferma senza corrispondenza |
| `VIDEO_OFFSET` | i punti di conferma contraddittori o senza corrispondenza, quando lo spostamento viene dal video |
| `EDGE_CONTINUES_ELSEWHERE` | le ricerche oltre i confini a un altro spostamento |

Un clic su un orario apre il punto nei **due file** affiancati: il fotogramma del video migliore al centro del tratto misurato da Dyadrr e quello del file italiano allo stesso momento del film secondo lo spostamento S, con i fotogrammi due secondi prima e dopo (per le scene quasi ferme). Quando il punto ha trovato corrispondenza a più di mezzo fotogramma da S, una terza colonna mostra il file italiano dove l'ha trovata. La stessa immagine vuol dire che lì il video è allineato a S (o allo spostamento di quel punto); un'altra inquadratura vuol dire che lì c'è un taglio o una scena diversa. Un fotogramma è un istante: mostra il video allineato entro qualche fotogramma, non l'audio in sincrono. I fotogrammi si leggono dai file con ffmpeg, senza cambiarli (vedi `GET /api/uploads/:id/frame` nelle [API](api.md)); quando il file italiano è stato cancellato si vede solo il video migliore (o il file unito).

Lo stesso dialogo scarica quel tratto da **tutti e due i file** della coppia, tagliato come sopra: nel video migliore intorno al punto, nel file italiano allo stesso momento del film, spostato di quanto ha trovato quel punto (di S se non ha trovato corrispondenza), così i due estratti mostrano la stessa scena. 1 minuto di base, fino a 30, centrato sul tratto misurato da Dyadrr; il dialogo mostra dove comincia ogni estratto e quanto pesa più o meno. Il browser può chiedere una volta il permesso di scaricare più file. Un file che non è più su questa macchina non si può tagliare: il dialogo dice quale.

Nel report di una coppia **già unita** il dialogo offre anche **Scarica il file unito**: lo stesso tratto del file unito, allo stesso orario del video migliore (il file unito ha la sua linea del tempo), per sentire l'audio italiano sopra il video migliore, dove un avviso come `SUBFRAME_JUMPS` dice che è fuori di qualche ms. Il pulsante c'è finché il file unito è su questa macchina (nella cartella osservata, preso come caricamento), anche quando i due file della coppia sono stati cancellati dopo il merge. In un punto prima dell'inizio dell'italiano, o dopo la sua fine, il dialogo dice che lì il file unito non ha l'audio italiano.

![I punti dietro gli avvisi di un report](../img/screenshot/it/report-spots-dark.png)

![Un punto visto nei due file e scaricato da tutti e due](../img/screenshot/it/report-clips-dark.png)

![Un punto di una coppia unita: i fotogrammi del file unito e il suo estratto](../img/screenshot/it/report-merged-clips-dark.png)

### Il finale del film

Con Dyadrr 0.33.0 o successivo il report di una coppia ha una sezione **Finale del film**: Dyadrr riconosce dove cominciano i titoli di coda del video migliore (dalla fine dei sottotitoli, dall'ultimo capitolo, dal canale centrale che tace e dai fotogrammi scuri con pochi tagli) e controlla che l'italiano non si fermi prima (`ENDING_WITHOUT_ITALIAN`). La sezione mostra:

- una barra degli ultimi minuti del film, con dove si ferma l'italiano e dove cominciano i titoli, e l'istante di ognuno dei quattro segnali (quelli che concordano evidenziati). Se l'italiano si ferma prima dei titoli, il tratto in mezzo è rosso, con i minuti di film senza italiano; quando i titoli non sono riconosciuti dice perché;
- **fotogrammi intorno all'inizio dei titoli**, dal video migliore: 1 minuto e 20 s prima, all'inizio, 20 s e 1 minuto dopo. Prima si deve vedere il film, dopo il testo su nero;
- quando i titoli non sono riconosciuti, al loro posto i **fotogrammi nei segnali trovati da Dyadrr** e dove ha cominciato a leggere il video (per esempio su un rip di MakeMKV, il cui indice ha solo il video): guardandoli si vede dove cominciano i titoli;
- **fotogrammi dove si ferma l'italiano**, affiancati: il video migliore, che continua senza italiano, e il file italiano nello stesso punto del film. Se il file italiano mostra un'altra scena (o i suoi titoli), il suo finale è diverso;
- **estratti** dei due file nei due punti, pronti da scaricare come sopra (e del file unito, per una coppia unita).

I fotogrammi li legge Wayfinderr quando la sezione si vede, dai file ancora su questa macchina (il video migliore, o il file unito quando i due file sono stati cancellati), e li tiene in una cache. Un fotogramma di un film 4K richiede qualche secondo.

![Il finale del film nel report di una coppia](../img/screenshot/it/report-ending-dark.png)

![Il finale del film con i titoli non riconosciuti: i fotogrammi nei segnali di Dyadrr](../img/screenshot/it/report-ending-unrecognized-dark.png)

### La timeline

Il report di una coppia ha una sezione **Timeline**: **Mostra la timeline** mostra il video migliore dall'inizio alla fine del film, un fotogramma al minuto (o ogni 30 s o 5 minuti), per vedere dove cominciano davvero i titoli di coda, o dove qualcosa cambia, senza aprire il file. Sotto i fotogrammi ci sono i punti del report: dove cominciano e finiscono il film in comune e l'italiano, e dove cominciano i titoli di coda. Un clic su un fotogramma mostra lo stesso punto nei due file, con gli estratti da scaricare, come per i punti di un avviso.

Niente si legge finché la timeline non si apre; poi i fotogrammi si leggono pochi alla volta, man mano che si vedono, così un film di due ore (circa 120 fotogrammi) si riempie mentre scorri. Per fare in fretta, ogni fotogramma della timeline è il fotogramma chiave più vicino prima del suo istante (su un Blu-ray, di solito meno di un secondo prima); il clic e la scelta di un punto mostrano invece il fotogramma esatto. Serve il video migliore (o il file unito) ancora su questa macchina, come per gli altri fotogrammi.

![La timeline del report di una coppia, un fotogramma ogni 5 minuti](../img/screenshot/it/report-timeline-dark.png)

### Segnare l'inizio dei titoli di coda

Quando Dyadrr non riconosce i titoli di coda, o li riconosce nel punto sbagliato, puoi segnare tu dove cominciano (con Dyadrr 0.35.0 o successivo, su una coppia che non si sta analizzando o unendo). La bandierina sotto un fotogramma, in **Finale del film** o nella timeline, apre i fotogrammi ogni 5 s da mezzo minuto prima a mezzo minuto dopo: scegli il primo fotogramma dei titoli e conferma. L'inizio si salva sulla coppia ([vedi sotto](#punti-segnati-a-mano-salvati-poi-uniti)) e Dyadrr lo riceve come `--credits-start`: il controllo del finale (l'italiano non deve fermarsi prima dei titoli) e la copertura lo usano al posto dell'inizio misurato da Dyadrr, e lo usa anche il merge.

**Finale del film** dice allora che l'inizio è segnato a mano, e dove lo mettono i segnali (se riconoscono i titoli); **Usa l'inizio misurato da Dyadrr** lo toglie.

![La scelta del primo fotogramma dei titoli di coda, ogni 5 s](../img/screenshot/it/report-credits-start-dark.png)

![Il finale del film controllato dall'inizio segnato a mano](../img/screenshot/it/report-ending-by-hand-dark.png)

### Segnare dove comincia e dove finisce il film in comune

Quando i due file sono lo stesso film solo fino a un certo punto (un altro finale, una scena in più, un'introduzione diversa) e Dyadrr non lo trova da solo, puoi dirgli tu dove comincia o dove finisce il film in comune (con Dyadrr 0.36.0 o successivo, su una coppia che non si sta analizzando o unendo). La bandierina sotto un fotogramma della timeline apre i fotogrammi ogni 5 s lì intorno: scegli **Comincia il film in comune** o **Finisce il film in comune**, poi il fotogramma, e conferma. Il confine si salva sulla coppia ([vedi sotto](#punti-segnati-a-mano-salvati-poi-uniti)) e Dyadrr lo riceve come `--common-start` o `--common-end`: Dyadrr cerca il film in comune solo fra i confini, non legge oltre e lì taglia l'italiano senza chiedere; li usa anche il merge. La copertura e il controllo del finale restano: una fine segnata molto prima della fine del film, o prima dei titoli di coda, può far rifiutare la coppia.

Un confine oltre quello misurato da Dyadrr allarga fino a lì il film in comune, da Dyadrr 0.37.0 (`COMMON_BOUNDARY_EXTENDED`), salvo che Dyadrr trovi in mezzo il film a un altro spostamento (`COMMON_BOUNDARY_IGNORED`); prima della 0.37.0 non si usava mai. Sopra la timeline il report dice quali confini sono segnati a mano, se Dyadrr li ha usati e cosa aveva misurato; i confini usati stanno nella timeline come *(segnato a mano)*. **Usa i confini misurati da Dyadrr** li toglie tutti e due.

### Punti segnati a mano: salvati, poi uniti

I punti segnati a mano (l'inizio dei titoli di coda, dove comincia e dove finisce il film in comune) si salvano sulla coppia, senza un'analisi ogni volta (#175): segna tutti quelli che servono, cambiali o toglili, poi unisci.

- Su una coppia **pronta** ogni punto si salva soltanto. Sopra il report un riquadro elenca i punti *non ancora analizzati*, con quello che usava l'ultima analisi; nella timeline sono segnati *(salvato, non analizzato)*. **Unisci…** li usa: `dyadrr merge` analizza comunque di nuovo la coppia prima di costruire il file, quindi li verifica lì, una volta, e si ferma con il motivo se con loro la coppia non si può più unire (o serve una scelta nuova: allora analizza di nuovo). **Analizza con questi punti** mostra prima il report con loro, se lo vuoi vedere; **Toglili** torna ai punti dell'ultima analisi.
- Ogni punto salvato è sulla timeline. Uno non ancora analizzato è segnato *(salvato, non analizzato)*; uno che l'ultima analisi ha ricevuto ma non ha usato è segnato *(segnato a mano, non usato dall'ultima analisi)*: Dyadrr si è fermato prima (su una coppia rifiutata prima dei titoli di coda, che allora non misura) o l'ha lasciato fuori, come un confine fuori dal film in comune che ha misurato (#201). Al salvataggio di un punto compare *Salvato sulla coppia*, con se c'è qualcosa di nuovo da analizzare; l'esito della coppia (*Coppia rifiutata da Dyadrr*, *La coppia si può unire*) compare solo quando finisce un'analisi o un'unione (#200).
- Su una coppia **unita** con i file tenuti, il primo punto la riapre (come *Analizza e unisci di nuovo*, senza l'analisi): di nuovo pronta, i suoi file tenuti, poi come sopra.
- Anche su una coppia **rifiutata**, fallita o fermata ogni punto si salva soltanto (#194): un'analisi parte da sola solo quando si crea la coppia, poi solo quando la chiedi. Lo stesso riquadro elenca i punti non ancora analizzati; **Analizza con questi punti** (o **Analizza di nuovo**) li prova, perché si unisce solo una coppia pronta e i punti possono essere proprio quello che la rende pronta.

Con punti non analizzati i segni e il piano non sono più quelli confermati, quindi Dyadrr controlla solo che i due file siano ancora quelli analizzati (`--expect` con `--expect-scope inputs`, Dyadrr 0.38.0 o successivo): se non lo sono, il merge si ferma con `INPUT_CHANGED` e la coppia è da analizzare di nuovo. Con un Dyadrr più vecchio il merge parte senza `--expect`, e Wayfinderr controlla prima i file da sé (la stessa impronta che calcola Dyadrr: dimensione, data, il primo e l'ultimo MiB), altrimenti **Unisci…** dice di analizzare di nuovo.

![Punti segnati a mano, salvati e non ancora analizzati, sopra il report](../img/screenshot/it/report-saved-marks-dark.png)

![L'inizio dei titoli di coda salvato su una coppia rifiutata, da analizzare di nuovo a mano](../img/screenshot/it/report-saved-marks-refused-dark.png)

![Una coppia rifiutata: l'inizio dei titoli di coda dato all'analisi e non usato, la fine del film in comune salvata dopo](../img/screenshot/it/report-timeline-saved-marks-dark.png)

![La scelta di dove finisce il film in comune, ogni 5 s](../img/screenshot/it/report-common-bounds-dark.png)

## Server

![Server](../img/screenshot/it/servers-dark.png)

1. **Server** → **Aggiungi server**
2. Scegli il **tipo di server**:
   - **Ultra.cc**: lo spazio libero arriva dall'Ultra-API (via SSH quando l'API non risponde)
   - **Altra seedbox** (Whatbox, Feral…) o **Server semplice** (VPS, NAS, una macchina della LAN): niente API, lo spazio libero si legge via SSH (la quota dell'account, altrimenti il disco della cartella remota)
3. Compila:
   - **Solo Ultra.cc: Username e Host** (`demo` e `alpha` per `alpha.usbx.me`): riempiono l'accesso SSH e l'**endpoint Ultra-API**, `https://user.host.usbx.me/ultra-api/get_diskquota`; aggiungi il **token Ultra-API** dallo [script Storage/Traffic API](https://docs.ultra.cc/unofficial-ssh-utilities/storagetraffic-api-endpoint) di Ultra.cc
   - **SSH Host / Port / Username / Password**: l'accesso SSH (lascia vuota la password per usare la chiave in `SSH_PRIVATE_KEY_PATH`)
   - **Remote Folder**: dove vanno i file, per esempio `/home/<utente>/media/movies` (creata se manca)
   - **Media Policy**: salta i file senza audio/sottotitoli italiani, o carica sempre
4. Premi **Test**: legge lo spazio libero (l'API, o via SSH) e prova l'accesso SSH/SFTP
5. Ripeti per ogni server

Da qui in poi ogni `.mkv` nuovo nella cartella osservata, sottocartelle comprese, si carica da solo. Un file viene preso quando la sua dimensione è ferma da 30 secondi. La cartella viene anche riletta ogni 30 secondi, così i file che l'osservatore perde (può succedere su Docker Desktop e sulle condivisioni di rete) vengono presi comunque, entro un minuto o due. Con `DELETE_AFTER_UPLOAD=true` il file locale si cancella quando è arrivato sul server.

![Dialogo per aggiungere un server](../img/screenshot/it/server-dialog-dark.png)

**Chiave dell'host SSH:** alla prima connessione Wayfinderr tiene la chiave dell'host del server (la sua impronta `SHA256:…`, mostrata sotto l'accesso SSH quando modifichi il server) e la controlla a ogni connessione successiva: un server che risponde con un'altra chiave non riceve né la password né alcun file, e il caricamento, il test o la pubblicazione falliscono con `SSH host key of … changed`. Se il server è stato reinstallato, lì premi **Dimentica** sulla chiave: la connessione successiva tiene quella nuova. Anche cambiare host o porta la dimentica. Lo stesso vale per la macchina della pubblicazione locale di un client (**Client** → modifica il client).

Ogni scheda di server mostra lo spazio libero e dove è stato letto (l'API, o via SSH: la quota dell'account o il disco) e, per uno slot Ultra.cc, la voce **Restart Ultra-API** (può anche riavviarsi da sola quando l'API smette di rispondere).

## Rip automatico

Per i film scaricati come dischi: ogni `.iso`, cartella Blu-ray (`BDMV`) o cartella DVD (`VIDEO_TS`) che finisce di scaricare diventa un MKV e viene caricata.

1. In `.env`: `RIP_ENABLED=true`, `TMDB_API_KEY` (chiave API o token di accesso in lettura di [themoviedb.org](https://www.themoviedb.org/settings/api)) e `MAKEMKV_KEY` (la tua chiave di registrazione, o `BETA`).
2. Avvia anche il servizio MakeMKV: `docker compose --profile makemkv up -d`. La sua immagine, `wayfinderr-makemkv`, è [jlesage/makemkv](https://github.com/jlesage/docker-makemkv) (interfaccia web sulla porta 5800) più un runner che esegue i rip chiesti da Wayfinderr.

**Su Windows, con [l'installatore](installation.md#d-windows-con-linstallatore)**, non serve né `.env` né Docker: installa [MakeMKV](https://www.makemkv.com/download/) e scrivi le due chiavi in **Impostazioni** → *Rip*. La chiave gratuita della beta di MakeMKV cambia ogni mese o due: si aggiorna lì.

![Le chiavi dei rip, su Windows](../img/screenshot/it/settings-rips-dark.png)

Per ogni disco Wayfinderr:

1. aspetta che il download sia completo (niente file `.!qB`/`.part`, niente cambiato per `RIP_QUIET_MINUTES`);
2. legge i suoi titoli (`makemkvcon info`);
3. trova il film su TMDB dal nome del download (titolo e anno), o dall'etichetta del disco;
4. sceglie il titolo del film: l'unico lungo almeno `RIP_MIN_LENGTH` (45 minuti; gli extra più corti si ignorano);
5. ne fa il rip tenendo video, audio e sottotitoli in italiano e nella lingua originale del film (prima l'italiano); quando il disco non ha audio nella lingua originale ma ne ha in un'altra (un anime doppiato in inglese), chiede quale tenere al suo posto;
6. lo sposta nella cartella osservata come `Titolo (Anno).mkv`, con il titolo italiano di TMDB: segue il caricamento.

Con il merge acceso (`MERGE_ENABLED`, vedi *Merge con Dyadrr*), si fa il rip anche di un disco senza italiano, come video migliore di un merge: tiene la lingua originale e l'inglese (Dyadrr misura la sincronia su una lingua che hanno tutti e due i file), e il suo file viene tenuto per il merge.

Non tira mai a indovinare: quando un disco ha più di un titolo lungo (più film o versioni) e più di uno (o nessuno) ha l'audio italiano, molte playlist simili, nessuna traccia italiana (con il merge spento), nessun audio nella lingua originale (*Scegli…* → *Seconda lingua*), più dischi nello stesso download, un riconoscimento TMDB incerto, o non c'è abbastanza spazio, il rip si ferma in **Rip** → *Da guardare*: lì con *Scegli…* scegli il titolo e/o il film e va avanti. Un film che TMDB non conosce si può passare al rip lo stesso: tiene tutte le lingue e prende il nome del download. Quando parte il backend, i rip che aspettano ancora il loro film si cercano di nuovo su TMDB (e ancora 10 minuti dopo se TMDB non risponde), così un aggiornamento che riconosce più titoli vale anche per loro: quelli riconosciuti vanno avanti da soli, o aspettano solo la scelta del titolo. I download già nella cartella la prima volta compaiono come saltati (*Fai il rip comunque* dalla pagina, o `RIP_EXISTING=true`).

Il rip di un film già fatto si può rifare finché il suo disco è ancora nei download (dopo un cambio delle tracce da tenere, per esempio): il menu del rip → *Rifai il rip…* apre un dialogo come *Scegli…*, con il titolo, il film e la versione dell'ultimo rip già scelti: cambia quello che era sbagliato (il titolo, quando quello rippato era la versione sbagliata del film; il film su TMDB e la sua seconda lingua; la versione per il nome della release) e *Rifai il rip* lo rifà con le impostazioni di adesso. Il file precedente nella cartella osservata si cancella subito. Con lo stesso film il file nuovo prende lo stesso nome, e il suo caricamento sostituisce la copia sul server; con un altro film prende il suo nome, e la copia del film di prima resta sul server. *Leggi di nuovo il disco* rilegge il disco (titoli nuovi, un'altra lettura) e poi si ferma: il rip aspetta in **Rip** che tu scelga il titolo. Un film unito da più dischi si rifà da ogni disco e si riunisce, com'è, con una semplice conferma e senza scelta. Non mentre il suo caricamento è ancora in corso: il menu mostra *Rifai il rip…* in grigio, con il motivo.

![Rifai il rip: si possono cambiare il titolo, il film e la versione](../img/screenshot/it/rip-again-dark.png)

Si può rifare anche il rip di un film il cui file è **tenuto per un merge**, e resta tenuto. Il dialogo dice cosa succede: il file tenuto si cancella subito e resta in **Merge** senza file mentre il rip lavora (*Si rifà il rip*, con il punto in cui è il rip); le sue coppie si fermano (nella scheda **Rifiutata**) senza la loro analisi e i punti segnati a mano, e tengono la lingua originale. Il file nuovo prende il nome del file tenuto (anche quello avuto quando è stato messo in coppia) e torna a lui: sempre tenuto, con il suo motivo, senza una nuova ricerca del gemello, e le sue coppie si analizzano di nuovo da sole. Rifatto come **un altro film**, prende subito il suo nome e le sue coppie invece si tolgono (erano del film di prima): resta tenuto a mano, da mettere di nuovo in coppia. Non mentre una sua coppia è in analisi o in merge: fermala, o aspetta che finisca. Se il rip si ferma (fallito, da guardare, saltato), il file tenuto resta senza file e dice perché: *Riprova* il rip in **Rip** e il file torna; quando il suo disco non è più nei download lo dice, e **Cancella il file…** lo toglie con le sue coppie.

![Un file tenuto di cui si rifà il rip: la sua coppia ferma finché non arriva il file nuovo](../img/screenshot/it/merge-ripping-again-dark.png)

Se il client torrent tiene i download in corso in una cartella dentro i download (per esempio *Keep incomplete torrents in* `/downloads/torrents` di qBittorrent) e li sposta nella cartella dei download quando sono completi, scegli quella cartella in **Impostazioni** → *Rip* → *Cartelle ignorate*: non viene mai cercata, e i dischi elencati da lì escono dalla lista. Spunta anche *I download arrivano completi*: quello che compare nei download viene allora gestito entro un minuto o due invece di aspettare `RIP_QUIET_MINUTES` senza cambiamenti.

Per non fare il rip di alcuni dischi (serie TV, dischi di extra...), aggiungi regole in **Impostazioni** → *Rip*: un disco il cui percorso nei download contiene una di queste (`Serie TV/`, `S0*E`; `*` vale per qualsiasi testo, maiuscole e minuscole sono uguali) compare come saltato. Il dialogo mostra quali dischi prende ogni regola. Una regola nuova salta anche i dischi non ancora passati al rip; toglierla rimette in coda i dischi che aveva saltato.

I rip girano uno alla volta nel container di MakeMKV; Wayfinderr scambia con lui solo piccoli file di lavoro in `.wayfinderr`, nella cartella di `DATA_DIR`. Imposta `USER_ID`/`GROUP_ID` del container di MakeMKV sul proprietario di quella cartella.

### Archivi RAR

Gli archivi RAR nei download (`.rar`, `.part1.rar` + `.part2.rar`..., `.rar` + `.r00`...) si estraggono con `unrar` (incluso nell'immagine Docker; in locale installalo, o imposta `UNRAR_PATH`, per esempio `C:/Program Files/WinRAR/UnRAR.exe`). Quando il download è completo, Wayfinderr elenca il contenuto dell'archivio senza estrarlo:

- un film dentro, un disco (ISO, `BDMV`, `VIDEO_TS`) o un `.mkv` (campioni a parte): si estrae;
- nient'altro viene gestito: un archivio senza film (sottotitoli, extra), con più film, protetto da password o con dei collegamenti compare come saltato, con il motivo.

**Dove si estrae.** Wayfinderr controlla lo spazio libero del disco dei download e di quello della cartella osservata, ed estrae l'archivio su quello a cui resta più spazio dopo (2 GB restano sempre liberi). Un disco estratto accanto alla cartella osservata lì conta due volte, perché anche il suo rip va lì. Senza spazio su nessuno dei due dischi l'archivio si ferma in *Da guardare* con lo spazio libero di ciascuno: libera un po' di spazio, poi *Riprova*.

- Accanto ai download: `<download>/.wayfinderr/unpack/`. Con Docker i download sono in sola lettura per il backend tranne questa cartella, montata scrivibile da `docker-compose.yml`; senza quella riga gli archivi si estraggono solo accanto alla cartella osservata (la pagina Rips dice quali dischi si usano).
- Accanto alla cartella osservata: `<cartella osservata>/.wayfinderr/unpack/`.

**Poi:**

- di un disco si fa il rip come di ogni altro (MakeMKV lo legge dove è stato estratto); la copia estratta si cancella quando il rip è finito;
- un `.mkv` prende il nome `Titolo (Anno).mkv` come un rip (titolo TMDB, o il nome del download). Estratto accanto alla cartella osservata, viene spostato lì e caricato come ogni altro file. Estratto accanto ai download, si carica da lì (spostarlo vorrebbe dire copiarlo sull'altro disco) e si cancella quando è sul server, o quando lo salta la regola sulle tracce del server, o quando si cancella il suo caricamento; fino ad allora un caricamento fallito o fermato si può riprovare.

Gli archivi si estraggono uno alla volta, tra un rip e l'altro. *Salta* ferma un'estrazione e cancella quello che era stato estratto. Gli archivi già nei download quando è arrivata questa funzione compaiono come saltati (*Fai il rip comunque*, o `RIP_EXISTING=true`). Per non estrarli mai, aggiungi la regola di esclusione `.rar`.

### Rip senza MakeMKV

Quando MakeMKV non riesce a fare il rip di un disco (makemkvcon si blocca, la chiave `BETA` è scaduta, il runner non è collegato), **Rip** → il menu del rip → *Rip senza MakeMKV* lo fa invece con gli strumenti del backend, inclusi nell'immagine Docker:

| Disco | Strumento | Note |
|---|---|---|
| Cartella Blu-ray (`BDMV`) | `mkvmerge` sulla playlist del film (`.mpls`) | unisce le sue clip; lingue da `CLIPINF` (dalla playlist quando un `.clpi` manca o non si legge), capitoli dalla playlist |
| `.iso` Blu-ray | i file della playlist estratti con 7-Zip (`7zz`), poi `mkvmerge` | serve il doppio della dimensione del film libero sul disco della cartella osservata |
| DVD (`VIDEO_TS` o `.iso`) | `ffmpeg` (ingresso `dvdvideo`, ffmpeg 7+ compilato con libdvdnav) | lingue, sottotitoli (VobSub) e capitoli dai file IFO |

I titoli del disco si rileggono senza MakeMKV (un titolo Blu-ray è il numero della sua playlist, per esempio *Title 800* è `00800.mpls`; un titolo DVD è quello del DVD), poi il rip va avanti come sempre: il titolo del film si sceglie da solo o in *Scegli…* (un titolo Blu-ray già scelto sulla lettura di MakeMKV resta), le tracce tenute sono le stesse (prima l'italiano e predefinito, più la lingua originale) e il file si sposta nella cartella osservata come `Titolo (Anno).mkv`. *Riprova con MakeMKV* torna a MakeMKV.

Limiti: non si decifra niente, quindi funzionano solo i dischi non cifrati (come di solito sono i dischi scaricati); un Blu-ray con più angolazioni tiene la prima, il 3D tiene solo l'immagine 2D, e i sottotitoli forzati non si distinguono. Nessuno dei due strumenti segnala un download rovinato, quindi le clip della playlist devono esserci tutte e intere, e il file del rip deve essere lungo quanto il titolo: una clip mancante o tagliata fa fallire il rip con il motivo. Un pezzo rovinato dentro una clip passa inosservato (quella parte del film si salta). In locale (senza Docker), installa MKVToolNix, 7-Zip e ffmpeg 7+, o imposta `MKVMERGE_PATH`, `SEVENZIP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`; la pagina Rips mostra di quali dischi si può fare il rip senza MakeMKV.

![Rip](../img/screenshot/it/rips-dark.png)

![Scelta di cosa passare al rip](../img/screenshot/it/rip-choose-dark.png)

## Togliere il torrent d'origine

Se i film arrivano da qBittorrent, Wayfinderr può togliere ogni torrent quando il suo MKV è caricato.

1. In qBittorrent accendi la WebUI (Strumenti → Opzioni → WebUI). Facoltativo: metti i torrent dei dischi in una categoria come `rip`
2. Apri **Client** → **Aggiungi client**: URL (`http://localhost:8080`; da Docker `http://host.docker.internal:8080`), utente/password (o una chiave API con qBittorrent 5.2+, o vuoti se la WebUI non chiede l'accesso per questo host), categoria, e se tenere o cancellare i file scaricati
3. Premi **Prova il collegamento**
4. Per gli MKV di cui non ha fatto il rip Wayfinderr, imposta `TMDB_API_KEY` (la chiave del rip, vedi sopra) perché `LA_CITTA_SOMMERSA_t00.mkv` corrisponda a `The.Sunken.City.2019.1080p.BluRay`

Come si riconosce e si toglie un torrent:

- **Il suo .torrent mandato prima** (dal [Piano](#piano), da uno script, o aggiunto in **Client** → *File .torrent d'origine*): copiato nel caricamento appena finisce il rip del suo download, il torrent è quello con proprio quell'info hash, in qualsiasi client sia. Vedi sotto
- **Rip fatto da Wayfinderr** (rip automatico, sopra): il torrent è quello la cui cartella o il cui file è il download del rip, una corrispondenza esatta qualunque siano i nomi. Con più dischi in un download, aspetta tutti
- **Ogni altro MKV**: il nome dell'MKV e le sue cartelle dentro la cartella osservata (`_t00`, `DISC_1`, i tag delle release e l'articolo iniziale si ignorano) si confrontano con il nome, la cartella dei contenuti e i titoli TMDB di ogni torrent finito. I nomi generici come `title_t00.mkv` non corrispondono mai: rinomina il file o fai il rip in una cartella con il nome del film
- **Automatico** solo quando è al 100% quel torrent: il download del rip, o per una corrispondenza di nome proprio lo stesso titolo (punteggio 100) con un anno sia nel nome dell'MKV (file o cartella, per esempio `La città sommersa (2019)`) sia nel torrent (il suo nome, o il suo film TMDB) che coincide, e nessun altro torrent che corrisponda in qualche modo. Tutto il resto (`Sunken City` contro `Sunken City 2`, `LA_CITTA_SOMMERSA_t00.mkv` senza anno, il titolo scritto diversamente, due torrent dello stesso film) mostra solo un suggerimento e un pulsante **Togli il torrent adesso** nella pagina del caricamento
- La rimozione aspetta 5 minuti, poi finché non c'è più nessun altro rip o caricamento dello stesso download in corso (per un MKV riconosciuto dal nome: nessun altro MKV dello stesso film in coda o in caricamento, e nessun MKV nella cartella osservata scritto negli ultimi 2 minuti, perché MakeMKV potrebbe ancora fare il rip degli altri titoli di quella ISO)
- Si considerano solo i torrent finiti. Ricorda che togliere un torrent ferma il seeding: sui tracker privati controlla le regole sul rapporto, o lascia **Quando corrisponde** su "Only suggest"

## File .torrent d'origine

Il caricamento di un film tiene il .torrent della sua sorgente (per scaricarlo di nuovo) senza aggiungerlo a mano. Arriva dal [Piano](#piano), che tiene i .torrent di ogni film e li manda al client; oppure da uno script, con `POST /api/source-torrents` e la tua chiave API (menu dell'account, il tuo nome utente in fondo alla barra laterale → **Chiave API**); oppure a mano.

Wayfinderr lo tiene e lo copia nel caricamento appena finisce il rip di quel download (il download del rip ha il nome del torrent), o quando un file nella cartella osservata sta sotto quel nome. **Client** → *File .torrent d'origine* li elenca (con quelli che aspettano ancora il loro rip), li scarica e li cancella, e prende anche file .torrent a mano. Si tengono per sempre. Con un merge, ognuno dei due file ha il suo; la pagina del file unito li mostra tutti e due. La versione del film (*Extended*, *Director's Cut*…) scelta nel Piano arriva con lui e precompila la rinomina (vedi [La versione](#la-versione-extended-directors-cut)).

La chiave API vale per tutte le API: tienila segreta, e rigenerala dallo stesso dialogo se finisce in giro.

## Pubblicazione sul tracker

Un caricamento completato si può pubblicare su un tracker dal server dove si trova: la scheda **Tracker** del caricamento propone un nome di pubblicazione dalle sue tracce (`NOME.ANNO.RISOLUZIONE.AUDIO.SOTTOTITOLI-TAG`, modificabile), rinomina il file sul server in `<cartella di pubblicazione>/<nome>/<nome>.mkv`, poi lancia lì via SSH il **comando del tracker** del server dentro `tmux`, così sopravvive a una connessione caduta o a un riavvio di Wayfinderr. La scheda segue la sua uscita dal vivo e risponde alle sue domande (l'id TMDB, un doppione, un trailer); quando ha finito tiene il `.torrent` restituito dal tracker.

Quando il tracker la accetta (su un server o in locale, la prima volta o rifatta), Wayfinderr controlla dove si trova ora il file, dalla sua dimensione esatta: dove è stato pubblicato, altrimenti nelle cartelle di pubblicazione e di caricamento (come fa **Link**). Se il comando del tracker l'ha spostato, il **Percorso remoto** lo segue e il log dice `Release moved by the tracker command: <old> → <new>`; se non è da nessuna parte, il percorso resta e il file risulta mancante. Un errore SSH non cambia niente. Oltre alla rinomina e a **Link**, che impostano il percorso dove hanno appena spostato o trovato il file, è l'unico momento in cui si controlla: mai all'avvio, mai a intervalli.

Si imposta per server in **Server** → modifica: la cartella di pubblicazione, il tag della release (`-TAG` in fondo al nome) e il comando del tracker (per esempio `uploader -u {path}`; `{path}`, `{folder}` e `{name}` si sostituiscono). Con **Dopo ogni caricamento** → *Chiedi subito il nome della pubblicazione*, la scheda lo chiede subito dopo ogni caricamento. Il server deve avere `tmux` e `bash`. Vedi la [Release API](api.md#release-api) per ogni dettaglio.

### La versione: Extended, Director's Cut…

Il nome della pubblicazione ha la versione del film dopo l'anno (`NOME.ANNO.EXTENDED…`). Si può scegliere nel dialogo di rinomina, oppure **prima**, così il dialogo si apre già con lei:

- sul rip: **Versione…** nel suo menu, o *Versione* nel suo dialogo *Scegli…* (comodo quando il disco ha più versioni della stessa durata), in qualsiasi momento, anche dopo che è finito; compare come etichetta accanto al disco;
- sul file: **Versione…** nel menu del caricamento, o *Cambia…* nella sua scheda **Tracker**;
- dal [Piano](#piano): la versione scelta sul film arriva con il .torrent d'origine e con il piano di merge.

Ogni scelta (menu del rip e dialogo *Scegli…*, il caricamento, il dialogo di rinomina) propone le versioni solite, *Nessuna (versione standard)* e *Altra…* per un testo qualsiasi fino a 60 caratteri: `US Version` dà `….1997.US.VERSION.…`. L'elenco dei caricamenti mostra come etichetta la versione che verrà usata, con da dove arriva nel suo suggerimento.

Quando questi posti non sono d'accordo (il rip dice *Extended*, il Piano dice *Theatrical*), nessuno vince: il caricamento mostra **Versione da scegliere**, e il dialogo di rinomina si apre senza versione scelta, dice cosa dice ciascuno, e non rinomina finché non ne scegli una. Quella scelta resta sul file. Se più tardi cambia la versione di un rip, o quella del film nel Piano, il suo file la segue (a meno che il file non sia già rinominato: la versione nuova vale per la rinomina successiva).

Quello che dice il nome del file (`…Extended.Cut…`, `…Directors.Cut…`) viene solo proposto: *The file name says Extended: use it* sotto la versione, mai scelto da solo.

**Theatrical** è la versione standard, e alcune release la scrivono mentre altre lasciano il nome senza versione: quando la versione è *Theatrical*, il dialogo chiede ogni volta se scrivere `THEATRICAL` nel nome, e rinomina solo dopo la risposta.

![Dialogo di rinomina con una versione da scegliere](../img/screenshot/it/release-version-dark.png)

## Pubblicazione locale

Con spazio su questa macchina, un film si può pubblicare dal qBittorrent di qui invece di caricarlo su un server: prende il suo nome di release, va nella cartella del seeding, si carica sul tracker e resta in seeding qui. I modi sono due, e si scelgono nel client (**Client** → modifica il client → **Pubblicazione locale** → **Come**):

- **ITTUP nel suo container**: si imposta tutto in Wayfinderr, senza SSH e senza installare niente sulla macchina. Per un qBittorrent su questa stessa macchina.
- **Un comando via SSH**: come su un server, con un tuo uploader sulla macchina dove gira qBittorrent.

### Con ITTUP

[ITTUP](https://pypi.org/project/ittup/) è il programma che fa gli screenshot, crea il .torrent, lo carica sul tracker e lo aggiunge a qBittorrent. Wayfinderr usa quello pubblicato, senza modifiche, in un container suo.

1. Avvia il suo container: `docker compose --profile ittup up -d` ([Installazione](installation.md#pubblicazione-locale-con-ittup)). Serve la cartella unica, `DATA_DIR`
2. qBittorrent deve vedere quella cartella allo stesso percorso di Wayfinderr, `/data`: con qBittorrent in Docker, aggiungi `- /mnt/data:/data` ai suoi volumi (con la tua `DATA_DIR`)
3. **Impostazioni** → *Pubblicazione locale* (amministratori): la chiave API e il PID del tracker, le chiavi di TMDB e di TheTVDB (ITTUP ci entra a ogni caricamento, anche per i film) e la chiave di almeno un host delle immagini. Oppure **Importa ittup.json…**, se usi già ITTUP altrove (prende il posto di quello che è impostato qui)
4. **Client** → modifica il client → **Pubblicazione locale** acceso, **Come**: *ITTUP nel suo container*, e il tag della release. ITTUP entra in qBittorrent da solo, con l'indirizzo, il nome utente e la password del client: la chiave API non basta
5. **Prova il collegamento** controlla anche il container, le chiavi e che qBittorrent veda la cartella del seeding

![Le impostazioni della pubblicazione locale, con ITTUP in funzione](../img/screenshot/it/settings-release-dark.png)

Le chiavi stanno in un volume a parte, `ittup-config`, mai in `/data`, nel database o nei log; non si rivedono più. Un campo lasciato vuoto tiene la sua chiave.

**Dove vanno i film.** Nella stessa scheda, **Quando un film è pronto** dice dove va un film rippato o unito: sul server con più spazio libero (come prima), o pubblicato su questa macchina. In questo caso aspetta la conferma del nome della release (**Pubblica in locale…**), e **Caricalo su un server** lo manda dall'altra parte. I film WEB-DL e le serie hanno una scelta loro, nelle loro schede; quelli con il nome completo partono da soli.

ITTUP lavora su un file alla volta; gli altri aspettano in coda. La sua uscita, le sue domande (un doppione, un film che non riconosce) e il suo **Ferma** sono nella scheda **Tracker**, come su un server.

**È in seeding?** Dopo il caricamento Wayfinderr cerca il torrent in qBittorrent. Se non c'è, è fermo o non trova il suo file, il caricamento dice *Non in seeding* e cosa fare; **Controlla di nuovo** guarda un'altra volta.

![Un film sul tracker il cui torrent non è nel client](../img/screenshot/it/upload-local-release-dark.png)

### Via SSH

La stessa rinomina e lo stesso comando del tracker che su un server (la scheda **Tracker**), lanciati via SSH sulla macchina dove gira qBittorrent.

1. Su quella macchina: un accesso SSH, `tmux`, e il comando di upload del tracker impostato per fare il seeding in questo qBittorrent. Il comando passa a qBittorrent la cartella del file come la vede lui, quindi qBittorrent deve vedere la cartella di pubblicazione allo stesso percorso: con qBittorrent in Docker, montala anche lì (per esempio `- /mnt/data/downloads/releases:/mnt/data/downloads/releases`); se l'uploader può mettere tutte le pubblicazioni in una cartella fissa (`SHARED_QBIT_PATH` negli uploader in stile Unit3Dup), spegnilo (`no_path`)
2. **Client** → modifica il client → **Pubblicazione locale** acceso, **Come**: *Un comando via SSH*: host SSH (da Docker, l'indirizzo dell'host sulla rete Docker) e accesso, la **cartella osservata** come la vede quella macchina (per esempio `/mnt/data/rip` per la `/data/rip` di un container), la **cartella dei WEB-DL** se vuoi pubblicare lì anche gli episodi del Piano e i film WEB-DL (vuota: accanto alla cartella osservata, come qui; lì si cercano anche i film uniti, quindi la cartella osservata deve finire come il suo nome in **Impostazioni** → *Cartelle*), la **cartella di pubblicazione** (per esempio `/mnt/data/downloads/releases`, una cartella che vede anche qBittorrent), il tag della release e il comando del tracker (per esempio `uploader -u {path}`). La cartella osservata e quella di pubblicazione devono stare sullo stesso disco: il file si sposta, non si copia
3. **Prova il collegamento** controlla anche l'accesso SSH, le due cartelle, tmux e il comando

### Una pubblicazione fatta qui

**Pubblica in locale…** compare nel menu di un caricamento che non è ancora su un server (in coda, in caricamento, in attesa, fallito, saltato o fermato) e nella sua scheda **Tracker**: il caricamento si ferma, il file si sposta in `<cartella del seeding>/<nome>/<nome>.mkv` (via SSH, la cartella di pubblicazione del client) e da lì si carica sul tracker. Il caricamento conta allora come completato (sul client, "qBittorrent (locale)"), e il suo torrent d'origine si pulisce come dopo un caricamento (per un file unito, i torrent d'origine dei suoi due file).

Il torrent di una pubblicazione, locale o su un server, resta in seeding per sempre: la pulizia dei torrent non lo prende mai per un torrent d'origine e non lo toglie mai, neanche a mano. Un film pubblicato in locale si può ancora unire più tardi, quando arriva un video migliore; senza `DATA_DIR`, monta la cartella di pubblicazione con `SEEDING_DIR`.

## Merge con Dyadrr

[Dyadrr](https://github.com/TehMaat/dyadrr) unisce due rip dello stesso film in un solo file: il video migliore (una UHD straniera, per esempio) con l'audio e i sottotitoli italiani dell'altro (il Blu-ray italiano), allineati e aggiunti senza ricodificare. Gira nel suo container; Wayfinderr gli passa i lavori tramite la cartella osservata.

1. In `.env`: `MERGE_ENABLED=true` (serve `RIP_LANGUAGE=it`: Dyadrr lavora solo con l'italiano).
2. Avvia anche il servizio Dyadrr: `docker compose --profile merge up -d`. La sua immagine è `ghcr.io/tehmaat/dyadrr` (`DYADRR_TAG`, di base `latest`).

Con il merge acceso, un file nuovo nella cartella osservata può essere **tenuto** invece di caricato, così tutti e due i file di una coppia sono ancora sul disco quando si uniscono:

- un file **senza audio italiano** viene sempre tenuto: potrebbe essere il video migliore di un merge (altrimenti verrebbe saltato, o caricato senza italiano);
- un file **con audio italiano** viene tenuto quando c'è in giro un **gemello** dello stesso film, sicuro o dubbio: un file tenuto senza italiano, un rip non ancora finito, o un torrent dei client di download (in download o no; quello da cui è stato fatto il rip del file escluso). I nomi si confrontano con tutti i titoli TMDB del film (traduzioni, titoli alternativi), così il Blu-ray italiano di *Notte sul Lago Ferro* trova la UHD tedesca `Nacht.am.Eisensee.1998`. Anche un client di download irraggiungibile conta come dubbio;
- senza gemello si carica come prima.

Un torrent gemello che è la **pubblicazione di un film che Wayfinderr ha già mandato** (dal suo info hash, o per una pubblicazione locale dal suo nome su quel client) è quel film: il file tenuto lo nomina, dice se ha l'audio italiano, e se si può mettere in coppia dove è in seeding. È il caso solito di aggiornamento: il disco 1080p con l'italiano è stato passato al rip e pubblicato in locale, ora arriva la UHD senza italiano, *Its twin may be the file "Notte sul Lago Ferro (1998).mkv" (with Italian audio), released locally and seeding as "Lago.Ferro.1998.1080p.REMUX-NOI.mkv" in qBittorrent: it can be paired where it seeds*.

**Un gemello su un'altra macchina.** Con due Wayfinderr su due macchine, ognuna con il suo qBittorrent, il gemello spesso è in seeding sull'altra: la 1080p italiana di *Notte sul Lago Ferro* è in seeding sull'host A, la UHD senza italiano arriva sull'host B, dove Dyadrr non può leggere un file dell'host A. Aggiungi il qBittorrent dell'host A nella pagina **Client** dell'host B con il ruolo **Un'altra macchina: solo ricerca**: i suoi torrent si cercano come gemelli con le stesse regole (stesso film TMDB, titoli in tutte le lingue), e non viene mai modificato (niente pulizia, niente pausa per poco spazio, niente pubblicazione locale). Con il suo **accesso SSH** (e, quando il suo qBittorrent gira in un container, la sua cartella dei download come la vede qBittorrent e la stessa cartella via SSH, per esempio `/downloads` e `/srv/torrents`) il gemello trovato lì si controlla via SSH: il torrent deve essere completo, con un MKV (un'immagine del disco va prima passata al rip su quella macchina), nel percorso che dà qBittorrent con la stessa dimensione, e i suoi primi 16 MB dicono se ha l'audio italiano (un gemello senza italiano per un file senza italiano non fa una coppia). Il file tenuto lo dice: *Its twin may be the file "Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI.mkv" (with Italian audio, 31.8 GB), seeding as "…" in Host B, on another machine: it can be fetched to pair it (Fetch twin…)*, oppure perché non si può recuperare.

**Recupera gemello…** sul file tenuto controlla di nuovo il gemello e mostra dov'è, dove va la copia (con il suo nome nella cartella osservata) e lo spazio libero lì (il file e 2 GB di margine). **Recupera** lo copia via SFTP nella cartella osservata come file nascosto `.part`, rinominato quando è completo con la dimensione dell'originale; il file tenuto mostra a che punto è, con **Ferma** (quello che è stato scritto si cancella). Una copia alla volta, e aspetta mentre un rip scrive, come fanno i merge. Una copia interrotta (rete, riavvio) riprende da quello che c'è con **Recupera gemello…** → **Riprendi la copia**. La copia arriva come ogni altro file e viene tenuta come gemello del file per cui è stata recuperata (*Twin of the held file "…", fetched from Host B: pair them*): mettili in coppia con **In coppia…**; dopo il merge si cancella, o si tiene, come gli altri file di partenza (**Impostazioni** → *Merge*). Il file sull'altra macchina si legge soltanto: mai spostato, rinominato o cancellato, e il suo torrent resta in seeding. Si copia tutto il file, non solo le tracce italiane: Dyadrr misura il sincrono su tutto il film.

![Un client di un'altra macchina, solo cercato per i gemelli](../img/screenshot/it/client-search-only-dark.png)

![Recupera gemello…: il gemello su un'altra macchina, copiato nella cartella osservata](../img/screenshot/it/merge-fetch-twin-dark.png)

**Tenere a mano.** Quando Wayfinderr non può capirlo da solo (l'altro torrent non è ancora nel client, il suo nome non dice niente, il rip del secondo disco arriva dopo), diglielo tu:

- **Tieni per un merge** nel menu di un caricamento, o nella sua pagina, per un file non ancora su un server (in attesa, in coda, fallito, saltato o fermato): esce dalla coda dei caricamenti e viene tenuto (*Tenuto a mano*). Se è già in caricamento, prima fermalo;
- **Tieni per un merge** nel menu di un rip, in qualsiasi momento prima che finisca (anche mentre il torrent sta ancora scaricando): il suo file viene tenuto appena arriva, senza cercare un gemello, comprese tutte le parti di un'unione e il `.mkv` di un archivio. Il rip mostra l'etichetta *Tieni*;
- **Tieni ogni file nuovo**, l'interruttore nella pagina **Merge**: finché è acceso, tutto quello che arriva viene tenuto. Grossolano, ma comodo mentre arrivano tanti film da unire;
- **Prevedi una coppia…** nella pagina **Merge**: due download, tra i rip non finiti, i torrent dei client e i file non ancora caricati, che diventeranno una coppia. Ogni file viene tenuto appena arriva (*Coppia prevista*); quando ci sono tutti e due la coppia si crea e si analizza da sola. La conferma prima del merge resta. Il rip di un download previsto arriva già con un nome che dice cosa porta (vedi *Nomi dei file* sotto): `Le Vele di Corallo (1994) ITA.mkv` quando ha l'audio italiano, altrimenti la sua risoluzione, `Le Vele di Corallo (1994) 2160p.mkv`, mai `Le Vele di Corallo (1994).mkv`, che resta libero per il file unito. Quando il ripper non riesce a leggerne le tracce, prende il nome solito e si rinomina quando va in coppia. Il [Piano](#piano) fa lo stesso quando manda i due torrent di un merge, e uno script può farlo tramite l'API (`POST /api/merge/plans`, con la chiave API, vedi [API](api.md#coppie-previste)), con i loro info hash.

Un file tenuto non viene mai caricato, cancellato, pubblicato in locale, pulito con il suo archivio o il suo torrent, finché non scegli nella pagina **Merge**, o nella sua pagina del caricamento: **In coppia…**, **Carica così com'è** (la regola sulle tracce del server vale comunque) o **Cancella il file…**. Lasciarlo lì vuol dire aspettare il gemello, senza limiti di tempo. La pagina e il caricamento dicono perché è stato tenuto, e quale gemello è stato trovato. **Tenuto per un merge** (e il numero accanto a **Merge** nella barra laterale) elenca solo i file tenuti che non sono in una coppia: una volta in coppia, un file si segue nella scheda della sua coppia, e torna nella lista quando si toglie la coppia (icona del cestino). I file tenuti di una coppia rifiutata, fallita o fermata sono nella sua scheda nella scheda **Rifiutata** (vedi *La pagina* sotto). Cancellare un file tenuto toglie anche le sue coppie, tranne una già unita.

**Coppia e analisi.** **In coppia…** su un file tenuto (o **Metti in coppia…** in cima alla pagina) lo mette in coppia con il suo gemello: due file qualsiasi ancora sul disco e non in caricamento, tenuti o no; il gemello probabile compare per primo.

**Nomi dei file.** Mettere in coppia rinomina i due file, dove sono, secondo cosa porta ciascuno, così il file unito può avere il nome solito del film: due rip chiamati dal ripper `Le Vele di Corallo (1994).mkv` e `Le Vele di Corallo (1994) (2).mkv` diventano `Le Vele di Corallo (1994) 2160p.mkv` (il video migliore: la sua risoluzione, `2160p`, `1080p`, `720p`…) e `Le Vele di Corallo (1994) ITA.mkv` (l'audio italiano). Quando tutti e due hanno l'audio italiano, è `ITA` quello con la risoluzione più bassa (il file più piccolo a parità di risoluzione); un nome già preso riceve ` (2)`. Il dialogo mostra i nomi appena sono scelti tutti e due i file, e si possono cambiare; le coppie previste ricevono quelli proposti. I file già chiamati così restano come sono, e due file che hanno preso da soli la stessa etichetta (due rip di una coppia prevista con l'audio italiano tutti e due: `… ITA` e `… ITA (2)`) vengono corretti. Il nome del film è quello del file unito (il `Titolo (Anno)` del rip, altrimenti il suo titolo TMDB, altrimenti il nome del file). Un file letto dove è in seeding, o nei download, tiene il suo nome; due file che sono già una coppia (**Analizza di nuovo**) non si rinominano di nuovo, e togliere o rifiutare una coppia lascia i nomi nuovi. Il caricamento, il suo rip e le sue coppie seguono il percorso nuovo; un caricamento già su un server tiene il nome che ha lì.

![Coppia di due file: i nomi che ricevono](../img/screenshot/it/merge-pair-dark.png)

C'è anche un film **pubblicato in locale**, con l'etichetta *seeding*, quando la sua cartella di pubblicazione è quella **Seeding** ([Cartelle](#cartelle)): Dyadrr lo legge dove è in seeding, in sola lettura. Non viene mai spostato né cancellato, il suo caricamento resta completato dopo il merge, e il suo torrent continua il seeding. Dyadrr dice quale dei due è il video migliore e quale il file italiano (la card e il report li segnano: **Video** con l'icona dello schermo su azzurro, **Italiano** con la bandiera italiana su grigio), e fa la sua analisi nel suo container: misura come l'italiano si allinea al video lungo tutto il film, senza scrivere niente. La pagina la segue dal vivo, poi mostra cosa ha trovato: lo spostamento, quanto del film hanno in comune i due file, dove va l'audio italiano, le tracce italiane, gli avvisi, e le scelte ancora da fare con cosa farebbe ogni valore; oppure perché la coppia è stata rifiutata (`CHECKPOINT_CONTRADICTION`, `LOW_COVERAGE`...), con il report completo di Dyadrr a un clic. Su una coppia che Dyadrr non sta elaborando (pronta, rifiutata, fallita o fermata), ogni suo file tenuto ha la sua riga in fondo alla scheda, con quello che potrebbe fare nella lista: **Pair with another…**, **Carica così com'è**, **Cancella il file…**. In **In coppia…**, un file già in coppia con il primo è segnato: *Rifiutata* con il codice di Dyadrr (e in fondo alla lista), o lo stato della coppia. Sceglierlo non mette in coppia due volte gli stessi file: la loro coppia si analizza di nuovo (**Analizza di nuovo**), con la lingua originale scritta a mano, o quella che aveva. La lingua originale (la sincronia si misura su di lei quando ce l'hanno tutti e due i file, altrimenti sull'inglese) arriva dal rip o da TMDB, o si scrive a mano. Un file in analisi non si può caricare né cancellare finché l'analisi non finisce o non si ferma.

**In parole semplici.** Da Dyadrr 0.39.0 un rifiuto e ogni avviso hanno una frase che dice cosa vuol dire per il film, nella lingua dell'interfaccia: *Tra 0:41:10 e 0:43:20 il file italiano ha 1 min in più: da lì lo stesso fotogramma vi arriva 1 min più tardi. Probabilmente un'altra edizione (una scena più lunga o aggiunta).* Quando c'è qualcosa da fare segue un consiglio (la lampadina), come segnare dove iniziano i titoli di coda o cercare la stessa edizione. Il codice e il messaggio tecnico di Dyadrr restano in **Dettaglio tecnico**, che si apre sotto la frase. Una coppia che si può unire ha un riepilogo in cima al risultato: *Stesso montaggio: l'italiano va spostato di 1,5 s più avanti; in comune il 97% del film, 30 punti su 30 confermano.* Con un Dyadrr più vecchio la scheda mostra codice e messaggio come prima.

**Guardare prima del merge.** Ogni file tenuto, e quindi tutti e due i file di una coppia, ha **Scarica**: il file intero, o un estratto di pochi minuti (i primi e gli ultimi mostrano un'apertura o una chiusura diversa), da guardare sul tuo computer prima di **Unisci…** (vedi [Scaricare un file o un estratto](#scaricare-un-file-o-un-estratto)).

**Merge.** **Unisci…** su una coppia che si può unire chiede le scelte rimaste in sospeso (ciascuna con cosa fa) e il nome del file unito: il nome solito del film (il `Titolo (Anno)` del rip, altrimenti il suo titolo TMDB, altrimenti il nome del file del video migliore senza la sua etichetta e senza ` (2)`), nella cartella dei film uniti (**Impostazioni** → *Cartelle*), libero da quando i due file sono stati rinominati in coppia. Quando un file con quel nome c'è già lì, nella cartella osservata o su un server, chiede se sostituirlo (il file locale si cancella, il caricamento sostituisce quello sul server) o fermarsi a controllare. Dyadrr controlla allora che non sia cambiato niente dall'analisi (`--expect`), unisce senza ricodificare e verifica il risultato; la pagina lo segue dal vivo. Il file unito resta tenuto finché non lo carichi tu: **Carica il file unito** nella scheda **Unite** (o **Carica così com'è** sul suo caricamento), così lo guardi prima e un merge venuto male non arriva mai su un server; con *Caricalo subito* in **Impostazioni** → *Merge* va nella coda dei caricamenti come ogni rip. Non si cerca mai un suo gemello, né si propone per una coppia. I due file diventano **Unite**, e si tengono o si cancellano come impostato in **Impostazioni** → *Merge* (mai uno che è nei download o in seeding: i download sono del client torrent, e un film pubblicato in locale continua il seeding); quelli tenuti si cancellano poi con **Cancella i file…** (vedi *Cancellare i due file* più sotto); quando il file unito è su un server o pubblicato in locale, si puliscono i torrent d'origine di tutti e due. Un merge fermato o fallito (`NO_SPACE`, `INPUT_CHANGED`, `VERIFY_FAILED`...) non è un rifiuto: la coppia resta da unire, con il motivo, per riprovare. Un film lo scrive una cosa alla volta: un merge aspetta che finisca il rip, l'estrazione o l'unione in corso (*In attesa che finisca il rip in corso*), e il rip successivo aspetta il merge, perché nessuno dei due conta lo spazio che l'altro sta per usare.

**Tracce.** Dyadrr tiene tutto del video migliore (**Video**) e dall'altro file (**Italiano**) prende solo l'audio e i sottotitoli italiani. Per cambiarlo in un merge apri **Tracce** in **Unisci…**: elenca le tracce audio e i sottotitoli che l'analisi ha trovato nei due file, con quelli della scelta automatica già spuntati. Su uno schermo largo i due file sono affiancati. Spunta gli altri per aggiungerli (un commento, i sottotitoli inglesi…), togli la spunta a quelli che non vuoi; **Torna alla scelta automatica** annulla tutto. Se la lasci chiusa non cambia niente.

![Unisci…: le tracce del file unito](../img/screenshot/it/merge-tracks-dark.png)

- Il video resta sempre, e così almeno una traccia audio italiana. Dal file italiano si prendono solo i sottotitoli PGS e di testo: gli altri (VobSub…) non si possono spuntare.
- Le tracce aggiunte si spostano come l'italiano e si tagliano dove si taglia lui. Una che dura più dell'italiano si tiene fino alla fine del film in comune, o del video; con *Tienilo* scelto per la chiusura o per quello che va oltre la fine del video, si tiene anche lì. Dyadrr non controlla la sincronia di ognuna. Non sono mai le predefinite.
- Scegliere a mano le tracce di un file risponde anche alla sua domanda (*Tracce audio italiane*, *Sottotitoli PGS italiani già nel video migliore*), che non si fa più. Vale solo per quel merge.
- Serve una coppia analizzata da Dyadrr 0.41.0 o successivo; altrimenti **Tracce** non c'è: aggiorna l'immagine di Dyadrr e analizza di nuovo.

**Scelte.** Alcune coppie vogliono una decisione (le *scelte* di Dyadrr): l'italiano oltre la fine del video (tagliare o tenere), quali tracce audio italiane (tutte o la principale), i PGS italiani già nel video migliore (tenere o togliere), l'italiano sopra un'apertura o una chiusura diversa (lasciar fuori o tenere). **Impostazioni** → *Merge* imposta ciascuna su un valore fisso, passato a ogni analisi, o su *Chiedi ogni volta* (il predefinito): l'analisi la lascia allora in sospeso e mostra cosa fa ogni valore, e il merge la chiede. Imposta anche cosa succede ai due file dopo un merge: tenuti (il predefinito, per controllare prima il file unito; si cancellano poi con **Cancella i file…**) o cancellati; e il file unito: *Caricalo a mano* (il predefinito) o *Caricalo subito*. Ogni valore ha accanto una **(i)** che dice cosa fa al file unito (*Lascialo fuori*: la traccia italiana tace dove i due file sono diversi): passando con il mouse, con un tocco sul telefono, con Invio dalla tastiera. La stessa (i) è accanto a ogni valore in **Unisci…** e in *Da scegliere prima del merge* nella scheda della coppia.

![Scelte del merge, con la (i) di un valore aperta](../img/screenshot/it/merge-choices-dark.png)

**Controllo del video.** Dyadrr mette in fila i due file su una traccia audio che hanno tutti e due. A volte sono quelle tracce a non andare d'accordo tra loro mentre il film è lo stesso: due tracce inglesi a qualche fotogramma di distanza in alcuni tratti, e la coppia è rifiutata con `CHECKPOINT_CONTRADICTION`. Analizzarla di nuovo non serve. **Controllo del video** in **Impostazioni** → *Merge* (`MERGE_VIDEO_CHECK` nel `.env` dà il valore iniziale) fa leggere a Dyadrr i cambi di scena dei due video quando succede:

- *Spento* (il predefinito): il video non si legge mai, come prima;
- *Spiega i rifiuti*: il rifiuto dice se il video è a uno spostamento costante (*the video is at a constant 3253 ms (78 frames) in 12 windows*), se cambia anche lui o se ha troppo pochi tagli. La coppia resta rifiutata;
- *Unisci allo spostamento del video*: quando il video è a uno spostamento costante e i punti di controllo sono entro ±200 ms da lui, la coppia si può unire lì. La sua scheda mostra lo spostamento *(dal video)*, l'avviso `VIDEO_OFFSET`, e **Unisci…** chiede ogni volta *Unisci allo spostamento del video*: il merge parte solo quando lo scegli. Non è mai una scelta fissa.

Decodifica il video in 12 finestre di un minuto, solo per le coppie con i punti di controllo in disaccordo: minuti in più su una macchina con poche CPU e senza decodifica hardware (una seedbox con 2 vCPU), per questo è spento finché non lo accendi. Con *Spento* a Dyadrr non arriva niente di nuovo, così un'immagine di Dyadrr più vecchia (prima della 0.28.0) continua a funzionare; gli altri due valori vogliono Dyadrr 0.28.0 o successivo. Una coppia rifiutata prima del cambio non si rianalizza da sola: usa **Analizza di nuovo**. Il merge legge il video come l'analisi che hai confermato, anche se nel frattempo hai cambiato **Controllo del video**: Dyadrr misura di nuovo prima di unire, e senza il video una coppia idonea allo spostamento del video sarebbe rifiutata. Il report mostra cosa ha trovato il controllo del video in **Misura** (esito, spostamento del video, ogni finestra).

![Unisci…: lo spostamento del video da confermare](../img/screenshot/it/merge-video-offset-dark.png)

![Il report: lo spostamento dal video, e il controllo del video](../img/screenshot/it/merge-video-report-dark.png)

**La pagina.** La pagina **Merge** ha tre schede, ciascuna con il suo numero:

- **Attive**, quella che si apre: le coppie che Dyadrr sta analizzando o unendo (o che aspettano il loro turno), quelle pronte da unire, le coppie previste e i file tenuti per un merge;
- **Rifiutata**: le coppie rifiutate, fallite o fermate, con il motivo, *Analizza di nuovo*, e i loro file tenuti con quello che può fare ciascuno. Il suo numero è ambra finché ce n'è una, così una coppia ferma lì non sfugge dalle altre schede;
- **Unite**: una tabella di ogni coppia unita, dalla più recente: il film, i due file da cui è stato unito, il caricamento del file unito (il suo stato, a un clic), se i due file sono stati tenuti o cancellati (quello cancellato è barrato), quando, e il report del merge, il report dell'analisi, i log, **Cancella i file…** e la rimozione. Una riga apre la pagina della coppia.

Una coppia passa da sola alla sua scheda quando cambia stato (*Analizza di nuovo* su una coppia rifiutata la riporta in Active).

**Unire di nuovo.** Una coppia unita si può analizzare e unire di nuovo finché i suoi due file sono tenuti (non cancellati, ancora sul disco): *Analizza e unisci di nuovo* nella scheda **Unite**, o un punto segnato sulla linea del tempo del suo report (la fine del film in comune, l'inizio dei titoli di coda), che la riapre senza un'analisi ([Punti segnati a mano](#punti-segnati-a-mano-salvati-poi-uniti)). I due file tornano tenuti e la coppia torna in Active; il file unito e il suo report restano finché un nuovo merge non li sostituisce: **Unisci…** chiede allora di sostituire il file con lo stesso nome (quello locale si cancella, il caricamento sostituisce quello sul server). Con un file cancellato l'azione non c'è.

![Analizza e unisci di nuovo: la conferma](../img/screenshot/it/merge-again-dark.png) La scheda è nell'indirizzo (`/merge?tab=refused`, `/merge?tab=merged`), e **← Merge** nella pagina di una coppia torna alla scheda della coppia.

Il servizio `dyadrr` monta la stessa `/data` del backend: i file dei lavori stanno in `/data/.wayfinderr/dyadrr/jobs`, i due film si leggono dove sono, quello unito e i file temporanei di Dyadrr si scrivono nella cartella dei film uniti (`merge`): i due file non si spostano mai. Un altro file messo in quella cartella non si tocca. Tiene il nome host fisso `dyadrr`: Dyadrr riconosce i suoi file temporanei dal nome host, quindi quelli lasciati da un lavoro fermato di colpo si tolgono al lavoro successivo solo se il nome resta lo stesso. Un solo container di Dyadrr per `DATA_DIR`.

![Merge: la scheda Active](../img/screenshot/it/merge-dark.png)

![Merge: la scheda Refused](../img/screenshot/it/merge-refused-dark.png)

![Merge: la scheda Merged](../img/screenshot/it/merge-merged-dark.png)

**Lo storico dei report.** **Report**, in cima alla pagina (`/merge/reports`), elenca tutti i report che Dyadrr ha scritto per Wayfinderr, dal più recente: le analisi, i merge e le unioni per il Dolby Vision 8.1 di film ed episodi, idonee o rifiutate. Filtra per tipo o per nome di un file; un report si apre per intero, con il suo log, e si può scaricare. La pagina della coppia tiene solo l'ultima analisi e l'ultimo merge: qui restano anche i precedenti, anche quando la coppia viene rimossa. I report che le coppie avevano quando Wayfinderr è stato aggiornato ci sono già; quelli delle unioni fatte prima no, perché non si conservavano.

![Lo storico dei report](../img/screenshot/it/merge-reports-dark.png)

**Cancellare i due file.** I due file tenuti dopo un merge si cancellano con **Cancella i file…**, appena il merge è fatto: sulla scheda della coppia, nella sua riga della scheda **Unite** (l'icona del file) e nella pagina di ciascuno dei due file (**Cancella il file…** nella sua scheda **Merge**, con quel file spuntato). Elenca i due file: si spunta l'uno, l'altro o tutti e due. Si cancella solo un file nelle cartelle dei rip, dei WEB-DL e dei film uniti; gli altri sono spenti con il motivo: un film pubblicato in locale fa seeding da lì (non si cancella mai), è nei download (sono del client torrent), è già cancellato, o il suo caricamento è stato tolto dalla cronologia. Un file già su un server prima del merge perde solo la copia qui; uno già sparito si segna solo come cancellato. Il file unito non si tocca mai. La scheda e la tabella mostrano poi quali file sono stati cancellati.

![Cancella i file…: quale dei due file cancellare](../img/screenshot/it/merge-delete-files-dark.png)

## Mancanti

La pagina **Mancanti** (sotto *Progettazione* nella barra laterale) è per chi carica su un tracker UNIT3D: per ogni serie, saga e collezione di cui hai caricato qualcosa, dice quali parti mancano ancora sul tracker e se le hanno caricate altri. Arriva da bookrr, che tiene solo l'archivio ([Spostamento da bookrr](#spostamento-da-bookrr)).

Si accende con `PUBLISH_ENABLED=true`, poi si completano le sue impostazioni (**Impostazioni** → *Pubblicazione*, solo amministratori, o le variabili in [Configurazione](configuration.md#pubblicazione)): il tracker (`UNIT3D_URL`, `UNIT3D_API_KEY`) e `TMDB_API_KEY`, la stessa dei rip. I tuoi upload e i torrent di ognuno si leggono dal tracker; le stagioni di una serie e i film di una saga da TMDB; i torrent di ognuno dal tracker. I chip in alto dicono cosa è impostato; finché manca qualcosa la pagina dice cosa e porta alle impostazioni, **Impostazioni** nella barra laterale ha un pallino rosso, e il controllo non parte.

**Il controllo.** Gira ogni notte alle `PUBLISH_CHECK_AT` (le 04:00 se non lo cambi) e con **Controlla ora**, uno alla volta, in un suo thread: il resto di Wayfinderr va avanti come sempre. Le richieste a TMDB, al tracker e a MDBList sono distanziate e aspettano quando un sito lo chiede; un controllo non riuscito tiene gli ultimi risultati. La barra laterale mostra una rotellina mentre gira, la pagina a che punto è.

**La pagina.** Film e serie sono le due metà della pagina, **Film** e **Serie** in alto, ognuna con quante hanno qualcosa che manca e le sue schede:

- **Film** → **Saghe**: le saghe su TMDB dei film che hai caricato, in ordine di uscita; un film non ancora uscito non conta;
- **Film** → **Collezioni**: le liste di film che segui su MDBList ([Liste](#collezioni-da-mdblist));
- **Film** → **Da migliorare**, con Prowlarr ([Da migliorare](#da-migliorare));
- **Serie** → **Serie**: le serie di cui hai caricato un pack di stagione (`S01`, `S01-S05`, `Complete`) o un episodio (`S01E02`); una stagione c'è con un pack, o con tutti gli episodi usciti, uno per uno;
- **Serie** → **Collezioni**: le liste di serie che segui su MDBList, una serie per parte.

A sinistra una scheda ciascuna, prima quelle con più mancanti e le complete in fondo, con quante parti mancano e una barra delle sue parti colorata secondo lo stato di ognuna: **Mio** (l'hai caricato tu almeno nella qualità minima), **Di altri** (l'hanno caricato altri), **Sotto soglia** (sul tracker solo sotto la minima), **Solo bannati** (nella qualità minima solo da gruppi bannati), **Assente** (non è sul tracker), in grigio quello che hai accettato, ignorato o segnato completo. In una collezione di serie una serie c'è quando i suoi pack di stagione e i suoi episodi, insieme, contengono ogni stagione uscita: **Solo alcune stagioni** quando il tracker ne ha solo alcune. Allo stesso modo una stagione di cui il tracker ha solo alcuni episodi è **Solo alcuni episodi**, e la sua riga dice quali: tuoi, di altri, mancanti. Contano gli episodi usciti finora secondo TMDB, quindi una stagione in onda è completa fino al prossimo; gli speciali non contano mai, e una stagione con un pack non ha bisogno degli episodi. Quelle che non si possono controllare (senza id TMDB sul tracker, non su TMDB) sono a parte, col motivo.

Con più di 40 parti (una filmografia di centinaia di film) la barra diventa una griglia di quadratini, uno per parte nello stesso ordine, che va a capo: piccoli nella scheda, più grandi a destra, con quanti ce ne sono di ogni colore nella legenda; un quadratino apre la sua parte nella lista sotto.

A destra quella scelta, parte per parte: lo stato, la sua versione migliore sul tracker e, aperta, ogni torrent che la contiene con qualità, gruppo e chi l'ha caricato. Anche una parte di altri conta come mancante, se la qualità minima non dice altrimenti (*Quello che hanno caricato altri conta come presente*).

![Mancanti: una saga, un film aperto sui suoi torrent](../img/screenshot/it/publish-missing-dark.png)

![Una collezione di 268 film: un quadratino per film](../img/screenshot/it/publish-missing-collection-dark.png)

**Qualità minima.** Sotto questa una release non conta, né tua né di altri: un tipo (WEB-DL o Remux, un Full Disc vale come Remux: gli unici accettabili), una risoluzione e una lingua dell'audio (una release con lingue sconosciute, o solo MULTI, conta come se l'avesse). **Qualità minima** in alto imposta quella della scheda, con l'interruttore *Quello che hanno caricato altri conta come presente*; il badge *Minima* di una saga gliene dà una propria, e **Qualità minima di questo film…** una per una sola parte. Si aggiunge alla [scaletta delle qualità](#scaletta-delle-qualità): una release che non sta su nessun gradino è comunque sotto la minima.

![Qualità minima delle saghe](../img/screenshot/it/publish-minimum-quality-dark.png)

**Scelte.** Su una parte: **Accetta così** su un torrent di altri (quello va bene: la parte non manca), **Ignora** (non conta), ognuna con il suo annulla. Sull'insieme: **Segna completa** (così com'è non manca niente; una parte uscita dopo torna a contare) e **Nascondi** (fuori dalla lista; **Mostra le nascoste** in fondo la riporta).

In una collezione di serie un torrent si accetta **per le stagioni che contiene**: uno per ogni stagione, o un pack per più stagioni insieme. Accettarne un altro per una stagione sostituisce il primo solo per quella stagione, e *Annulla* toglie quel torrent e lascia gli altri. La serie non manca più quando ogni stagione uscita è tua o accettata (o di altri, con *Quello che hanno caricato altri conta come presente*); fino ad allora la sua riga dice a che punto sono le stagioni, *tue S01 · accettate S02 · mancano S03, S04*, e una stagione uscita dopo torna a contare. Si accetta solo un torrent con una stagione intera, non gli episodi singoli. Uno accettato prima della versione 0.89.0 vale ancora per tutta la serie, finché non lo annulli o ne accetti un altro in quella serie: da lì conta per le stagioni che contiene.

**Al piano.** Nelle saghe e nelle collezioni, **Al piano (N)** in alto aggiunge al [Piano](#piano) ogni film mancante che non c'è ancora; l'icona della lista sulla riga di un film mancante aggiunge solo quello. In tutti e due i casi il film tiene la saga o la collezione da cui arriva. Un film già nel piano ha al suo posto una spunta grigia.

**Gruppi bannati.** Una release di un gruppo bannato non conta: una parte trovata solo da loro resta mancante come *Solo bannati*. **Gruppi bannati** in alto li elenca; lo scudo accanto a un torrent banna il suo gruppo, o gli toglie il ban. Il gruppo è la parte dopo l'ultimo trattino del nome, maiuscole o minuscole, per serie, saghe e collezioni.

![Gruppi bannati](../img/screenshot/it/publish-banned-groups-dark.png)

**Per qualità.** **Per qualità** mostra, al posto delle parti, una riga per ogni qualità in cui hai caricato la collezione, con una cella per parte: *Mio*, *Di altri*, *Altre qualità* (sul tracker solo in altre), *Solo bannati*, *Assente*. Una cella si apre sui suoi torrent, con *Accetta così* e *Ignora* solo per quella qualità; l'occhio nasconde una riga intera. La scelta la ricorda il browser, per ogni scheda. Le serie controllate prima di questa versione si vedono solo così fino al prossimo controllo.

![Una serie per qualità](../img/screenshot/it/publish-missing-series-dark.png)

![Una serie caricata un episodio alla volta: una stagione ne ha solo alcuni](../img/screenshot/it/publish-missing-episodes-dark.png)

### Scaletta delle qualità

Cosa conta, e in che ordine, lo decidono due scalette, una per i film (saghe, collezioni, **Da migliorare**) e una per le serie: gradini «risoluzione tipo», dal migliore. Un gradino contiene quel tipo da quella risoluzione in su (*1080p Remux* contiene anche un Remux 2160p, se nessun gradino sopra lo prende), un Full Disc vale come Remux. Una release che non sta su nessun gradino non conta: in Mancanti è *sotto la minima*, in **Da migliorare** non è mai la migliore. Sullo stesso gradino vince la risoluzione più alta.

| | Predefinita |
|---|---|
| Film (`QUALITY_LADDER_MOVIES`) | 2160p Remux → 1080p Remux → 2160p WEB-DL → 1080p WEB-DL |
| Serie (`QUALITY_LADDER_SERIES`) | 2160p WEB-DL → 1080p WEB-DL |

Quindi con quelle predefinite un 1080p Remux batte ogni WEB-DL, e un Remux o un WEB-DL sotto il 1080p non contano. Un gradino è solo Remux o WEB-DL: un Encode (anche 2160p), un WEBRip o un HDTV non contano mai. Si cambiano in **Impostazioni** → **Pubblicazione**, *Scalette delle qualità* (solo amministratori): le frecce spostano un gradino, la croce lo toglie, una risoluzione e un tipo ne aggiungono uno, *Torna alla predefinita* rimette la scaletta predefinita; **Salva** tiene la modifica. Oppure nel `.env` ([Configurazione](configuration.md#pubblicazione)), per esempio `QUALITY_LADDER_SERIES=2160p WEB-DL, 1080p WEB-DL, 720p WEB-DL`: allora nella pagina sono bloccate. I film già cercati si cercano di nuovo con la scaletta nuova.

![Le scalette delle qualità nelle impostazioni](../img/screenshot/it/settings-quality-ladders-dark.png)

### Da migliorare

Con Prowlarr impostato (`PROWLARR_URL`, `PROWLARR_API_KEY`), una quarta scheda, **Da migliorare**, elenca i film che hai caricato e che esistono in una versione migliore: a sinistra il film (il suo titolo su TMDB, in `TMDB_LANGUAGE`, chiesto quando il film si cerca; fino ad allora, il titolo del tuo caricamento), poi **La tua** (il tuo caricamento migliore) → **La migliore** trovata sui tuoi indexer, con l'indexer e i suoi seeder. Conta la [scaletta delle qualità](#scaletta-delle-qualità) dei film, in qualsiasi lingua: l'italiano lo aggiungi con un merge. Gli upscale non contano. **Al piano** aggiunge il film al [Piano](#piano); un film che c'è già lo dice. In fondo, quanti film hai nella versione migliore trovata, quanti Prowlarr non ne ha trovati e quanti non si cercano perché niente li batte (sul primo gradino della scaletta: un Remux 2160p o un Full Disc se non la cambi).

La ricerca gira nel thread dei controlli, una volta al giorno, la prima volta 15 minuti dopo l'avvio: ogni film si cerca di nuovo dopo `PROWLARR_RECHECK` (7 giorni se non lo imposti), una richiesta ogni 30 secondi, così gli indexer non vengono mai sommersi.

![Da migliorare: i tuoi film in una versione migliore](../img/screenshot/it/publish-improve-dark.png)

### Collezioni da MDBList

Con una chiave di MDBList (`MDBLIST_API_KEY`, dalle preferenze del tuo account su mdblist.com) le due schede **Collezioni** seguono liste di MDBList: **Liste** → incolla il link di una lista pubblica (`https://mdblist.com/lists/utente/nome-lista`; va bene anche una lista di IMDb o Trakt copiata lì) → **Leggi**. Wayfinderr dice quanti film e quante serie contiene la lista e propone di seguirla come quello che contiene di più: **Lista di film** (una collezione sotto **Film**, le serie della lista restano fuori) o **Lista di serie** (una collezione sotto **Serie**, i film restano fuori); cambialo se è sbagliato, poi **Segui**. Una lista con entrambi si può seguire due volte, una per tipo. Nelle liste che segui ognuna dice **Film** o **Serie**.

Una lista nuova si controlla subito, le altre ogni notte, una o due richieste a MDBList ciascuna, qualcuna in più per leggerla prima di seguirla. **Non seguire più** toglie la collezione e le scelte sui suoi film o sulle sue serie; la lista su MDBList non cambia. Le liste seguite prima di questa versione sono liste di film.

![Le liste seguite su MDBList, e una lista letta prima di seguirla](../img/screenshot/it/publish-lists-dark.png)

![Una collezione di serie: una ha solo alcune stagioni sul tracker, con un torrent accettato per la seconda](../img/screenshot/it/publish-missing-series-lists-dark.png)

### Spostamento da bookrr

bookrr esporta i suoi mancanti con **Impostazioni → Piano → Esporta piano e mancanti** (bookrr 0.46 o successivo). In Wayfinderr, **Impostazioni** → *Pubblicazione* → **Import da bookrr** → **Scegli il file**: i risultati, le tue scelte, le qualità minime, i gruppi bannati e le liste seguite sostituiscono quelli di qui. Arrivano anche i film del piano, con i loro .torrent (diventano i .torrent sorgente di Wayfinderr), il client a cui erano stati mandati, la versione migliore trovata di ognuno e il client a cui il piano li manda. L'import si può ripetere fino allo spostamento: un film si ritrova dal suo id in bookrr (o dal suo id TMDB), e le coppie che bookrr aveva già pianificato in Merge si ricollegano dagli hash dei loro due file, mai pianificate due volte. Un .torrent che bookrr non aveva più e che Wayfinderr non ha nemmeno viene elencato come da caricare di nuovo. Poi accendi **Piano spostato** in bookrr: smette di controllare e le sue pagine diventano di sola lettura.

![Le impostazioni della pubblicazione, con l'import da bookrr](../img/screenshot/it/publish-settings-dark.png)

## Piano

La pagina **Piano** (sotto *Progettazione*) tiene i film che vuoi pubblicare, dalla scelta della sorgente alla tua release sul tracker. È arrivata da bookrr con i mancanti ([Spostamento da bookrr](#spostamento-da-bookrr)) e vuole le stesse impostazioni, più `TMDB_API_KEY` per aggiungere film e Prowlarr per la versione migliore di ognuno.

![Il piano: due film in lavorazione e tre da fare](../img/screenshot/it/publish-plan-dark.png)

**Schede.** **Da pubblicare** (da fare, in corso, scaricati), **Trovati meglio** (quelli la cui versione migliore trovata batte la tua sul tracker), **Fatti** (sul tracker), **Lasciati** e **Tutti**. In *Da pubblicare* vengono prima i film in lavorazione, poi quelli da fare.

**Un film da fare.** La sua scheda dice da dove arriva (una saga, una collezione, la tua nota), la versione migliore trovata su Prowlarr (il badge; il tooltip dice la release, il suo indexer e i seeder), cosa hai già sul tracker e se altri l'hanno caricato in buona qualità. Un film non ancora uscito dice quando esce: si cerca quando è uscito. **Carica .torrent…** carica la sorgente (il primo è il video); un secondo .torrent ne fa un merge, quello italiano. **Full Disc** elenca i dischi Blu-ray e UHD Blu-ray del film sui tuoi indexer. **Scarica** manda i suoi .torrent a un client.

**Un film in lavorazione.** Con una sorgente, quattro passi: **Scaricato** (il client e a che punto è, letto dai client ogni minuto), **Rip** (quando la sorgente è un disco), **Caricamento** (sul server con più spazio libero) e **Sul tracker**. Con due sorgenti (un merge), una scheda per ogni .torrent con il suo ruolo e a che punto è, e la coppia pianificata in Merge: ogni file resta in attesa quando arriva finché non arriva anche l'altro, poi la coppia si analizza e si unisce; **Apri in Merge** ci porta. Un film i cui .torrent sono completi su un client diventa *Scaricato* da solo; quando il tuo caricamento è sul tracker, *Fatto* (Wayfinderr legge i tuoi caricamenti dal tracker ogni ora e con il pulsante in alto per rileggere (*Rileggi*): se il tracker non risponde, lo dice il chip in alto e restano gli ultimi letti).

**Dove sta in Wayfinderr.** Un film passato da qui ci porta: **Rip** e **Caricamento**, nei passi o sotto la scheda di ogni .torrent, aprono il rip (la pagina Rip, sulla sua riga, evidenziata) e il caricamento; per un merge, **Apri in Merge** apre la coppia e **Apri l'upload** il file unito. Un film fatto tiene gli stessi link accanto a quando è stato fatto.

![Un film fatto, con il suo rip e il suo caricamento](../img/screenshot/it/publish-plan-done-dark.png)

**Il menu …** di un film: **Versione…**, **Cerca ora su Prowlarr**, il tracker e la versione migliore sul suo indexer, **Segna come scaricato**, **Segna come fatto**, **Lascialo**, **Rimetti da fare**, **Togli dal piano** (i suoi .torrent restano in Wayfinderr; la sua coppia ancora in attesa in Merge se ne va). Il … di un .torrent ne sceglie il ruolo (**È il video**, **È l'italiano**), scarica il file o lo toglie dal film.

**Aggiungere un film.** **Aggiungi film…** prende un id TMDB, un link di themoviedb.org o un id IMDb: il film si vede con la sua versione migliore trovata e cosa hai sul tracker. Puoi caricare subito le sue sorgenti (il video, e l'italiano per un merge), sceglierne la versione e mandarlo a un client. Da **Mancanti**, **Al piano** aggiunge i film mancanti di una saga o di una collezione, oppure uno solo ([come](#mancanti)).

![Aggiungere un film al piano](../img/screenshot/it/publish-plan-add-dark.png)

**Scaricare le sorgenti.** I .torrent del film, i client con il loro spazio libero (un client *solo ricerca* non si può scegliere) e, sotto **Avanzate**, la categoria, i tag e la cartella. **Manda sempre a … senza chiedere** fa di quel client anche quello del dialogo Aggiungi. Con due .torrent la coppia si pianifica subito in Merge.

![Scaricare le sorgenti su un client](../img/screenshot/it/publish-plan-send-dark.png)

**Full Disc.** I dischi completi del film trovati con Prowlarr, prima i migliori (2160p prima di 1080p, poi i seeder); **Come video** carica il .torrent (lo scarica il server: la chiave di Prowlarr non arriva mai al browser). Una release che Prowlarr ha solo come link magnet non si può caricare.

![I dischi completi di un film](../img/screenshot/it/publish-plan-full-disc-dark.png)

**La versione.** Extended, Director's Cut… per il nome della release ([La versione](#la-versione-extended-directors-cut)): la versione scelta va ai .torrent del film, alla sua coppia in Merge e ai caricamenti fatti da lì. Un chip tratteggiato accanto al titolo è la versione che dicono i nomi dei .torrent: cliccalo per sceglierla.

![La versione di un film del piano](../img/screenshot/it/publish-plan-version-dark.png)

### I film da un WEB-DL

Un film può anche arrivare già pronto, come WEB-DL, invece di essere rippato. Con il modulo di pubblicazione acceso, metti il suo file nella cartella dei WEB-DL, la stessa degli episodi (`webdl`, **Impostazioni** → *Cartelle*): Wayfinderr lo riconosce dal nome, `Titolo_anno.Servizio.mkv` (`Il Faro Spento_2021.Amazon.mkv`), lo rinomina con un nome di release da WEB-DL e lo manda. I film rippati non cambiano.

In quella cartella un nome con il modello degli episodi è un episodio, uno con il modello dei film è un film; ogni altro, o uno con dentro `S01E02`, compare in *Nomi non capiti* delle serie. Un film che c'è già quando Wayfinderr parte non si tocca. Uno messo nella cartella dei rip si prende ancora, come prima.

**Nel Piano.** Un film senza .torrent ha **Fallo da un WEB-DL** nel suo menu …: spariscono i .torrent, il rip e il merge, e il film aspetta il suo file (**Fallo da un disco** torna indietro). Non è obbligatorio: quando arriva il WEB-DL di un film del Piano, il film si segna da solo, a meno che abbia già un .torrent. Da lì tre passi: **Arrivato**, **Caricamento** e **Sul tracker**; è tra i *Fatti* quando il tuo caricamento è sul tracker, come gli altri. Un film che non è nel Piano va avanti lo stesso.

**Nome e file devono essere d'accordo.** Niente in un file dice che è un WEB-DL, ma un disco lascia i suoi segni: scritto da MakeMKV, TrueHD, DTS, PCM, sottotitoli PGS o VobSub, video MPEG-2 o VC-1, un video sopra i 25 Mb/s (60 in 2160p). Un file con il nome da WEB-DL e uno di questi segni aspetta te, e dice quali: **Carica** se è davvero un WEB-DL, **È un rip** per farlo andare avanti come gli altri.

![Un film con il nome da WEB-DL e i segni di un disco](../img/screenshot/it/upload-web-film-dark.png)

Un servizio che non è nella tabella vale come WEB-DL solo quando il file non ha segni di un disco; poi il servizio si chiede nella finestra del nome. Un secondo WEB-DL di un film che c'è già si ferma in pausa.

**Quando un film è pronto**, come dicono le impostazioni: **Carica sui server** (su quello con più spazio libero), **Pubblica in locale** ([Pubblicazione locale](#pubblicazione-locale); se non riesce il film aspetta, con il motivo) o **Aspetta me** (*Aspetta te* in **Caricamenti** e nel Piano, finché non scegli **Carica** o **Pubblica in locale…**). Un server che salta i file senza audio o sottotitoli italiani lo salta come gli altri. Da solo non viene tenuto per un merge; *Tieni ogni file nuovo* e una coppia pianificata lo tengono ancora.

**Il nome di release** viene dal suo modello, per esempio `Il.Faro.Spento.2021.1080p.AMZN.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`: titolo e anno da TMDB, la versione del film del Piano, il servizio dalla tabella, il resto letto dal file. Come per le serie non viene chiesto quando non manca niente, su un server con la pubblicazione dopo ogni caricamento e per una pubblicazione in locale.

![Il servizio di un film WEB-DL, chiesto con il nome di release](../img/screenshot/it/release-web-film-dark.png)

**Impostazioni** → *Film WEB-DL* (amministratori) ha il nome dei file, con un riquadro per provarne uno, i servizi (la stessa tabella delle serie), il nome di release e cosa fa un film quando è pronto.

![Le impostazioni dei film WEB-DL](../img/screenshot/it/settings-films-dark.png)

### Due versioni unite per il Dolby Vision 8.1

Alcuni servizi danno un episodio o un film due volte: un file con Dolby Vision, che su uno schermo che non lo ha si vede male (profilo 5), e uno in HDR10 o HDR10+. Wayfinderr può aspettarli tutti e due e farne fare uno solo a [Dyadrr](#merge-con-dyadrr), senza ricodificare: il video, l'audio e i sottotitoli del file HDR10 con il Dolby Vision dell'altro, come profilo 8.1. Si vede in Dolby Vision dove c'è, in HDR10 o HDR10+ altrove.

Serve Dyadrr acceso (`MERGE_ENABLED` e il suo servizio), dalla versione 0.42.0. È spento finché non lo scegli:

- **una serie**: **Unisci per il Dolby Vision 8.1** quando la aggiungi, o … → **Cambia come parte…**; lì ogni stagione può fare diversamente;
- **un film del Piano** senza .torrent: … → **Unisci due WEB-DL per il DV 8.1**. Vale anche come fatto da un WEB-DL.

**I nomi.** I due file hanno il nome del modello, con qualcosa dopo il servizio che li distingue: `La Costa Lunga_S02E03_Il molo.Netflix_1.mkv` e `…Netflix_2.mkv`. Quale dei due è quale si legge dal video, e possono arrivare in qualunque ordine. Il file unito sta accanto a quello HDR10, `… - DV 8.1.mkv`, e va avanti come farebbe un file solo: da solo o nel pack di stagione, con un nome di release che ha tutti e due (`…2160p.NF.WEB-DL.DV.HDR10.DDP5.1…`).

**Finché non sono uniti non parte niente.** Un episodio con uno solo dei due *Aspetta l'altra versione*; con tutti e due è *In unione*, uno alla volta: a quale passo dei sette, a che punto, da quanto tempo Dyadrr ci lavora, e **Il suo log**, che apre i [Log](#log) solo su quel lavoro. Un film lo mostra nel Piano, come un passo a sé, e nel suo caricamento. Un file che ha già tutti e due (profilo 8 con HDR10) va avanti senza aspettare.

![Una stagione con le versioni unite per il Dolby Vision 8.1: alcune unite, una in lavorazione, una che aspetta, una che non si è potuta unire](../img/screenshot/it/publish-plan-series-dv-dark.png)

![Un film con le due versioni in unione](../img/screenshot/it/publish-plan-dv-dark.png)

**Quando è finita**, unita o no, **Il suo report** apre quello che Dyadrr ha misurato: i cambi di scena confrontati, i fotogrammi, le bande nere, la luminosità e le verifiche del file. Resta nello [storico dei report](#merge-con-dyadrr).

![Il report di due versioni unite per il Dolby Vision 8.1](../img/screenshot/it/merge-report-dovi-dark.png)

**Quando non si possono unire** (un altro montaggio, altre bande nere, fotogrammi che non corrispondono) l'episodio è *Non unito* e dice perché. Allora:

- **Vai avanti senza DV 8.1** manda il file HDR10 da solo, o l'unico che c'è. Per un film è **Caricalo senza DV 8.1**, sul file che scegli; l'altro resta fuori;
- **Riprova a unire**, per esempio dopo un aggiornamento di Dyadrr;
- oppure metti nella cartella un altro file, al posto di quello che non andava.

Alcuni file uniti hanno un avviso da guardare: un Dolby Vision che ha solo la luminosità delle scene aggiunge poco all'HDR10; uno con una luminosità lontana da quella del video va confrontato sul televisore con l'originale.

**I due file restano** accanto a quello unito. Con `DELETE_AFTER_UPLOAD` si cancellano insieme a lui, quando è sul server; dopo una pubblicazione locale restano.

**Un WEB-DL in Dolby Vision profilo 5, senza l'unione accesa**, non parte da solo: dove il Dolby Vision non c'è ha i colori sbagliati, quindi Wayfinderr si ferma e chiede che cosa farne.

- **Aspetta la versione HDR10** accende l'unione e il file aspetta l'altro. Se quello HDR10 è già in attesa qui, l'unione parte subito. Un film che non è nel Piano ci viene messo;
- **Pubblica così com'è** lo manda dove dicono le impostazioni, come gli altri.

Di un film si chiede nel suo caricamento e nel Piano. Di una serie si chiede nel Piano, una volta per stagione: la risposta vale anche per gli episodi dopo, e si cambia da … → **Cambia come parte…**. Fino alla risposta aspettano gli episodi in profilo 5, la loro versione HDR10 se arriva intanto, e il pack della stagione; gli altri vanno avanti. Di un episodio che ha tutte e due le versioni, **Pubblica così com'è** manda quella HDR10. Senza Dyadrr, o per un film che non è stato trovato su TMDB, si può solo pubblicare così com'è, e c'è scritto perché.

![Un film in Dolby Vision profilo 5, con le due risposte](../img/screenshot/it/upload-dv5-dark.png)

![Una stagione con tre episodi in Dolby Vision profilo 5: si chiede una volta sola](../img/screenshot/it/publish-plan-series-dv5-dark.png)

### Il Dolby Vision di un WEB-DL in un disco

Un UHD da disco spesso è solo in HDR10, mentre il WEB-DL dello stesso film ha il Dolby Vision. [Dyadrr](#merge-con-dyadrr) può tenere il video e le tracce del disco e metterci il Dolby Vision del WEB-DL, senza ricodificare. Il WEB-DL dev'essere in Dolby Vision profilo 5 o 8, il file del disco in HDR10 o HDR10+.

**Spesso non si può fare.** Se il WEB-DL ha altre bande nere o un altro montaggio, Dyadrr rifiuta i due file: conviene saperlo prima di scaricare il secondo. Nessuno può dirlo prima, quindi Wayfinderr non lo fa mai di sua iniziativa. Si chiede in due modi:

- **nella pagina Merge**: **Dolby Vision da un WEB-DL…**, poi si scelgono il video da tenere e il file da cui prendere il Dolby Vision;
- **su un film del Piano**: … → **Prendi il Dolby Vision da un WEB-DL**. Il file del disco, appena arriva, aspetta; quando nella cartella dei WEB-DL c'è anche quello con il Dolby Vision, i due si uniscono da soli. Vale anche al contrario, se arriva prima il WEB-DL. Vale una sola scelta: due WEB-DL, oppure un disco e un WEB-DL.

![La scelta dei due file](../img/screenshot/it/merge-disc-dv-pick-dark.png)

![Nel Piano: un film che aspetta il WEB-DL, uno in unione, uno rifiutato](../img/screenshot/it/publish-plan-disc-dv-dark.png)

**Le cartelle.** I due file restano dove sono (`rip` e `webdl`) e si leggono soltanto. Solo il file unito è nuovo: sta nella cartella dei film uniti (`merge`), con il nome del film e ` - DV 8.1`. Da lì segue la strada di un [file unito](#merge-con-dyadrr): aspetta te o parte da solo, come dicono le impostazioni del merge, che decidono anche se dopo l'unione i due file si tengono o si cancellano. Un file già su un server o pubblicato in locale resta com'è.

**Il nome** della pubblicazione dice sempre `HYBRID`, perché il Dolby Vision non è del disco. La versione del film è quella del file del disco.

**Se serve anche l'audio italiano**, prima si fa il merge, poi si mette il Dolby Vision nel file unito. Con un film del Piano succede da solo: il file senza italiano aspetta il suo merge, e quello unito aspetta il WEB-DL.

**Quando Dyadrr li rifiuta**, la scheda *Rifiutata* della pagina Merge e il film nel Piano dicono perché, con il report. I due file restano com'erano: **Riprova a unire**, oppure metti un altro WEB-DL nella cartella (un film del Piano lo prova da solo), oppure carica il file del disco così com'è. Togliendo l'opzione dal film, il file del disco che aspettava va avanti.

![Due file rifiutati, nella pagina Merge](../img/screenshot/it/merge-disc-dv-refused-dark.png)

Se il WEB-DL viene da un altro master, Dyadrr unisce lo stesso e lascia un avviso sulla luminosità: confronta il file sul televisore con l'originale.

![Un'unione in corso, nella pagina Merge](../img/screenshot/it/merge-disc-dv-dark.png)

### Le serie nel Piano

La metà **Serie** del Piano (l'interruttore in alto) segue le serie che pubblichi da WEB-DL, un episodio alla volta o una stagione alla volta. I file arrivano da soli, da un tuo programma, in una cartella separata (**Episodi WEB-DL**, [Cartelle](#cartelle)); Wayfinderr li riconosce dal nome, li rinomina e li manda.

![Le serie del Piano: una serie trovata nella cartella, gli episodi delle stagioni e un pack che ne aspetta due](../img/screenshot/it/publish-plan-series-dark.png)

**Il nome dei file.** `{serie}_{SxxExx}_{episodio}.{servizio}`, per esempio `La Costa Lunga_S02E03_Il molo.Netflix.mkv`. Si cambia in **Impostazioni** → *Serie*, dove **Provalo con un nome di file** mostra come viene letto un nome prima di salvare. La tabella lì accanto dà a ogni servizio il suo tag (`Netflix = NF`). Un titolo in cui i caratteri vietati nei nomi dei file sono scritti `_` si trova lo stesso (`Squadra F_A_R_O_`). Un file dal nome che non si capisce compare in **Nomi non capiti**, e si rilegge quando cambia il modello.

**Aggiungere una serie.** Un file di una serie che non è nel Piano non si tocca: la serie compare in **Trovate nella cartella dei WEB-DL**, con **Aggiungi al Piano…** e **Ignora** (i suoi file non si vedono più, qualunque cosa arrivi, finché non premi **Non ignorare più** nelle impostazioni). **Aggiungi serie…** ne aggiunge una prima che arrivino i suoi episodi. La serie si trova su TMDB dal titolo; quando più serie hanno lo stesso la scegli tu, e la scelta resta per i file successivi. Gli episodi già nella cartella partono appena la aggiungi (con i pack di stagione, quando la stagione è completa). Un file si prende quando non cambia da 30 secondi (fino a un minuto e mezzo per quelli arrivati a Wayfinderr spento).

![Aggiungere una serie al Piano](../img/screenshot/it/publish-plan-series-add-dark.png)

**Uno per uno o in pack.** Con *Episodi singoli* ogni episodio parte appena è pronto; un *Pack di stagione* aspetta tutti gli episodi della stagione e li manda insieme, come una sola release. Le impostazioni hanno la scelta predefinita (*Episodi singoli*), ogni serie può fare diversamente e ogni sua stagione anche: … sulla scheda → **Cambia come parte…**

![Come parte una serie, e una sua stagione](../img/screenshot/it/publish-plan-series-change-dark.png)

**Il pack di stagione** si fa quando nella cartella ci sono tutti gli episodi che TMDB dà alla stagione, anche quelli non ancora usciti. Fino ad allora la scheda dice quali aspetta, e **Passa agli episodi singoli** manda subito quelli già arrivati: niente cambia da solo. Da lì in poi:

- è un solo caricamento, con i suoi file elencati nella sua pagina: vanno uno dopo l'altro nella cartella del pack, e nessun file si cancella (`DELETE_AFTER_UPLOAD`) prima che siano tutti sul server. Se lo fermi a metà, quello che era già arrivato si toglie dal server;
- se un episodio non ha audio o sottotitoli italiani si salta tutto il pack, che dice quale. Metti nella cartella un file nuovo di quell'episodio e il pack si rifà;
- il nome ha solo la stagione, `La.Costa.Lunga.S02.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`, e ogni file il suo con l'episodio. Quando gli episodi non sono tutti uguali (uno in 720p, uno con un altro audio) il nome si chiede, con quello che cambia;
- gli serve un comando del tracker tutto suo, **Comando del tracker per i pack di stagione**, nel server e nel client della pubblicazione locale: `{path}` è la cartella. Con Unit3Dup è `-f {path}`; il suo `-u` caricherebbe uno per uno i file della cartella. Senza, il pack viene solo rinominato. [Con ITTUP](#con-ittup) non c'è niente da impostare.

Una stagione di cui alcuni episodi sono già partiti da soli va avanti così, e non può diventare un pack. Gli speciali (stagione 0) vanno uno per uno, se per loro non dici altro. Un pack non si può trattenere per un merge.

![Il caricamento di un pack di stagione](../img/screenshot/it/upload-pack-dark.png)

**Quando un episodio o un pack è pronto.** Ogni file si legge come gli altri: senza audio o sottotitoli italiani si salta, e la scheda lo dice. Poi, come dicono le impostazioni o come scegli per la serie (il … della sua scheda):

- **Carica sui server**: nella coda dei caricamenti, sul server con più spazio libero;
- **Pubblica in locale**: nella cartella di pubblicazione del client su questa macchina ([Pubblicazione locale](#pubblicazione-locale)); via SSH al client serve la sua *cartella dei WEB-DL*, nella pagina **Client**. Se non riesce l'episodio aspetta, con il motivo;
- **Aspetta me**: resta in attesa (*Aspetta te* in **Caricamenti** e nel Piano) finché non premi **Carica** (**Carica il pack**) o lo pubblichi in locale.

**Il nome di release** viene dal suo modello, per esempio `La.Costa.Lunga.S02E03.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`: il servizio dalla tabella, il resto letto dal file. Su un server con la release dopo ogni caricamento, e per la pubblicazione locale, il nome non si chiede: il comando del tracker parte subito. Quando manca qualcosa (un servizio che non è in tabella, un file con una traccia illeggibile) si chiede, come per i film. Per guardare prima ogni nome scegli *Aspetta me*, o lascia spenta quell'opzione del server.

**I quadratini** sono gli episodi della stagione su TMDB, colorati secondo il loro stato; la legenda ha quelli presenti. Con un clic mostrano il titolo, il file, perché l'episodio si è fermato e il suo caricamento. Un secondo file di un episodio già in viaggio resta in attesa, non si carica mai due volte. Un file caricato si cancella con `DELETE_AFTER_UPLOAD`, come i film.

**Impostazioni** → *Serie* (amministratori) ha la cartella, il nome dei file, i servizi, il nome di release, come partono gli episodi (uno per uno o in pack), cosa fanno quando sono pronti e le serie ignorate.

![Le impostazioni delle serie](../img/screenshot/it/settings-series-dark.png)

### Webhook del Piano

Wayfinderr può chiamare un tuo indirizzo ogni volta che un film entra nel piano, a mano o in blocco dai *Mancanti*: per tenere allineata un'altra lista o per ricevere una notifica (ntfy, Gotify, Home Assistant…). L'import da bookrr non chiama niente. Si imposta in **Impostazioni** → *Webhook* (amministratori), o nel compose ([Configurazione](configuration.md#pubblicazione)): l'indirizzo, il metodo, le intestazioni (una `Nome: valore` per riga, trattate come una chiave) e il corpo. **Prova** salva e la chiama con un film di fantasia.

![Il webhook del piano nelle impostazioni](../img/screenshot/it/publish-settings-webhook-dark.png)

I segnaposto `{{event}}` (`plan.added`), `{{tmdb_id}}`, `{{imdb_id}}` (`tt0123456`), `{{title}}`, `{{original_title}}`, `{{year}}`, `{{release_date}}`, `{{status}}`, `{{source}}` (la saga o la lista da cui arriva) e `{{note}}` si riempiono nell'indirizzo (codificati per l'URL), nelle intestazioni e nel corpo. Un corpo che comincia con `{` o `[` è un JSON: dentro una stringa il valore viene escapato, fuori diventa un valore JSON (un numero, un testo tra virgolette, `null` se non si conosce). Ogni altro corpo è testo semplice. Un corpo vuoto manda tutti i valori in JSON. Per esempio, per aggiungere il film a un'altra lista come da fare:

```
POST https://list.example.org/api/entries
Authorization: Bearer il-tuo-token

{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}
```

Una chiamata per film, una dopo l'altra, dopo che il film è salvato: un webhook lento o giù non blocca mai il piano. Senza risposta in 10 secondi, o con un 5xx o un 429, si prova un'altra volta; l'esito va nel log del backend con l'host, mai con le intestazioni. Anche **Prova** va nel log (`event: test`). Quando il servizio rifiuta una chiamata, il log e il messaggio di **Prova** mostrano l'inizio della sua risposta, che di solito dice il perché: con **Prova** un 4xx può voler dire solo che il servizio non conosce il film inventato.

### ListO

ListO è una lista di film e serie, una per utente, dove ogni voce ha il suo stato e i dettagli della sua release. Wayfinderr può tenere la tua lista allineata al Piano: quello che aggiungi ha la sua voce, e la voce lo segue fino al tracker.

Un amministratore scrive l'indirizzo di ListO in **Impostazioni** → *ListO* (o `LISTO_URL` nel compose). Poi ogni utente collega la sua lista: entra su ListO, crea un token in *Token API* e incollalo nel menu dell'account (il tuo nome utente, in fondo alla barra laterale) → **ListO** → **Collega**. Wayfinderr chiede a ListO di chi è il token prima di salvarlo, e non lo mostra mai più.

![L'indirizzo di ListO nelle impostazioni](../img/screenshot/it/settings-listo-dark.png)

![ListO nel menu dell'account: la lista collegata, con le sue voci](../img/screenshot/it/account-listo-dark.png)

Un film o una serie va nella lista di **chi l'ha aggiunto** al Piano, a mano o da Mancanti, uno o molti alla volta; l'import da bookrr non manda niente. Una voce già nella tua lista viene presa com'è, mai raddoppiata.

| In Wayfinderr | Stato su ListO |
| --- | --- |
| Film da fare, senza niente sul server | `todo` |
| Film in corso o scaricato, fino al suo caricamento | `wip` |
| Film caricato su un server, non ancora sul tracker | `ready` |
| Film fatto: la tua release è sul tracker | `done` |
| Film lasciato perdere o tolto dal Piano | la sua voce resta com'è |
| Serie aggiunta, ancora nessun episodio qui | `todo` (la serie) |
| Serie con episodi | `wip` (la serie); non diventa mai `done` da sola |
| Episodio, o pack di stagione: qui, in lavorazione o in attesa di te | `wip`, in una voce sua |
| Episodio, o pack di stagione: caricato, non ancora pubblicato | `ready` |
| Episodio, o pack di stagione: pubblicato | `done` |

I dettagli si riempiono man mano che si conoscono, e solo quelli: ciò che Wayfinderr non sa non svuota mai quello che hai scritto.

| Campo su ListO | Da dove | Valori |
| --- | --- | --- |
| Risoluzione | Il tracker, il file, i nomi | `480p`, `576p`, `720p`, `1080p`, `2160p` |
| Gamma dinamica | Il file, i nomi (un `HDR` da solo è `hdr10`; se il nome tace resta vuota finché il file non è letto) | `sdr`, `hdr10`, `hdr10plus`, `hlg`, `dv`, `dv_hdr10`, `dv_hdr10plus` |
| Sorgente | Il tipo sul tracker, come è fatto il film (il rip di un disco è un remux, un file che arriva pronto un WEB-DL), i nomi; un encode o un WEBRip lì non ha un valore | `webdl`, `remux` |
| Codec video | I nomi, altrimenti il file, scritto come fa la sorgente (`hevc` per un remux, `h265` per un WEB-DL) | `avc`, `h264`, `x264`, `hevc`, `h265`, `x265`, `av1`, `vp9`, `vc1`, `mpeg2` |

Per un merge i dettagli sono quelli del video, mai del file che dà l'audio italiano.

- Si manda solo ciò che è cambiato, pochi secondi dopo il cambio e mai mentre aspetti: un ListO lento o giù non blocca niente. Ciò che non è andato si riprova ogni 15 minuti, e la finestra dice il perché.
- Quello che cambi a mano su ListO resta, finché quello stesso campo non cambia in Wayfinderr. Una voce che cancelli lì torna solo quando il suo film va avanti.
- **Manda tutto il Piano** rimanda tutto, anche sopra a ciò che hai cambiato a mano. I film e le serie che non si sa chi ha aggiunto (quelli nel Piano da prima di questa versione, o da bookrr) diventano tuoi: con più utenti, lo preme chi deve averli.
- **Scollega** dimentica il token; le voci restano su ListO.
- Se un amministratore cambia l'indirizzo, ogni utente si collega di nuovo: un token non va mai a un indirizzo che il suo utente non ha visto.
- Su ListO chi è entrato può leggere le liste di tutti.

Se il [Webhook del Piano](#webhook-del-piano) chiama già ListO, svuota il suo indirizzo: con tutti e due, il secondo trova la voce già lì.

## Impostazioni

**Impostazioni** nella barra laterale raccoglie le impostazioni di ogni parte di Wayfinderr, una scheda ciascuna: **Pubblicazione** (tracker, MDBList, Prowlarr, il controllo notturno e l'import da bookrr), **Serie** ([i loro nomi e cosa fanno](#le-serie-nel-piano)), **Webhook** (il [Webhook del Piano](#webhook-del-piano)) e **ListO** ([il suo indirizzo](#listo)), per gli amministratori e con il modulo della pubblicazione acceso; **Merge** (le [scelte del merge](#merge-con-dyadrr)) con il merge acceso; **Rip** (le [esclusioni](#rip-automatico) e, per gli amministratori, la chiave di TMDB e su Windows quella di MakeMKV) con i rip accesi; **Pubblicazione locale** ([dove vanno i film e ITTUP](#con-ittup)), **Cartelle** e **Compose** ([qui sotto](#cartelle)) per gli amministratori. Le pagine dei moduli non hanno un pulsante delle impostazioni: quando qualcosa va impostato perché un modulo funzioni, la sua scheda e **Impostazioni** nella barra laterale hanno un pallino rosso, e la pagina porta alla scheda. Una scheda si apre anche da un link (`/settings?tab=webhook`). **Accesso** resta una pagina a sé, con un pulsante in cima alle Impostazioni per gli amministratori. Ogni scheda ha **Salva** e **Annulla le modifiche**; un'impostazione data nel compose vince e lì è bloccata.

![La pagina Impostazioni, sulla scheda Rip](../img/screenshot/it/settings-rips-dark.png)

### Cartelle

**Impostazioni** → *Cartelle* (amministratori) dice dove si trova ogni cartella, dentro quella montata come `/data` (`DATA_DIR`, [Configurazione](configuration.md#docker-compose)):

| Cartella | Predefinita | Cosa contiene |
|---|---|---|
| **Download** | `downloads` | I full disc e gli archivi RAR, dal client torrent |
| **Rip** | `rip` | La cartella osservata: gli `.mkv` fatti dai dischi |
| **WEB-DL** | `webdl` | I [film](#i-film-da-un-web-dl) che arrivano come WEB-DL e gli episodi delle [serie del Piano](#le-serie-nel-piano). Due versioni unite per il Dolby Vision 8.1 restano qui, e ci sta anche il file unito |
| **Film uniti** | `merge` | I film che unisce Dyadrr, e i suoi file temporanei mentre lavora. I due file di una coppia restano dove sono. Ci va anche un disco unito al [Dolby Vision di un WEB-DL](#il-dolby-vision-di-un-web-dl-in-un-disco) |
| **Seeding** | `seeding` | I film pubblicati su questa macchina, dove sono in seeding |

Devono stare sullo stesso disco, nessuna dentro un'altra. Una cartella può essere più in fondo (`media/rip`), e se manca viene creata. Cambiare una cartella non sposta i file: prima rinominala sul disco, poi qui. I caricamenti, i rip e le coppie la seguono; un file rimasto nella cartella di prima resta lì e si legge da lì. Non si cambia niente mentre è in corso un rip, un merge o un caricamento. Con un'altra cartella dei download, i dischi che ci sono già si elencano ma non si rippano, come la prima volta.

Nei download Wayfinderr non scrive, non sposta e non cancella mai niente. Nella cartella del seeding sposta solo i file che [pubblica qui con ITTUP](#con-ittup); quello che c'è già resta, a meno che tu non confermi di sostituire una pubblicazione con lo stesso nome.

Il client di download di una [pubblicazione locale via SSH](#via-ssh) ha i suoi percorsi, come li vede la sua macchina: se rinomini la cartella osservata o quella dei WEB-DL, cambiali anche lì.

Con un compose di prima della 0.93.0, che monta ogni cartella per conto suo, la pagina le mostra soltanto, e i film uniti vanno con i rip. Dopo il passaggio a `DATA_DIR` chiede di confermarle, e fino ad allora è tutto fermo ([Installazione](installation.md#una-cartella-per-tutto)).

![Le cartelle, dentro quella montata per tutto](../img/screenshot/it/settings-folders-dark.png)

### Variabili del compose

**Impostazioni** → *Compose* (amministratori) elenca le variabili che si impostano solo nel `.env` o nel compose ([Configurazione](configuration.md#backend)), con il valore in uso. Accanto a ognuna c'è *Dal compose* o *Predefinita*: una variabile a cui il compose dà il valore predefinito conta come *Predefinita*. Se un valore non si capisce (`RIP_ENABLED=True`: solo `true` accende), la riga lo dice e mostra quello in uso.

È in sola lettura: le variabili si cambiano nel `.env`, poi si ricrea il backend (`docker compose up -d`). Chiavi e codici non si vedono mai, solo se sono impostati. Le variabili che si possono impostare anche dall'interfaccia sono nella loro scheda, o in **Accesso**.

![Le variabili del compose, con il valore e da dove viene](../img/screenshot/it/settings-compose-dark.png)

## Log

Cosa hanno fatto Wayfinderr e Dyadrr, tenuto su disco nel volume dei dati (`/app/data/logs`, un file al giorno): il backend, il runner di Dyadrr, e ogni analisi, merge e unione per il Dolby Vision 8.1, fase per fase: ogni fase compare quando comincia, mentre Dyadrr lavora, con quanto è durata quella prima (al livello `debug`, anche a che punto è). Filtra per sorgente, livello, testo e giorno, e scarica quello che vedi. La pagina di una coppia mostra le sue righe. Con il merge acceso, il backend dice anche all'avvio se la cartella di pubblicazione delle pubblicazioni locali è montata e quanti film pubblicati in locale ci trova, e perché un film pubblicato in locale resta fuori da **In coppia…** (vedi [Problemi comuni](troubleshooting.md#pulizia-dei-torrent-e-pubblicazione)). La **Prova** di un client o di un server va nel log, riuscita o fallita e a quale passo; così anche quello che l'interfaccia rifiuta con un errore (una lista MDBList che non si legge, un disco completo che Prowlarr non dà, una pubblicazione che non si può fare, un caricamento che non si riabbina al suo torrent), un client che smette di rispondere al piano (una volta, e di nuovo quando risponde), e per l'accesso una chiave API rifiutata, troppi tentativi di accesso, una richiesta da un altro sito e un accesso OIDC non concluso. Mai una password, una chiave, un token o la query di un indirizzo.

Ogni modifica alle impostazioni lascia una riga `info` con l'utente che l'ha fatta e cosa è cambiato (`changes`): aggiungere, modificare o togliere un client o un server (`Client changed`, `Server added`…), e salvare **Impostazioni** → *Pubblicazione*, *Webhook*, *Merge* e *Rip* (`Publishing settings changed`, `Merge settings changed`, `Rip exclusions changed`). Solo i campi cambiati, ognuno con il valore nuovo; una lista mostra cosa è stato aggiunto e tolto. Una password, una chiave, un token, il comando del tracker, le intestazioni e il corpo del webhook mostrano solo `set`, `changed` o `removed`; l'indirizzo del webhook mostra solo l'host. Un salvataggio che non cambia niente non scrive niente.

Per quanto tempo si tengono: `LOG_RETENTION_DAYS` e `LOG_MAX_SIZE_MB` ([Configurazione](configuration.md#log)).

## Aspetto

Il pulsante sole/luna in fondo alla barra laterale passa dal tema scuro a quello chiaro; il pulsante della tavolozza sceglie uno di cinque colori d'accento (viola, rosso, blu, verde, ambra), usato anche per l'icona della scheda del browser. Tutti e due restano in questo browser.

![Dashboard, tema chiaro](../img/screenshot/it/dashboard-light.png)
