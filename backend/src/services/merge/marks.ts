/**
 * The points marked by hand saved on a pair and not analyzed yet (#175): the start of the end
 * credits and the boundaries of the film in common are saved without an analysis each time,
 * and the merge checks them, since `dyadrr merge` analyzes the pair again anyway before it
 * builds the file. Dyadrr's --expect would stop such a merge (the marks and the plan are no
 * longer those confirmed), so the merge runs without it, and Wayfinderr checks here what
 * --expect checked first: that the two files are still those analyzed (TehMaat/dyadrr#89 would
 * move this check back into Dyadrr).
 */
import { createHash } from 'crypto';
import { open, stat } from 'fs/promises';

/**
 * The points of the film marked by hand on the report (#164, #168), each passed to Dyadrr as an
 * option: in ms on the better video, null for the one Dyadrr measures.
 */
export interface HandMarks {
  creditsStartMs: number | null;
  commonStartMs: number | null;
  commonEndMs: number | null;
}

export const MARK_NAMES: readonly (keyof HandMarks)[] = ['creditsStartMs', 'commonStartMs', 'commonEndMs'];

/** The marks an analysis was run with, from its report's arguments; null without a report */
export const analyzedMarks = (report: Record<string, any> | null): HandMarks | null => {
  if (!report) return null;
  const args: Record<string, unknown> = report.arguments ?? {};
  const take = (name: keyof HandMarks) => (typeof args[name] === 'number' ? (args[name] as number) : null);
  return { creditsStartMs: take('creditsStartMs'), commonStartMs: take('commonStartMs'), commonEndMs: take('commonEndMs') };
};

/** The marks saved on the pair that its last analysis did not use: false without a report */
export const marksPending = (marks: HandMarks, analyzed: HandMarks | null): boolean =>
  analyzed !== null && MARK_NAMES.some((name) => marks[name] !== analyzed[name]);

/** Dyadrr's fingerprint of an input (TehMaat/dyadrr src/inputs.ts): size, date, SHA-256 of the first and last MiB */
export interface Fingerprint {
  size: number;
  modifiedAt: string;
  firstMiBSha256: string;
  lastMiBSha256: string;
}

const MiB = 1024 * 1024;

/** The fingerprint of a file as Dyadrr computes it, reading 2 MiB at most. */
export const fingerprint = async (file: string): Promise<Fingerprint> => {
  const st = await stat(file);
  const handle = await open(file, 'r');
  try {
    const hash = async (position: number) => {
      const length = Math.min(MiB, st.size - position);
      const buf = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const { bytesRead } = await handle.read(buf, read, length - read, position + read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      return createHash('sha256').update(buf.subarray(0, read)).digest('hex');
    };
    return {
      size: st.size,
      modifiedAt: st.mtime.toISOString(),
      firstMiBSha256: await hash(0),
      lastMiBSha256: await hash(Math.max(0, st.size - MiB)),
    };
  } finally {
    await handle.close();
  }
};

const printKey = (f: Partial<Fingerprint>) => JSON.stringify([f.size, f.modifiedAt, f.firstMiBSha256, f.lastMiBSha256]);

/**
 * The files that are not among the inputs of the report, in any order (as Dyadrr's --expect
 * compares them): none when both are still those analyzed.
 */
export const changedInputs = async (report: Record<string, any>, files: readonly string[]): Promise<string[]> => {
  const inputs: { fingerprint?: Partial<Fingerprint> }[] = Array.isArray(report.inputs) ? report.inputs : [];
  const wanted = inputs.map((input) => printKey(input.fingerprint ?? {}));
  const changed: string[] = [];
  for (const file of files) {
    const found = await fingerprint(file).catch(() => null);
    if (!found || !wanted.includes(printKey(found))) changed.push(file);
  }
  return changed;
};
