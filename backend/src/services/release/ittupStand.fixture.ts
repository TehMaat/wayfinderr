// A stand-in for ITTUP and the real runner of its container (ittup/runner.py), for the tests (issue #285)
import { ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

export const KEY = 'tracker-key-0123456789abcdef';
export const PID = 'pid0123456789abcdef0123456789abcd';

// It prints what ITTUP does, where output.ts looks; the name of the film says what happens to it
const PROGRAM = `#!/usr/bin/env python3
import hashlib, json, os, sys, time
home = os.environ["HOME"]
config = json.load(open(f"{home}/ittup_config/ittup.json"))
flag, target = sys.argv[1:3]
archive = f"{home}/ittup_config/torrent_archive_path"
tracker = config["tracker_config"]
name = os.path.basename(target)
print(f"[*.torrent Archive] '{archive}'")
json.dump({"args": sys.argv[1:], "home": home, "client": config["torrent_client_config"], "preferences": config["user_preferences"]}, open(f"{home}/seen.json", "w"))
if "Leaky" in name:
    key = tracker["ITT_APIKEY"]
    print("wrong key", key)
    print("wrapped", key[:9]); print(key[9:])
    sys.stdout.write("https://tracker.example.org/announce/" + tracker["ITT_PID"][:12]); sys.stdout.flush(); time.sleep(0.05)
    print(tracker["ITT_PID"][12:] + " password " + config["torrent_client_config"]["QBIT_PASS"])
    print("https://tracker.example.org/torrent/download/12.aaaabbbbccccdddd")
if "Unknown" in name:
    print("Please digit a valid TMDB ID (0=skip)->", end="")
    found = input()
    print(f"[14:02:11] 'TMDB ID'........ {found}   api.py:473")
if "Twice" in name:
    print("Press (C) to continue, (S) to SKIP.. (Q) Quit - ", end="")
    if input().lower() == "s":
        sys.exit(0)
if "Slow" in name:
    try:
        time.sleep(60)
    except KeyboardInterrupt:
        print("Operation cancelled. Bye !"); sys.exit(1)
if "Refused" in name:
    print("[RESPONSE]-> 'UploadBot - The info hash has already been taken : '"); sys.exit(0)
def b(v):
    if isinstance(v, int): return b"i%de" % v
    if isinstance(v, str): v = v.encode()
    if isinstance(v, bytes): return b"%d:%s" % (len(v), v)
    if isinstance(v, list): return b"l" + b"".join(map(b, v)) + b"e"
    return b"d" + b"".join(b(k) + b(v[k]) for k in sorted(v)) + b"e"
info = {"name": name, "piece length": 16384, "pieces": b"x" * 20}
if flag == "-f":
    info["files"] = [{"length": os.path.getsize(f"{target}/{f}"), "path": [f]} for f in sorted(os.listdir(target))]
else:
    info["length"] = os.path.getsize(target)
os.makedirs(f"{archive}/ITT", exist_ok=True)
stem = name if flag == "-f" else os.path.splitext(name)[0]
open(f"{archive}/ITT/{stem}.torrent", "wb").write(b({"announce": "https://tracker.example.org/announce/x", "info": info}))
if "Alone" not in name:
    open(f"{home}/client.txt", "a").write(hashlib.sha1(b(info)).hexdigest() + "\\n")
print("[RESPONSE]-> 'ITT'.....TORRENT UPLOADED SUCCESSFULLY")
`;

export interface Stand {
  data: string;
  home: string;
  /** What the last run was given. */
  seen(): { args: string[]; client: Record<string, string>; preferences: Record<string, string> };
  /** The torrents the client has. */
  hashes(): string[];
  start(): Promise<void>;
  stop(signal?: NodeJS.Signals): Promise<void>;
}

/** The data folder and the volume of ITTUP in `dir`, with the runner to start on them. */
export const ittupStand = (dir: string): Stand => {
  const data = path.join(dir, 'data');
  const home = path.join(dir, 'ittup');
  for (const folder of [data, home]) fs.mkdirSync(folder, { recursive: true });
  const program = path.join(dir, 'ittup-stand');
  fs.writeFileSync(program, PROGRAM, { mode: 0o755 });
  let runner: ChildProcess | null = null;
  return {
    data,
    home,
    seen: () => JSON.parse(fs.readFileSync(path.join(home, 'seen.json'), 'utf8')),
    hashes: () => (fs.existsSync(path.join(home, 'client.txt')) ? fs.readFileSync(path.join(home, 'client.txt'), 'utf8').split('\n').filter(Boolean) : []),
    start: async () => {
      runner = spawn('python3', [path.resolve(__dirname, '../../../../ittup/runner.py')], {
        env: { ...process.env, HOME: home, WAYFINDERR_DATA_DIR: data, WAYFINDERR_ITTUP: program, WAYFINDERR_POLL_SECONDS: '0.05' },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      await once(runner.stdout!, 'data');
    },
    stop: async (signal = 'SIGTERM') => {
      if (!runner || runner.exitCode !== null) return;
      runner.kill(signal);
      await once(runner, 'exit');
      runner = null;
    },
  };
};
