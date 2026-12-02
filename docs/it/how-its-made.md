# Come è fatto

[English](../en/how-its-made.md)

[![Full Vibe Coded](https://img.shields.io/badge/Full-Vibe%20Coded-8a2be2)](#full-vibe-coded)

## Full Vibe Coded

Wayfinderr è un progetto **Full Vibe Coded**: il codice, i test e la documentazione si scrivono con
un assistente AI (Claude Code), guidato e controllato dal maintainer. Per chi lo usa o contribuisce
vuol dire:

- leggi il codice e provalo sulla tua configurazione prima di affidargli i tuoi file, e tieni i
  backup ([Messa in servizio](deployment.md));
- la rete di sicurezza sono i test del backend e del frontend, e gli screenshot presi dall'app vera
  con dati inventati ([Sviluppo](development.md));
- ogni nome nelle docs e negli screenshot (film, torrent, server, tracker) è inventato.

## Come si lavora

- Ogni proposta diventa una issue, e il lavoro parte dopo l'okay del maintainer. Le regole per l'AI
  sono in [`CLAUDE.md`](../../CLAUDE.md): in cima quelle comuni a tutti i progetti, dallo
  [standard comune](https://github.com/TehMaat/unified-docs), sotto quelle di Wayfinderr.
- Ogni PR che cambia Wayfinderr alza la versione e la descrive nel
  [CHANGELOG](../../CHANGELOG.md); al merge si creano la release `vX.Y.Z` e le immagini Docker.
- Documentazione e screenshot cambiano nella stessa PR, in inglese e in italiano.
- Anche i contributi seguono le stesse regole ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
