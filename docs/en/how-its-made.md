# How it's made

[Italiano](../it/how-its-made.md)

[![Full Vibe Coded](https://img.shields.io/badge/Full-Vibe%20Coded-8a2be2)](#full-vibe-coded)

## Full Vibe Coded

Wayfinderr is a **Full Vibe Coded** project: the code, the tests and the documentation are written
with an AI coding assistant (Claude Code), directed and reviewed by the maintainer. For those who
use it or contribute it means:

- read the code and try it on your own setup before trusting it with your files, and keep backups
  ([Deployment](deployment.md));
- the safety net is the tests of the backend and the frontend, and the screenshots taken from the
  real app with made-up data ([Development](development.md));
- every name in the docs and the screenshots (films, torrents, servers, trackers) is made up.

## How the work is done

- Every proposal becomes an issue, and the work starts after the maintainer's okay. The rules for
  the AI are in [`CLAUDE.md`](../../CLAUDE.md): at the top the ones shared by all the projects, from
  the [shared standard](https://github.com/TehMaat/unified-docs), below those of Wayfinderr.
- Every PR that changes Wayfinderr raises the version and describes it in the
  [CHANGELOG](../../CHANGELOG.md); on merge the `vX.Y.Z` release and the Docker images are created.
- The documentation and the screenshots change in the same PR, in English and Italian.
- Contributions follow the same rules too ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
