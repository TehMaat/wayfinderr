import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { t } from '@/lib/i18n';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

/** 4096 -> "4 KiB". Accepts the byte strings the API returns. */
export function formatBytes(value: string | number | bigint | null | undefined, decimals = 2): string {
  const bytes = Number(value ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const n = bytes / Math.pow(1024, i);
  return `${n.toFixed(i === 0 ? 0 : n >= 100 ? 1 : decimals)} ${UNITS[i]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!bytesPerSecond || bytesPerSecond < 1) return '0 B/s';
  return `${formatBytes(bytesPerSecond, 1)}/s`;
}

/** Bits per second -> "24.5 Mb/s", "640 kb/s" */
export function formatBitrate(bitsPerSecond: number | null | undefined): string {
  if (!bitsPerSecond || !Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) return '–';
  if (bitsPerSecond >= 1_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mb/s`;
  return `${Math.round(bitsPerSecond / 1000)} kb/s`;
}

/** Seconds -> "1h 04m", "3m 12s", "42s" */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '∞';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return t('{h}h {value}m', { h, value: String(m).padStart(2, '0') });
  if (m > 0) return t('{m}m {value}s', { m, value: String(sec).padStart(2, '0') });
  return t('{sec}s', { sec });
}

/** Running time, seconds -> "2:14" (h:mm) */
export function formatRuntime(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Last segment of a path, either separator */
export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** "2026-10-04 16:31" in local time */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '–';
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function timeAgo(value: string | Date | null | undefined): string {
  if (!value) return 'never';
  const diff = (Date.now() - new Date(value).getTime()) / 1000;
  if (diff < 10) return t('just now');
  if (diff < 60) return t('{floor}s ago', { floor: Math.floor(diff) });
  if (diff < 3600) return t('{floor}m ago', { floor: Math.floor(diff / 60) });
  if (diff < 86400) return t('{floor}h ago', { floor: Math.floor(diff / 3600) });
  return t('{floor}d ago', { floor: Math.floor(diff / 86400) });
}

export function errorMessage(err: unknown, fallback = t('Something went wrong')): string {
  const e = err as { response?: { data?: { error?: string } }; message?: string };
  return e?.response?.data?.error || e?.message || fallback;
}
