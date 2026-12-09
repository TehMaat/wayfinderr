// Downloading an upload's file, or a clip of it (issue #142): the clip's window, as the backend
// cuts it (backend/src/services/fileDownload.ts, clipWindow), to show it before downloading.

export type ClipFrom = 'start' | 'end' | number;

export const CLIP_DEFAULT_MINUTES = 5;
export const CLIP_MAX_MINUTES = 30;

/** "1:52:30", "52:30" or "52" (minutes) → seconds; null when it is not a time */
export function parseClock(value: string): number | null {
  const parts = value.trim().split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const n = parts.map(Number);
  if (n.length === 1) return n[0] * 60;
  if (n.slice(1).some((x) => x > 59)) return null;
  return n.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2];
}

/** Seconds → "1:52:30" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Where the clip starts and how long it lasts, in seconds; null when it cannot be cut */
export function clipWindow(from: ClipFrom, minutes: number, duration: number | null): { start: number; length: number } | null {
  const wanted = minutes * 60;
  if (!duration || duration <= 0) {
    if (from === 'end') return null;
    return { start: from === 'start' ? 0 : from, length: wanted };
  }
  const total = Math.floor(duration);
  const length = Math.min(wanted, total);
  if (from === 'start') return { start: 0, length };
  if (from === 'end') return { start: Math.max(0, total - length), length };
  if (from >= total) return null;
  return { start: Math.max(0, Math.min(from, total - length)), length };
}
