# ITTUP (https://pypi.org/project/ittup/) plus the Wayfinderr runner: a service that runs the
# uploads to the tracker the Wayfinderr backend writes in the shared work folder (issue #285).
# ITTUP is the package as published, unchanged. Pinned: the backend reads what it prints
# (backend/src/services/release/output.ts); bump it on purpose
FROM python:3.13-slim-trixie

ARG ITTUP_VERSION=1.14.0

# ffmpeg for the screenshots (ITTUP wants 5.1 or later, here 7.1), MediaInfo for the description,
# tini so that what ITTUP starts is never left behind
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg mediainfo libmediainfo0v5 tini \
  && rm -rf /var/lib/apt/lists/* \
  && pip install --no-cache-dir "ittup==${ITTUP_VERSION}"

COPY runner.py /opt/wayfinderr/runner.py

# Its configuration, with the keys, and its .torrent archive: a volume of its own, which the
# backend mounts at the same path. Never in /data
ENV HOME=/ittup PYTHONUNBUFFERED=1
VOLUME /ittup

ENTRYPOINT ["/usr/bin/tini", "--", "python3", "/opt/wayfinderr/runner.py"]
