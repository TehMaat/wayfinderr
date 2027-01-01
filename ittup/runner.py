#!/usr/bin/env python3
"""
Wayfinderr runner: runs ITTUP on the files the Wayfinderr backend releases on this machine, one at
a time. The two talk through the work folder both containers see (the other side is
backend/src/services/release/ittup.ts):

  <id>.job          written by the backend: {"action": "file" | "pack", "path": "seeding/Name/Name.mkv"},
                    the path relative to the data folder
  <id>.run          the job, once claimed
  <id>.done         the job, once over
  <id>.log          what ITTUP prints, as it runs; its last line is the exit marker with the code
  <id>.answer.<n>   written by the backend: a line for ITTUP's question, in order of name
  <id>.cancel       written by the backend: stop the job
  runner.alive      {"at": epoch seconds, "ittup": version}, rewritten every few seconds

ITTUP is the published program, run as anyone would: it takes its screenshots, makes the .torrent,
uploads it and adds it to qBittorrent by itself. Its keys are in its own configuration ($HOME), never
in the work folder: should it print one, it is taken out before the log is written.
"""
import json
import os
import re
import selectors
import signal
import subprocess
import sys
import time
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from urllib.parse import quote

DATA_DIR = Path(os.environ.get("WAYFINDERR_DATA_DIR", "/data"))
WORK_DIR = Path(os.environ.get("WAYFINDERR_ITTUP_DIR") or DATA_DIR / ".wayfinderr" / "ittup")
CONFIG = Path(os.environ.get("HOME", "/ittup")) / "ittup_config" / "ittup.json"
COMMAND = os.environ.get("WAYFINDERR_ITTUP", "ittup")
POLL_SECONDS = float(os.environ.get("WAYFINDERR_POLL_SECONDS", "1"))

EXIT_MARKER = "__WAYFINDERR_EXIT__"  # as in output.ts
ALIVE_EVERY = 5.0
QUIET_SECONDS = 0.3  # without new output for this long, what was kept back is written
STOP_GRACE = 10.0
FLAGS = {"file": "-u", "pack": "-f"}

SECRET_NAMES = re.compile(r"KEY|PASS|PID|SECRET|CLIENT_ID|TOKEN", re.I)
NOT_SECRETS = {"no_key", "no_pass", "no_pid", "pass"}
# The key of the user in the addresses of a tracker, which is in no configuration
ADDRESS_KEYS = [rb"(?<=/announce/)[\w-]{8,}", rb"(?<=/download/)\d+\.[\w-]{8,}", rb"(?<=api_token=)[\w%-]{8,}"]
LONGEST_ADDRESS_KEY = 160

stopping = False


def log(*words):
    print(*words, flush=True)


def write_atomic(path, text):
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text)
    temp.replace(path)


def ittup_version():
    try:
        return version("ittup")
    except PackageNotFoundError:
        return ""


def alive(state={"at": 0.0}):
    now = time.time()
    if now - state["at"] < ALIVE_EVERY:
        return
    state["at"] = now
    write_atomic(WORK_DIR / "runner.alive", json.dumps({"at": int(now), "ittup": ittup_version()}))


def read_secrets():
    """The keys and the passwords of ITTUP's configuration, the longest first."""
    try:
        config = json.loads(CONFIG.read_text())
    except (OSError, ValueError):
        return []
    found = set()
    for section in config.values() if isinstance(config, dict) else []:
        for name, value in section.items() if isinstance(section, dict) else []:
            if SECRET_NAMES.search(name) and isinstance(value, str) and len(value) >= 4 and value.lower() not in NOT_SECRETS:
                found.update((value, quote(value, safe="")))
    return sorted((value.encode() for value in found), key=len, reverse=True)


class CleanLog:
    """Writes the output without the keys, also when one comes in two pieces or wrapped on two lines."""

    def __init__(self, path, secrets):
        self.file = open(path, "ab", buffering=0)
        self.pending = b""
        self.keep = 2 * max([LONGEST_ADDRESS_KEY, *map(len, secrets)])
        wrapped = [rb"(?:\r?\n)?".join(re.escape(bytes([c])) for c in secret) for secret in secrets]
        self.pattern = re.compile(b"|".join([*wrapped, *ADDRESS_KEYS]))

    def clean(self, data, more):
        # One that reaches the end may go on in the next piece: left for then
        return self.pattern.sub(lambda m: m[0] if more and m.end() == len(data) else b"[redacted]", data)

    def write(self, data):
        self.pending = self.clean(self.pending + data, more=True)
        if len(self.pending) > self.keep:
            self.file.write(self.pending[:-self.keep])
            self.pending = self.pending[-self.keep:]

    def flush(self):
        if self.pending:
            self.file.write(self.clean(self.pending, more=False))
            self.pending = b""

    def end(self, code):
        self.flush()
        self.file.write(f"{EXIT_MARKER} {code}\n".encode())
        self.file.close()


def target_of(job):
    """ITTUP's arguments for a job, or an error for the log."""
    flag = FLAGS.get(job.get("action"))
    relative = job.get("path")
    if not flag or not isinstance(relative, str) or not relative:
        return None, "Invalid job"
    target = DATA_DIR / relative
    if Path(relative).is_absolute() or ".." in Path(relative).parts:
        return None, f"Invalid path: {relative}"
    if not (target.is_dir() if flag == "-f" else target.is_file()):
        return None, f"Path not found: {target}"
    return [flag, str(target)], None


def send_signal(process, number):
    """To ITTUP and to what it started (ffmpeg), as Ctrl-C does in a terminal."""
    try:
        os.killpg(process.pid, number)
    except ProcessLookupError:
        pass


def answer(process, job_id):
    for path in sorted(WORK_DIR.glob(f"{job_id}.answer.*")):
        if path.suffix == ".tmp":
            continue
        line = path.read_text().replace("\r", " ").replace("\n", " ").strip()
        path.unlink(missing_ok=True)
        try:
            process.stdin.write((line + "\n").encode())
            process.stdin.flush()
        except OSError:
            return


def run_job(job_id):
    running = WORK_DIR / f"{job_id}.run"
    out = CleanLog(WORK_DIR / f"{job_id}.log", read_secrets())

    def finish(code):
        out.end(code)
        running.replace(WORK_DIR / f"{job_id}.done")
        log(f"Job {job_id}: done (exit code {code})")

    cancel = WORK_DIR / f"{job_id}.cancel"
    try:
        job = json.loads(running.read_text())
        arguments, error = target_of(job) if isinstance(job, dict) else (None, "Invalid job")
    except (OSError, ValueError):
        arguments, error = None, "Invalid job"
    if error:
        out.write(f"{error}\n".encode())
        return finish(2)
    if cancel.exists():
        return finish(130)

    log(f"Job {job_id}: ittup {arguments[0]} {arguments[1]}")
    environment = {**os.environ, "PYTHONUNBUFFERED": "1", "NO_COLOR": "1", "COLUMNS": "160"}
    try:
        process = subprocess.Popen([COMMAND, *arguments], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   cwd=CONFIG.parent.parent, env=environment, start_new_session=True)
    except OSError as failed:
        out.write(f"{COMMAND}: {failed.strerror}\n".encode())
        return finish(127)

    os.set_blocking(process.stdout.fileno(), False)
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    asked = None  # when it was asked to stop
    ended = None  # when it ended: something it started may still hold its output
    while True:
        data = process.stdout.read() if selector.select(QUIET_SECONDS) else None
        if data:
            out.write(data)
        elif data == b"":
            break
        else:
            out.flush()
        alive()
        answer(process, job_id)
        if asked is None and (stopping or cancel.exists()):
            log(f"Job {job_id}: stopping")
            asked = time.monotonic()
            send_signal(process, signal.SIGINT)
        if asked is not None and time.monotonic() - asked > (STOP_GRACE / 2 if stopping else STOP_GRACE):
            send_signal(process, signal.SIGKILL)
        if process.poll() is not None:
            ended = ended or time.monotonic()
            if time.monotonic() - ended > 2:
                break
    selector.close()
    code = process.wait()
    finish(code if code >= 0 else 128 - code)


def written_at(path):
    """Oldest first; one the backend takes back meanwhile is left to the claim to find out."""
    try:
        return path.stat().st_mtime
    except FileNotFoundError:
        return 0.0


def stop(number, frame):
    global stopping
    stopping = True


def main():
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    # Claimed and never ended: this container was stopped meanwhile. Never started again by itself,
    # as it may have reached the tracker
    for run in WORK_DIR.glob("*.run"):
        out = CleanLog(run.with_suffix(".log"), read_secrets())
        out.write(b"\nInterrupted: the ITTUP container stopped meanwhile. It may have reached the tracker\n")
        out.end(143)
        run.replace(run.with_suffix(".done"))
    alive()
    log(f"ITTUP {ittup_version() or '(not installed)'}: waiting for jobs in {WORK_DIR}")
    while not stopping:
        alive()
        for job in sorted(WORK_DIR.glob("*.job"), key=written_at):
            if stopping:
                break
            # Claimed by renaming: a job taken back by the backend meanwhile is not run
            try:
                job.replace(job.with_suffix(".run"))
            except FileNotFoundError:
                continue
            run_job(job.stem)
        if not stopping:
            time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
