// The list of the uploads in the store: the newest ones, plus those older than it that a page opened
// by their address (issue #247). Apart from the store so `npm test` can run it.

interface Listed {
  id: string;
  createdAt: string;
  releaseLog?: string | null;
}

const newestFirst = (a: Listed, b: Listed) => Date.parse(b.createdAt) - Date.parse(a.createdAt);

/**
 * The list just read in place of the one in the store. An upload that is not in it stays only when the
 * list stops before it (`total`: how many there are); any other one was deleted. The list has no
 * tracker output: what an upload page fetched is kept.
 */
export function mergeUploadList<T extends Listed>(current: T[], read: T[], total: number): T[] {
  const ids = new Set(read.map((u) => u.id));
  const logs = new Map(current.filter((u) => u.releaseLog !== undefined).map((u) => [u.id, u.releaseLog]));
  const last = read[read.length - 1];
  const older = last && total > read.length ? current.filter((u) => !ids.has(u.id) && newestFirst(last, u) <= 0) : [];
  return [...read.map((u) => (logs.has(u.id) ? { ...u, releaseLog: logs.get(u.id) } : u)), ...older.sort(newestFirst)];
}

/** One upload read again, or for the first time: in its place, the newest first. */
export function putUpload<T extends Listed>(current: T[], upload: T): T[] {
  if (current.some((u) => u.id === upload.id)) return current.map((u) => (u.id === upload.id ? upload : u));
  const at = current.findIndex((u) => newestFirst(upload, u) <= 0);
  return at < 0 ? [...current, upload] : [...current.slice(0, at), upload, ...current.slice(at)];
}
