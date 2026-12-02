# Documentazione di Wayfinderr

[English](../en/README.md)

> [!NOTE]
> **Full Vibe Coded.** Wayfinderr è scritto interamente con un assistente AI, guidato e controllato dal maintainer. [Come è fatto](how-its-made.md).

| Pagina | Cosa c'è |
|---|---|
| [Installazione](installation.md) | Docker Compose (immagini pronte o dal sorgente), avvio in locale senza Docker, primo account, primo server |
| [Configurazione](configuration.md) | Ogni variabile d'ambiente, per servizio, con il suo predefinito |
| [Guida all'uso](usage.md) | Ogni pagina e funzione: caricamenti, server, rip, pulizia dei torrent, pubblicazioni, merge, log |
| [Messa in servizio](deployment.md) | Reverse proxy e HTTPS, backup, log, aggiornamenti, sicurezza |
| [Problemi comuni](troubleshooting.md) | I problemi frequenti e cosa fare |
| [Architettura](architecture.md) | Componenti, flusso dei dati, struttura del codice, modello dei dati, sicurezza |
| [API](api.md) | Ogni endpoint HTTP ed evento WebSocket |
| [Sviluppo](development.md) | Avvio dal sorgente, controlli, screenshot, diagrammi, branch |
| [Come è fatto](how-its-made.md) | Full Vibe Coded: chi scrive cosa, e come si lavora |
| [Changelog](../../CHANGELOG.md) | Cosa è cambiato in ogni versione (in inglese) |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/workflow.it-dark.svg">
  <img src="../img/diagrams/workflow.it-light.svg" alt="Come passa un film in Wayfinderr">
</picture>

La documentazione e gli screenshot si aggiornano a ogni modifica del codice
([Sviluppo](development.md#documentazione-e-screenshot)). Ogni nome che compare (film, torrent,
server, tracker) è inventato. L'interfaccia, e quindi gli screenshot e i nomi dei pulsanti citati,
sono in inglese finché non si chiude #120.
