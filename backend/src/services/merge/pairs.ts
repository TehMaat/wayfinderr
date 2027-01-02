import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import path from 'path';
import { MergePair, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../database.js';
import { fileWatcher, mergeWatcher, webdlWatcher } from '../fileWatcher.js';
import { mkvNames } from '../torrentCleanup.js';
import { describeMiss, isSeedingPath, lookupUploadFile, UploadFile } from '../seeding.js';
import { filmByName } from '../filmLookup.js';
import { outputName, ripper, safeFileName } from '../ripper/index.js';
import { JobReports } from './jobReports.js';
import { logs } from '../logs/index.js';
import { dyadrr, mergeActive } from './index.js';
import { currentProgress, DyadrrChoices, DyadrrReport, jobOutcome, progressPercent, versionAtLeast, VIDEO_CHECKS, VideoCheck } from './jobs.js';
import { reportFileName, ReportStep } from './reportName.js';
import { InputFile, InputNameTaken, orderMoves, pairLabels, planInputTargets, sideMedia, withoutLabel } from './inputNames.js';
import { MediaInfo } from '../../types/index.js';
import { analyzedMarks, changedInputs, HandMarks, marksPending } from './marks.js';
import { mergeTracks, parseTrackSelection, TRACKS_SINCE, TrackSelection } from './tracks.js';
import { mkdir, ownFolderOf, rename, rm, writeFile } from '../localFiles.js';

export type { HandMarks } from './marks.js';
export { progressPercent, versionAtLeast };

/**
 * Pairs of files of the same film, merged with Dyadrr. The user pairs two files by
 * hand (Dyadrr's study, §15: pairing works on uploads, not rips); Wayfinderr then
 * runs `dyadrr analyze` on them in the Dyadrr container and shows the report: the
 * offset, the plan, the checks, why it was refused, the choices still to make.
 *
 * Once confirmed, `dyadrr merge --expect` builds the final file in the watch folder,
 * under the name Wayfinderr gives the film (decision 5): it re-checks that nothing
 * changed since the analysis, merges and verifies. The merged file is then uploaded
 * like any other; the two inputs are kept or deleted (a setting, decision 6), and the
 * source torrents of both are cleaned up once it is on a server. A merge stopped or
 * failed (NO_SPACE...) is not a refusal: the pair goes back to eligible, to retry.
 *
 * The four choices are settings: a fixed value, passed to every analysis, or "ask"
 * each time, left pending in the report and chosen before the merge. The fifth,
 * merging at the offset of the video (issue #138), is never a setting: Dyadrr leaves
 * it pending whenever it applies, and the user confirms it before the merge.
 *
 * Dyadrr's video check (off, diagnose, merge) is a setting too: MERGE_VIDEO_CHECK
 * gives its value until the GUI changes it. Off is never passed to Dyadrr.
 *
 * A file released locally and seeding (seeding.ts) is paired where it seeds, in the
 * release folder mounted read only: it is read there, never moved or deleted, and its
 * upload stays COMPLETED after the merge.
 *
 * When two files are paired, the ones in the watch folder are renamed after what each
 * brings (issue #112, inputNames.ts): "<film> 2160p" and "<film> ITA", so that the merged
 * file can have the film's usual name. The names can be chosen by hand when pairing.
 */

export class MergeError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

export type ChoiceName = keyof DyadrrChoices;
// The choices that are settings: all but videoOffset, always confirmed by the user
export type SettingChoiceName = Exclude<ChoiceName, 'videoOffset'>;
export type ChoiceSetting = 'ask' | string;
export type ChoiceSettings = Record<SettingChoiceName, ChoiceSetting>;

// The values of each choice (Dyadrr's docs/en/cli.md, "Choices"), the default first
export const CHOICE_VALUES: Record<ChoiceName, readonly string[]> = {
  tail: ['trim', 'keep'],
  italian: ['all', 'main'],
  referenceItalianSubs: ['keep', 'drop'],
  edgeMismatch: ['drop', 'keep'],
  videoOffset: ['accept'],
};
const CHOICE_NAMES = Object.keys(CHOICE_VALUES) as ChoiceName[];
export const SETTING_CHOICE_NAMES = CHOICE_NAMES.filter((name): name is SettingChoiceName => name !== 'videoOffset');
const SETTINGS_KEY = 'merge.choices';
// Dyadrr's video check: off, diagnose, merge (MERGE_VIDEO_CHECK until set here)
const VIDEO_CHECK_KEY = 'merge.videoCheck';
// After a merge: keep the two files (deletable from the GUI) or delete them
const INPUTS_KEY = 'merge.inputs';
export type InputsAfter = 'keep' | 'delete';
// The merged file: held until uploaded by hand (the default), or uploaded at once (#172)
const MERGED_UPLOAD_KEY = 'merge.mergedUpload';
export type MergedUpload = 'manual' | 'auto';
export const MERGED_FILE_MESSAGE = 'Held by hand: a merged file is uploaded by hand (merge settings)';
// Asked each time until set otherwise
export const DEFAULT_CHOICES: ChoiceSettings = { tail: 'ask', italian: 'ask', referenceItalianSubs: 'ask', edgeMismatch: 'ask' };

// A queued or running job: the pair waits for its report
const ACTIVE = ['ANALYZING', 'MERGING'];
// Uploads that can be paired: their file is on the disk (or seeding) and nothing else is using it
const PAIRABLE = ['HELD', 'COMPLETED', 'SKIPPED', 'FAILED', 'CANCELLED'];
const POLL_MS = 2000;

// Stopped because one of its files is being ripped again (issue #184): analyzed again once it is back
export const RIPPED_AGAIN = 'RIPPED_AGAIN';

/** A pair still to act on: not being analyzed or merged, not merged. A held file deleted takes it along. */
export const pairToForget = (status: string): boolean => !ACTIVE.includes(status) && status !== 'MERGED';

/** Whether a file is in a folder Wayfinderr works in (the rips, the WEB-DL ones, the merged ones). */
const isOurs = (file: string): boolean => ownFolderOf(file) !== null;

/**
 * Where one of the two files of a merged pair stands, for deleting it (issue #144):
 * - present: in a folder Wayfinderr works in, still the upload's own file: it can be deleted;
 * - deleted: Wayfinderr deleted it (after the merge, or by hand);
 * - missing: its path is in one of them, but no file is there any more;
 * - seeding: read where a film released locally seeds: never deleted;
 * - downloads: outside them (the downloads belong to the torrent client);
 * - removed: its upload was removed from the history;
 * - moved: the upload's file is somewhere else now, or the path is the merged file's.
 */
export type InputFileState = 'present' | 'deleted' | 'missing' | 'seeding' | 'downloads' | 'removed' | 'moved';
export const DELETABLE_STATES: InputFileState[] = ['present', 'missing'];
// A merged pair is analyzed again only while both files can still be read (#173)
export const REOPENABLE_STATES: InputFileState[] = ['present', 'seeding', 'downloads'];
// Why a file cannot be deleted (the API's error; the GUI says it in its own words)
export const INPUT_STATE_TEXT: Record<InputFileState, string> = {
  present: 'it can be deleted',
  deleted: 'already deleted',
  missing: 'already gone',
  seeding: 'a film released locally seeds from it',
  downloads: 'it is in the downloads, which belong to the torrent client',
  removed: 'its upload was removed from the history',
  moved: 'its upload is another file now',
};

export const inputFileState = (input: {
  file: string;
  deletedAt: Date | null;
  upload: Pick<Upload, 'filepath'> | null;
  outputPath: string | null;
  exists: boolean;
  seedingDir?: string;
}): InputFileState => {
  if (input.deletedAt) return 'deleted';
  if (isSeedingPath(input.file, input.seedingDir)) return 'seeding';
  if (!isOurs(input.file)) return 'downloads';
  if (!input.upload) return 'removed';
  const same = (a: string, b: string) => path.resolve(a) === path.resolve(b);
  if (!same(input.upload.filepath, input.file) || (input.outputPath && same(input.outputPath, input.file))) return 'moved';
  return input.exists ? 'present' : 'missing';
};

/** Where a pair's file is, from its path alone: only one in a folder Wayfinderr works in ('watch') can be deleted. */
const fileWhere = (file: string): 'watch' | 'seeding' | 'elsewhere' =>
  isSeedingPath(file) ? 'seeding' : isOurs(file) ? 'watch' : 'elsewhere';

/** A file name given by hand, without .mkv: what is left once made safe for a file system ("" when nothing). */
const cleanName = (name: string): string => safeFileName(name.trim().replace(/\.mkv$/i, '')).trim();

/** The pair of these two uploads, in either order, that can be analyzed again (not merged): pairing them again reuses it. */
export const pairOfUploads = <P extends { uploadAId: string; uploadBId: string; status: string }>(
  pairs: P[],
  [a, b]: [string, string]
): P | undefined =>
  pairs.find(
    (p) => p.status !== 'MERGED' && ((p.uploadAId === a && p.uploadBId === b) || (p.uploadAId === b && p.uploadBId === a))
  );
// A code ISO 639-1 or 639-2, or an IETF tag (pt-BR): Dyadrr checks it for real
const LANGUAGE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

/** The choice settings, with a default for anything missing or no longer valid. */
export const parseChoiceSettings = (raw: string | undefined): ChoiceSettings => {
  let stored: Record<string, unknown> = {};
  try {
    stored = raw ? JSON.parse(raw) : {};
  } catch {
    stored = {};
  }
  const settings = { ...DEFAULT_CHOICES };
  for (const name of SETTING_CHOICE_NAMES) {
    const value = stored[name];
    if (typeof value === 'string' && (value === 'ask' || CHOICE_VALUES[name].includes(value))) settings[name] = value;
  }
  return settings;
};

/** The fixed choices, passed to Dyadrr; the ones to ask are left out (pending in the report). */
export const fixedChoices = (settings: ChoiceSettings): DyadrrChoices => {
  const fixed: Record<string, string> = {};
  for (const name of SETTING_CHOICE_NAMES) if (settings[name] !== 'ask') fixed[name] = settings[name];
  return fixed as DyadrrChoices;
};

/** The video check saved in the GUI, else MERGE_VIDEO_CHECK. */
export const parseVideoCheck = (stored: string | undefined): VideoCheck =>
  stored && VIDEO_CHECKS.includes(stored as VideoCheck) ? (stored as VideoCheck) : config.MERGE.VIDEO_CHECK;

/**
 * The video check the confirmed analysis ran with (`arguments.videoCheck` of its report), for
 * the merge: Dyadrr measures again, and without the video a pair eligible at the video's offset
 * is refused (#167). Not the setting of now, which may have changed since; `off` for a report
 * without it.
 */
export const confirmedVideoCheck = (report: DyadrrReport | null): VideoCheck => {
  const value = (report?.arguments as { videoCheck?: { value?: unknown } } | undefined)?.videoCheck?.value;
  return typeof value === 'string' && VIDEO_CHECKS.includes(value as VideoCheck) ? (value as VideoCheck) : 'off';
};

/** What the GUI shows of a report: the full one is large (every checkpoint, every track). */
export const reportSummary = (report: DyadrrReport | null) => {
  if (!report) return null;
  const r = report as DyadrrReport & Record<string, any>;
  const plan = r.plan ?? null;
  const measurement = r.measurement ?? null;
  return {
    dyadrr: r.dyadrr ?? null,
    decision: r.decision,
    reasons: r.reasons ?? [],
    // Indexes in the pair's files: 0 is file A, 1 is file B
    roles: r.roles ? { reference: r.roles.reference, donor: r.roles.donor } : null,
    measureLanguage: measurement?.language ?? null,
    offsetMs: measurement?.offset?.offsetMs ?? plan?.offsetMs ?? null,
    dispersionMs: measurement?.offset?.dispersionMs ?? null,
    // Where S comes from: the audio, or the video's scene cuts (Dyadrr's --video-check merge)
    offsetSource: measurement?.offset?.source === 'video' ? 'video' : 'audio',
    // Dyadrr's video check, when it read the video: what it found, in how many windows
    video: measurement?.video
      ? {
          mode: measurement.video.mode,
          result: measurement.video.result,
          offsetMs: measurement.video.offsetMs ?? null,
          frames: measurement.video.frames ?? null,
          validWindows: (measurement.video.windows ?? []).filter((w: Record<string, unknown>) => typeof w.offsetMs === 'number').length,
          windows: (measurement.video.windows ?? []).length,
        }
      : null,
    coverage: measurement?.commonMaterial?.coverage ?? null,
    film: plan?.film ?? null,
    commonMaterial: plan?.commonMaterial ?? null,
    italian: plan?.italian ?? null,
    // The donor's Italian audio tracks: role, and whether they are taken (null: --italian pending)
    audio: (plan?.audio ?? []).map((t: Record<string, unknown>) => ({ id: t.id, name: t.name ?? null, role: t.role, taken: t.taken ?? null })),
    // Every checkpoint, where and how it went: the card draws them along the film
    checkpoints: (measurement?.checkpoints ?? []).map((c: Record<string, unknown>) => ({
      positionMs: c.positionMs,
      outcome: c.outcome,
    })),
    failedChecks: (r.checks ?? [])
      .filter((c: Record<string, unknown>) => c.result === 'fail')
      .map((c: Record<string, unknown>) => ({ name: c.name, code: c.code ?? null, blocking: c.blocking, detail: c.detail ?? null })),
    // Dyadrr's explanation of each warning (0.39.0, TehMaat/wayfinderr#192): null before it
    warnings: (r.warnings ?? []).map((w: Record<string, unknown>) => ({ code: w.code, message: w.message, explanation: w.explanation ?? null })),
    // For an eligible pair, Dyadrr's one-line summary of what it found
    summary: r.summary ?? null,
    // The choices: decided (with the value used), pending (with what each value does), not needed
    choices: (r.choices ?? []).map((c: Record<string, any>) => ({
      name: c.name,
      needed: c.needed,
      status: c.status,
      value: c.value ?? null,
      effects: (c.effects ?? []).map((e: Record<string, unknown>) => ({
        value: e.value,
        italianStartMs: e.italianStartMs ?? null,
        italianEndMs: e.italianEndMs ?? null,
        warnings: e.warnings ?? [],
      })),
    })),
  };
};

const parseJson = <T>(text: string | null): T | null => {
  try {
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
};

/** What the merge's report adds: the final file, its verification, the warnings. */
export const mergeSummary = (report: DyadrrReport | null) => {
  if (!report) return null;
  const r = report as DyadrrReport & Record<string, any>;
  const output = r.output ?? null;
  return {
    decision: r.decision,
    reasons: r.reasons ?? [],
    delivered: Boolean(output?.delivered),
    sizeBytes: output?.sizeBytes ?? null,
    durationMs: output?.durationMs ?? null,
    droppedSubtitles: output?.build?.droppedSubtitles ?? [],
    expect: r.expect ? { result: r.expect.result, differences: r.expect.differences ?? [] } : null,
    warnings: (r.warnings ?? []).map((w: Record<string, unknown>) => ({
      code: w.code,
      message: w.message,
      source: w.source ?? null,
      explanation: w.explanation ?? null,
    })),
  };
};

/** The first Dyadrr that takes --credits-start (TehMaat/dyadrr#83) */
export const CREDITS_START_SINCE = '0.35.0';

/** The first Dyadrr that takes --common-start and --common-end (TehMaat/dyadrr#85) */
export const COMMON_BOUNDS_SINCE = '0.36.0';

/** The first Dyadrr that takes --expect-scope inputs (TehMaat/dyadrr#89) */
export const EXPECT_SCOPE_SINCE = '0.38.0';

/**
 * Whether the merge of a pair with marks not analyzed can still pass --expect, comparing only
 * the files (`--expect-scope inputs`): the Dyadrr that analyzed the pair takes the option
 */
export const expectsInputsOnly = (pair: Pick<MergePair, 'dyadrrVersion'>): boolean =>
  pair.dyadrrVersion !== null && versionAtLeast(pair.dyadrrVersion, EXPECT_SCOPE_SINCE);

/** Whether the tracks of the merged file can be chosen by hand (#253): the Dyadrr that analyzed the pair takes them */
export const takesTracks = (pair: Pick<MergePair, 'dyadrrVersion'>): boolean =>
  pair.dyadrrVersion !== null && versionAtLeast(pair.dyadrrVersion, TRACKS_SINCE);

/** The marks of a pair as job options: only those there are, so an older Dyadrr still works */
export const markOptions = (marks: HandMarks) => ({
  ...(marks.creditsStartMs === null ? {} : { creditsStartMs: marks.creditsStartMs }),
  ...(marks.commonStartMs === null ? {} : { commonStartMs: marks.commonStartMs }),
  ...(marks.commonEndMs === null ? {} : { commonEndMs: marks.commonEndMs }),
});

const publicPair = (pair: MergePair) => {
  const { report, mergeReport, mergeChoices, ...rest } = pair;
  const parsed = parseJson<DyadrrReport & Record<string, any>>(report);
  // The marks the last analysis used, and whether those saved on the pair differ (#175)
  const analyzed = analyzedMarks(parsed);
  return {
    ...rest,
    // The two files, and whether each is deleted: the GUI offers to delete the ones in the watch folder
    inputFiles: [
      { uploadId: pair.uploadAId, file: pair.fileA, deletedAt: pair.fileADeletedAt, where: fileWhere(pair.fileA) },
      { uploadId: pair.uploadBId, file: pair.fileB, deletedAt: pair.fileBDeletedAt, where: fileWhere(pair.fileB) },
    ],
    mergeChoices: parseJson<Record<string, string>>(mergeChoices),
    summary: reportSummary(parsed),
    mergeSummary: mergeSummary(parseJson<DyadrrReport>(mergeReport)),
    analyzedMarks: analyzed,
    marksPending: marksPending(pair, analyzed),
  };
};
export type PublicPair = ReturnType<typeof publicPair>;

/** A file with the merged file's name is already there: the GUI asks before replacing it. */
export class OutputExistsError extends MergeError {
  constructor(public fileName: string, public existsLocally: boolean, public existsOnServer: boolean) {
    super(`${fileName} is already ${existsLocally ? 'on this machine' : 'on a server'}`);
  }
}

/** Every report, of the pairs and of the joins for Dolby Vision 8.1 (issue #271). */
export const jobReports = new JobReports(db.client);

class MergePairs extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  // Last progress sent per pair, so unchanged progress is not written again
  private lastProgress = new Map<string, string>();
  // Films released locally left out of the candidates, by upload: logged once per reason and path
  private missLogged = new Map<string, string>();

  start(): void {
    if (this.timer) return;
    this.backfillDeleted().catch((error) => logger.error({ error }, 'Cannot record the merge inputs deleted before'));
    this.timer = setInterval(() => {
      if (this.polling) return;
      this.polling = true;
      this.poll()
        .catch((error) => logger.error({ error }, 'Merge jobs poll failed'))
        .finally(() => (this.polling = false));
    }, POLL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(): Promise<PublicPair[]> {
    return (await db.getMergePairs()).map(publicPair);
  }

  async get(id: string): Promise<PublicPair> {
    return publicPair(await this.find(id));
  }

  /** The full analyze report (null before it ends). */
  async report(id: string): Promise<DyadrrReport | null> {
    const pair = await this.find(id);
    return pair.report ? (JSON.parse(pair.report) as DyadrrReport) : null;
  }

  /** The merge's full report (null before a merge ended). */
  async mergeReport(id: string): Promise<DyadrrReport | null> {
    return parseJson<DyadrrReport>((await this.find(id)).mergeReport);
  }

  async getInputsAfter(): Promise<InputsAfter> {
    return (await db.getSettings([INPUTS_KEY]))[INPUTS_KEY] === 'delete' ? 'delete' : 'keep';
  }

  async setInputsAfter(value: unknown): Promise<InputsAfter> {
    if (value !== 'keep' && value !== 'delete') throw new MergeError('inputs must be keep or delete', 400);
    await db.setSettings({ [INPUTS_KEY]: value });
    return value;
  }

  async getMergedUpload(): Promise<MergedUpload> {
    return (await db.getSettings([MERGED_UPLOAD_KEY]))[MERGED_UPLOAD_KEY] === 'auto' ? 'auto' : 'manual';
  }

  async setMergedUpload(value: unknown): Promise<MergedUpload> {
    if (value !== 'manual' && value !== 'auto') throw new MergeError('mergedUpload must be manual or auto', 400);
    await db.setSettings({ [MERGED_UPLOAD_KEY]: value });
    return value;
  }

  async getVideoCheck(): Promise<VideoCheck> {
    return parseVideoCheck((await db.getSettings([VIDEO_CHECK_KEY]))[VIDEO_CHECK_KEY]);
  }

  async setVideoCheck(value: unknown): Promise<VideoCheck> {
    if (typeof value !== 'string' || !VIDEO_CHECKS.includes(value as VideoCheck)) {
      throw new MergeError(`videoCheck must be one of ${VIDEO_CHECKS.join(', ')}`, 400);
    }
    await db.setSettings({ [VIDEO_CHECK_KEY]: value });
    return value as VideoCheck;
  }

  async getChoiceSettings(): Promise<ChoiceSettings> {
    return parseChoiceSettings((await db.getSettings([SETTINGS_KEY]))[SETTINGS_KEY]);
  }

  async setChoiceSettings(values: Record<string, unknown>): Promise<ChoiceSettings> {
    const settings = await this.getChoiceSettings();
    for (const [name, value] of Object.entries(values)) {
      if (name === 'videoOffset') throw new MergeError('videoOffset is not a setting: it is confirmed before each merge', 400);
      if (!SETTING_CHOICE_NAMES.includes(name as SettingChoiceName)) throw new MergeError(`Unknown choice: ${name}`, 400);
      const allowed = ['ask', ...CHOICE_VALUES[name as SettingChoiceName]];
      if (typeof value !== 'string' || !allowed.includes(value)) {
        throw new MergeError(`${name} must be one of ${allowed.join(', ')}`, 400);
      }
      settings[name as SettingChoiceName] = value;
    }
    await db.setSettings({ [SETTINGS_KEY]: JSON.stringify(settings) });
    return settings;
  }

  /** The uploads that can be paired: their file is still on the disk or seeding, and no upload or pair uses it. */
  async candidates() {
    const busy = new Set(
      (await db.getMergePairsByStatus(ACTIVE)).flatMap((p) => [p.uploadAId, p.uploadBId])
    );
    // A merged file held until it is uploaded by hand is not paired again (#172)
    const merged = new Set((await db.getMergePairs()).map((p) => p.outputUploadId).filter(Boolean));
    const uploads = (await Promise.all(PAIRABLE.map((status) => db.getUploadsByStatus(status)))).flat();
    return uploads
      .filter((u) => !busy.has(u.id) && !merged.has(u.id))
      .map((u) => {
        const { file, miss } = lookupUploadFile(u);
        // A film released locally that should be here: why not, once until it changes
        if (miss) {
          const key = `${miss.reason}|${miss.path}|${miss.sizeThere ?? ''}|${miss.error ?? ''}`;
          if (this.missLogged.get(u.id) !== key) {
            this.missLogged.set(u.id, key);
            logger.warn(
              { uploadId: u.id, filename: u.filename, ...miss },
              `Released locally, not offered for a merge: ${u.filename}: ${describeMiss(miss)}`
            );
          }
        } else if (this.missLogged.delete(u.id) && file) {
          logger.info({ uploadId: u.id, filename: u.filename, path: file.path }, `Released locally, found where it seeds again: ${u.filename}`);
        }
        return { upload: u, file };
      })
      .filter((c): c is { upload: Upload; file: UploadFile } => c.file !== null)
      .sort(
        (a, b) =>
          Number(b.upload.status === 'HELD') - Number(a.upload.status === 'HELD') ||
          b.upload.createdAt.getTime() - a.upload.createdAt.getTime()
      )
      .map(({ upload: u, file }) => ({
        id: u.id,
        filename: u.filename,
        filepath: file.path,
        // Released locally: read where it seeds, never deleted
        seeding: file.seeding,
        size: u.size.toString(),
        status: u.status,
        hasItalianAudio: u.hasItalianAudio,
        holdKind: u.holdKind,
        holdMessage: u.holdMessage,
        mediaInfo: u.mediaInfo,
      }));
  }

  /**
   * Pairs two files and starts their analysis. The files in the watch folder are renamed
   * first (issue #112): `inputNames` are the names chosen by hand, in the order of the
   * uploads (null or missing: the proposed one).
   */
  async create(uploadIds: unknown, originalLanguage?: unknown, inputNames?: unknown): Promise<PublicPair> {
    if (!mergeActive()) throw new MergeError('Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it)');
    const ids = this.checkUploadIds(uploadIds);
    const language = this.checkLanguage(originalLanguage);
    const given = this.checkInputNames(inputNames);
    // Already a pair (refused, stopped, failed or ready): analyzed again, never a second pair of the same files
    const existing = pairOfUploads(await db.getMergePairsOfUpload(ids[0]), ids);
    if (existing) {
      logger.info({ pairId: existing.id, files: [existing.fileA, existing.fileB], originalLanguage: language }, 'Merge pair already there: analyzed again');
      return this.analyze(existing.id, originalLanguage);
    }
    const sides = await Promise.all(ids.map((id) => this.pairable(id)));
    const { targets } = await this.inputTargets(sides, given);
    await this.renameInputs(sides, targets);
    const uploads = sides.map((side) => side.upload);
    const pair = await db.createMergePair({
      uploadAId: uploads[0].id,
      uploadBId: uploads[1].id,
      fileA: sides[0].file,
      fileB: sides[1].file,
      originalLanguage: language ?? (await this.originalLanguageOf(uploads)),
      // Not ANALYZING (the column's default) until its job is written: analyze() refuses
      // a pair already analyzing, and one that fails to start can be analyzed again
      status: 'ERROR',
      reasonCode: 'NOT_STARTED',
      reasonMessage: 'The analysis has not started yet',
    });
    logger.info({ pairId: pair.id, files: [pair.fileA, pair.fileB], originalLanguage: pair.originalLanguage }, 'Merge pair created');
    return this.analyze(pair.id);
  }

  /**
   * What pairing two files would rename (issue #112): for each, its name now and the one it
   * would get (null: it stays as it is, read where it seeds or in the downloads). Two files
   * already a pair are analyzed again and not renamed (`again`).
   */
  async inputNames(uploadIds: unknown) {
    const ids = this.checkUploadIds(uploadIds);
    const existing = pairOfUploads(await db.getMergePairsOfUpload(ids[0]), ids);
    const sides = await Promise.all(ids.map((id) => this.pairable(id, existing?.id)));
    const { film, targets } = existing ? { film: null, targets: [null, null] } : await this.inputTargets(sides);
    return {
      again: Boolean(existing),
      film,
      files: sides.map((side, i) => ({
        uploadId: side.upload.id,
        current: path.basename(side.file, path.extname(side.file)),
        proposed: targets[i] ? path.basename(targets[i]!, '.mkv') : null,
      })),
    };
  }

  /**
   * Runs (again) the analysis of a pair that is not analyzing. `marks` are the points marked by
   * hand: the start of the end credits (#164) and the boundaries of the film in common (#168),
   * each a time in ms, null to go back to the one measured, left out to keep the one the pair has.
   */
  async analyze(id: string, originalLanguage?: unknown, marks: Partial<Record<keyof HandMarks, unknown>> = {}): Promise<PublicPair> {
    if (!mergeActive()) throw new MergeError('Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it)');
    const pair = await this.find(id);
    if (ACTIVE.includes(pair.status)) throw new MergeError(`The pair is already ${pair.status === 'MERGING' ? 'being merged' : 'being analyzed'}`);
    const language = originalLanguage === undefined ? pair.originalLanguage : this.checkLanguage(originalLanguage);
    const hand = this.checkMarks(marks, pair);
    // Merged already: analyzed again while both files are there, held again by hand (#173)
    if (pair.status === 'MERGED') await this.reopen(pair);
    // Where each file is now: a file released since the pair was made is read where it seeds
    const [a, b] = [await this.pairable(pair.uploadAId, pair.id), await this.pairable(pair.uploadBId, pair.id)];

    const jobId = await dyadrr.submit({
      command: 'analyze',
      inputs: [a.file, b.file],
      originalLanguage: language ?? undefined,
      ...fixedChoices(await this.getChoiceSettings()),
      videoCheck: await this.getVideoCheck(),
      ...markOptions(hand),
    });
    this.lastProgress.delete(id);
    const updated = await db.updateMergePair(id, {
      status: 'ANALYZING',
      jobId,
      fileA: a.file,
      fileB: b.file,
      originalLanguage: language,
      ...hand,
      phase: null,
      progress: null,
      reasonCode: null,
      reasonMessage: null,
      report: null,
      dyadrrVersion: null,
      mergeReasonCode: null,
      mergeReasonMessage: null,
      startedAt: new Date(),
      completedAt: null,
    });
    logger.info({ pairId: id, jobId }, 'Merge analysis queued');
    this.emit('pair-updated', { pairId: id, status: updated.status });
    return publicPair(updated);
  }

  /**
   * Saves the points marked by hand on a pair (#175), each a time in ms, null for the one
   * measured, left out to keep the pair's. Never with an analysis (#194): an analysis starts by
   * itself only when the pair is made, then only by hand. On an eligible pair the merge checks
   * them, since Dyadrr analyzes the pair again before it merges. A merged pair is opened again as
   * it is (#173), eligible, its files held again. A pair refused, failed or stopped keeps its
   * status: only an eligible pair is merged, so its points are tried with «Analyze with these
   * points».
   */
  async setMarks(id: string, marks: Partial<Record<keyof HandMarks, unknown>>): Promise<PublicPair> {
    if (!mergeActive()) throw new MergeError('Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it)');
    const pair = await this.find(id);
    if (ACTIVE.includes(pair.status)) throw new MergeError(`The pair is already ${pair.status === 'MERGING' ? 'being merged' : 'being analyzed'}`);
    if (!pair.report) throw new MergeError('The analysis report is missing: analyze again');
    const hand = this.checkMarks(marks, pair);
    if (pair.status === 'MERGED') await this.reopen(pair);
    const status = pair.status === 'MERGED' ? 'ELIGIBLE' : pair.status;
    const updated = await db.updateMergePair(id, { ...hand, status });
    logger.info({ pairId: id, ...hand, status, reopened: pair.status === 'MERGED' }, 'Marks saved without an analysis');
    this.emit('pair-updated', { pairId: id, status: updated.status });
    return publicPair(updated);
  }

  /** Stops an analysis or a merge: Dyadrr gets SIGTERM (or never starts it), and its report says cancelled. */
  async cancel(id: string): Promise<PublicPair> {
    const pair = await this.find(id);
    // An analysis that never got its job (pairs created before 0.23.2): nothing runs
    if (pair.status === 'ANALYZING' && !pair.jobId) {
      await this.finish(pair, null, 'cancelled', 'CANCELLED', 'Stopped before Dyadrr started it');
      return publicPair(await this.find(id));
    }
    // A merge still waiting for the rips: never started, eligible again
    if (pair.status === 'MERGING' && !pair.jobId) {
      const updated = await db.updateMergePair(id, {
        status: 'ELIGIBLE',
        mergeReasonCode: 'CANCELLED',
        mergeReasonMessage: 'Stopped before it started',
      });
      this.emit('pair-updated', { pairId: id, status: updated.status, ended: true });
      return publicPair(updated);
    }
    if (!ACTIVE.includes(pair.status) || !pair.jobId) throw new MergeError(`The pair is ${pair.status}, nothing to stop`);
    // Still queued (the runner is busy with another job): withdrawn now, not when its turn comes
    if (await dyadrr.withdraw(pair.jobId)) {
      logger.info({ pairId: id, jobId: pair.jobId, status: pair.status }, 'Merge job withdrawn before it started');
      const message = 'Stopped before Dyadrr started it';
      if (pair.status === 'MERGING') await this.finishMerge(pair, null, 'cancelled', 'CANCELLED', message);
      else await this.finish(pair, null, 'cancelled', 'CANCELLED', message);
      return publicPair(await this.find(id));
    }
    await dyadrr.cancel(pair.jobId);
    logger.info({ pairId: id, jobId: pair.jobId, status: pair.status }, 'Merge job stop requested');
    return publicPair(pair);
  }

  /** The name Wayfinderr gives the film, as the merged file's default name (without .mkv). */
  async defaultOutputName(pair: MergePair): Promise<string> {
    const report = parseJson<DyadrrReport & Record<string, any>>(pair.report);
    const files = [pair.fileA, pair.fileB];
    // The reference first: its name is the better video's
    const order = report?.roles ? [files[report.roles.reference], files[report.roles.donor]] : files;
    // A file read where it seeds has no rip of its own path: its upload's path tells it
    const uploadPath = new Map<string, string>();
    for (const [file, uploadId] of [[pair.fileA, pair.uploadAId], [pair.fileB, pair.uploadBId]]) {
      const upload = await db.getUploadById(uploadId);
      if (upload) uploadPath.set(file, upload.filepath);
    }
    return this.filmName(order.map((file) => ({ file, uploadPath: uploadPath.get(file) ?? file })));
  }

  /** The film's usual name from its files, the first one first: its rip, its TMDB title, else its file name. */
  async filmName(files: { file: string; uploadPath: string }[]): Promise<string> {
    for (const { uploadPath } of files) {
      const rip = await db.getRipByOutputFile(uploadPath);
      if (rip) return outputName(rip);
    }
    for (const { file } of files) {
      for (const name of mkvNames(file)) {
        const film = await filmByName({ title: name.title, year: name.year ?? null });
        if (film) return safeFileName(film.label);
      }
    }
    // The file's own name, without the label a merge gave it and the " (2)" the ripper adds to a name already used
    const first = files[0].file;
    return safeFileName(withoutLabel(path.basename(first, path.extname(first))).replace(/ \(\d{1,3}\)$/, ''));
  }

  /**
   * The paths the two files of a new pair get (issue #112), null for a file that stays where
   * it is: "<film> <label>" in its own folder, numbered when the name is taken. `given`:
   * names chosen by hand, refused when taken.
   */
  private async inputTargets(
    sides: { upload: Upload; file: string }[],
    given: (string | null)[] = [null, null]
  ): Promise<{ film: string; targets: (string | null)[] }> {
    const film = await this.filmName(sides.map((side) => ({ file: side.file, uploadPath: side.upload.filepath })));
    const [a, b] = sides.map((side) => sideMedia(parseJson<MediaInfo>(side.upload.mediaInfo), Number(side.upload.size)));
    const labels = pairLabels(a, b);
    const files = sides.map((side, i) => ({
      file: path.resolve(side.file),
      movable: this.renamable(side.upload, side.file),
      label: labels[i],
      given: given[i],
    })) as [InputFile, InputFile];
    let targets: (string | null)[];
    try {
      targets = planInputTargets(safeFileName(film), files, existsSync, path.join, path.dirname);
    } catch (error) {
      if (!(error instanceof InputNameTaken)) throw error;
      throw new MergeError(`${error.fileName} is already there: choose another name for ${sides[error.index].upload.filename}`);
    }
    if (targets[0] && targets[1] && path.resolve(targets[0]) === path.resolve(targets[1])) {
      throw new MergeError('The two files must not get the same name', 400);
    }
    return { film, targets };
  }

  /** A file of a pair can be renamed: its upload's own file, in a folder Wayfinderr works in (not where it seeds, not in the downloads). */
  private renamable(upload: Upload, file: string): boolean {
    return !upload.localClientId && path.resolve(file) === path.resolve(upload.filepath) && isOurs(file);
  }

  /**
   * Renames the files of a new pair to their targets; each side's `file` follows. The upload,
   * the rips that made the file and the pairs that read it follow too; an upload already on
   * a server keeps the name it has there. A rename that fails leaves that file as it was.
   */
  private async renameInputs(sides: { upload: Upload; file: string }[], targets: (string | null)[]): Promise<void> {
    const { moves, swapped } = orderMoves(
      sides.map((side) => path.resolve(side.file)),
      targets
    );
    if (swapped) {
      // Swapped names: the first one out of the way first, under a name the watcher ignores
      const [first, second] = moves.map((m) => ({ side: sides[m.index], to: m.to }));
      const temp = path.join(path.dirname(first.side.file), `.${path.basename(first.side.file)}.renaming`);
      if (!(await this.renameInput(first.side, temp, first.to))) return;
      if (!(await this.renameInput(second.side, second.to))) {
        await this.renameInput(first.side, first.side.upload.filepath);
        return;
      }
      await this.renameInput(first.side, first.to);
      return;
    }
    for (const move of moves) await this.renameInput(sides[move.index], move.to);
  }

  /** One rename (`final`: where the file ends up, when `to` is a step on the way). False when it failed. */
  private async renameInput(side: { upload: Upload; file: string }, to: string, final = to): Promise<boolean> {
    const from = side.file;
    try {
      for (const watcher of [fileWatcher, webdlWatcher, mergeWatcher]) watcher.moved(from, final);
      await rename(from, to);
    } catch (error) {
      logger.warn({ uploadId: side.upload.id, from, to, error: (error as Error).message }, `Merge input not renamed: ${path.basename(from)}`);
      return false;
    }
    side.file = to;
    const original = side.upload.filepath;
    // A step on the way, or back where it was
    if (to !== final || path.resolve(to) === path.resolve(original)) return true;
    side.upload = await db.updateUpload(side.upload.id, {
      filepath: to,
      // On a server it keeps the name it has there
      ...(side.upload.status === 'COMPLETED' ? {} : { filename: path.basename(to) }),
    });
    await db.moveFileReferences(original, to);
    logger.info({ uploadId: side.upload.id, from: original, to }, `Merge input renamed: ${path.basename(original)} → ${path.basename(to)}`);
    this.emit('upload-renamed', { uploadId: side.upload.id });
    return true;
  }

  /**
   * The name of a report saved from the pair: "<film> - <step> - <outcome> - <day>.json".
   * The film is the merged file's name once a merge was asked (it may have been chosen by
   * hand), else the name the merge would give it.
   */
  async reportFileName(id: string, step: ReportStep, report: DyadrrReport): Promise<string> {
    const pair = await this.find(id);
    const film = pair.outputPath ? path.basename(pair.outputPath, '.mkv') : await this.defaultOutputName(pair);
    return reportFileName(film, step, report);
  }

  /**
   * What the merge dialog needs: the default name, whether a file with that name is already there,
   * and the tracks of the two files (#253; null when Dyadrr doesn't take a choice of tracks).
   */
  async mergePreview(id: string, name?: unknown) {
    const pair = await this.find(id);
    const outputPath = this.outputPath(pair, typeof name === 'string' && name.trim() ? name : await this.defaultOutputName(pair));
    return {
      outputName: path.basename(outputPath, '.mkv'),
      ...(await this.existing(outputPath)),
      inputsAfter: await this.getInputsAfter(),
      tracks: takesTracks(pair) ? mergeTracks(parseJson<DyadrrReport>(pair.report)) : null,
    };
  }

  private outputPath(pair: MergePair, name: string): string {
    const base = safeFileName(name.trim().replace(/\.mkv$/i, '')).trim();
    if (!base || base.startsWith('.')) throw new MergeError('Give the merged file a name', 400);
    const outputPath = path.join(config.MERGE.OUTPUT_DIR || config.WATCH_DIR, `${base}.mkv`);
    if (this.placesOf(outputPath).some((place) => [pair.fileA, pair.fileB].some((file) => path.resolve(file) === path.resolve(place)))) {
      throw new MergeError('The merged file must not have the name of one of the two files', 400);
    }
    return outputPath;
  }

  /** Where a file with the merged file's name may be: in the merge folder, and with the rips, where the merged ones were before (#284). */
  private placesOf(outputPath: string): string[] {
    return [...new Set([outputPath, path.join(config.WATCH_DIR, path.basename(outputPath))])];
  }

  // A file with the merged file's name: on this machine, or uploaded to a server before
  private async existing(outputPath: string) {
    return {
      existsLocally: this.placesOf(outputPath).some((place) => existsSync(place)),
      existsOnServer: await db.isUploadFileNameUsed(path.basename(outputPath)),
    };
  }

  /**
   * Merges an eligible pair: every choice the analysis left pending must be given;
   * the ones it decided are passed again. A file with the merged file's name already
   * there is replaced only with `replaceExisting` (deleted here; on the server the
   * upload replaces it), else 409 OUTPUT_EXISTS for the GUI to ask. `tracks` (#253) are the
   * tracks chosen by hand, for one file or both.
   */
  async merge(id: string, body: { choices?: unknown; tracks?: unknown; outputName?: unknown; replaceExisting?: unknown }): Promise<PublicPair> {
    if (!mergeActive()) throw new MergeError('Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it)');
    const pair = await this.find(id);
    if (pair.status !== 'ELIGIBLE') throw new MergeError(`The pair is ${pair.status}: only an eligible pair is merged`);
    const report = parseJson<DyadrrReport & Record<string, any>>(pair.report);
    if (!report) throw new MergeError('The analysis report is missing: analyze again');
    for (const uploadId of [pair.uploadAId, pair.uploadBId]) await this.pairable(uploadId, pair.id);
    // Its merged file is being read for a Dolby Vision (issue #272): it is not replaced meanwhile
    if (pair.outputUploadId && (await db.uploadInDvJoin(pair.outputUploadId))) {
      throw new MergeError('The merged file is being joined for Dolby Vision 8.1: wait for it to end, or stop it');
    }
    // Marks saved and not analyzed (#175): Dyadrr 0.38.0 or later checks the files itself
    // (--expect-scope inputs); an older one merges without --expect, so they are checked here
    if (marksPending(pair, analyzedMarks(report)) && !expectsInputsOnly(pair)) {
      const changed = await changedInputs(report, [pair.fileA, pair.fileB]);
      if (changed.length > 0) {
        throw new MergeError(`${changed.map((f) => path.basename(f)).join(', ')}: not the file analyzed, analyze again`, 409);
      }
    }

    const tracks = this.trackSelectionOf(pair, report, body.tracks);
    const choices = { ...this.mergeChoicesOf(report, body.choices, tracks), ...tracks };
    const outputPath = this.outputPath(pair, typeof body.outputName === 'string' && body.outputName.trim() ? body.outputName : await this.defaultOutputName(pair));
    const { existsLocally, existsOnServer } = await this.existing(outputPath);
    if ((existsLocally || existsOnServer) && body.replaceExisting !== true) {
      throw new OutputExistsError(path.basename(outputPath), existsLocally, existsOnServer);
    }
    if (existsLocally) {
      const there = await Promise.all(this.placesOf(outputPath).filter((file) => existsSync(file)).map(async (file) => ({ file, upload: await db.getUploadByPath(file) })));
      if (there.some(({ upload }) => upload && ['PENDING', 'QUEUED', 'UPLOADING'].includes(upload.status))) {
        throw new MergeError(`${path.basename(outputPath)} is being uploaded: stop it first`);
      }
      for (const { file, upload } of there) {
        // Dyadrr never overwrites (OUTPUT_EXISTS): the file already there goes, as confirmed
        await rm(file, { force: true });
        // A merged file held until uploaded by hand (#172, merged again #173): its record goes with
        // it, the new merged file gets its own when it is picked up. The same for one that waits for its name (#285)
        if (upload?.status === 'HELD' || upload?.status === 'PAUSED') await db.deleteUpload(upload.id);
        logger.info({ pairId: id, file, heldUpload: upload?.status === 'HELD' ? upload.id : undefined }, 'Existing file deleted before the merge');
      }
    }

    this.lastProgress.delete(id);
    let updated = await db.updateMergePair(id, {
      status: 'MERGING',
      jobId: null,
      phase: null,
      progress: null,
      outputPath,
      mergeChoices: JSON.stringify(choices),
      mergeReport: null,
      mergeReasonCode: null,
      mergeReasonMessage: null,
      inputsAfter: null,
      outputUploadId: null,
      mergedAt: null,
    });
    // One writer at a time: a rip running now (MakeMKV, unrar, a join) goes first, and
    // the merge starts after it (poll); rips wait for the merge in turn
    if (await ripper.writing()) {
      logger.info({ pairId: id, outputPath, choices }, 'Merge waiting for the rips to end');
    } else {
      updated = await this.submitMerge(updated);
    }
    this.emit('pair-updated', { pairId: id, status: updated.status });
    return publicPair(updated);
  }

  /**
   * Writes the merge job of a pair that is MERGING: the confirmed analysis, then the job. With
   * marks saved and not analyzed (#175) the merge analyzes with the marks and decides: Dyadrr
   * 0.38.0 or later compares only the files with the confirmed analysis (--expect-scope inputs);
   * with an older one there is no --expect, and merge() checked the files.
   */
  private async submitMerge(pair: MergePair): Promise<MergePair> {
    const pending = marksPending(pair, analyzedMarks(parseJson<DyadrrReport & Record<string, any>>(pair.report)));
    const scope = pending ? (expectsInputsOnly(pair) ? 'inputs' : 'none') : 'all';
    // The confirmed analysis: Dyadrr checks that inputs, roles, offset and plan are still the same
    // (with --expect-scope inputs, only the inputs)
    const expect = path.join(dyadrr.jobsDir, '..', 'expect', `${pair.id}.json`);
    if (scope === 'none') {
      await rm(expect, { force: true });
    } else {
      await mkdir(path.dirname(expect), { recursive: true });
      await writeFile(expect, pair.report!, { mode: 0o666 });
    }
    const choices = parseJson<DyadrrChoices & TrackSelection>(pair.mergeChoices) ?? {};
    const jobId = await dyadrr.submit({
      command: 'merge',
      inputs: [pair.fileA, pair.fileB],
      output: pair.outputPath!,
      ...(scope === 'none' ? {} : { expect }),
      ...(scope === 'inputs' ? { expectScope: 'inputs' as const } : {}),
      originalLanguage: pair.originalLanguage ?? undefined,
      // The same as the confirmed analysis (Dyadrr compares it with --expect), or the marks saved since
      ...markOptions(pair),
      // The video check of the confirmed analysis, not the setting of now (#167)
      videoCheck: confirmedVideoCheck(parseJson<DyadrrReport>(pair.report)),
      ...choices,
    });
    logger.info({ pairId: pair.id, jobId, outputPath: pair.outputPath, choices, marksPending: pending, expect: scope }, 'Merge queued');
    return db.updateMergePair(pair.id, { jobId });
  }

  /** The tracks chosen by hand for the merge (#253), checked against the report. */
  private trackSelectionOf(pair: MergePair, report: DyadrrReport, given: unknown): TrackSelection {
    const selection = parseTrackSelection(given, mergeTracks(report));
    if ('error' in selection) throw new MergeError(selection.error, 400);
    if (Object.keys(selection).length > 0 && !takesTracks(pair)) {
      throw new MergeError(`Choosing the tracks needs a pair analyzed by Dyadrr ${TRACKS_SINCE} or later: analyze again`);
    }
    return selection;
  }

  /**
   * The choices for the merge: decided ones as the analysis used them, pending ones as given.
   * The ones about the tracks of a file chosen by hand (#253) are neither asked nor passed.
   */
  private mergeChoicesOf(report: Record<string, any>, given: unknown, tracks: TrackSelection): DyadrrChoices {
    const values = given && typeof given === 'object' && !Array.isArray(given) ? (given as Record<string, unknown>) : {};
    const choices: Record<string, string> = {};
    const missing: string[] = [];
    for (const choice of (report.choices ?? []) as Record<string, any>[]) {
      if (!choice.needed || !CHOICE_NAMES.includes(choice.name)) continue;
      const name = choice.name as ChoiceName;
      if ((name === 'italian' && tracks.donorTracks) || (name === 'referenceItalianSubs' && tracks.referenceTracks)) continue;
      if (choice.status === 'decided' && typeof choice.value === 'string') {
        choices[name] = choice.value;
        continue;
      }
      const value = values[name];
      if (typeof value === 'string' && CHOICE_VALUES[name].includes(value)) choices[name] = value;
      else missing.push(name);
    }
    if (missing.length) throw new MergeError(`Choose before the merge: ${missing.join(', ')}`, 400);
    return choices as DyadrrChoices;
  }

  /**
   * The merged file of a pair (being merged, merged, or analyzed again since, #173): never a twin
   * of its own files; uploaded at once or held until uploaded by hand (getMergedUpload, #172).
   */
  async isMergeOutput(filepath: string): Promise<MergePair | null> {
    const resolved = path.resolve(filepath);
    const pairs = (await db.getMergePairs()).filter((p) => p.outputPath && path.resolve(p.outputPath) === resolved);
    // The pair merging or merged into it first, then the one merged into it last
    return pairs.find((p) => ['MERGING', 'MERGED'].includes(p.status)) ?? pairs.find((p) => p.mergedAt) ?? null;
  }

  /**
   * A merged file just picked up (#172): held until it is uploaded by hand, unless the setting
   * says to upload it at once. Never a twin search: it would look like the twin of its own files.
   * True when held.
   */
  async holdMergedFile(uploadId: string): Promise<boolean> {
    if ((await this.getMergedUpload()) === 'auto') return false;
    const upload = await db.getUploadById(uploadId);
    if (!upload) return false;
    if (upload.status === 'HELD') return true;
    await db.updateUpload(uploadId, { status: 'HELD', holdKind: 'MANUAL', holdMessage: MERGED_FILE_MESSAGE, holdTwin: null });
    logger.info({ uploadId, filepath: upload.filepath }, 'Merged file held until uploaded by hand');
    this.emit('upload-held', { uploadId });
    return true;
  }

  /**
   * A merged pair analyzed again (#173): only while both files can still be read. Their uploads,
   * MERGED, are held again by hand, so they can be analyzed and merged once more; one already on a
   * server stays as it is. The merged file and the merge report stay until a new merge replaces them.
   */
  private async reopen(pair: MergePair): Promise<void> {
    const inputs = await this.inputs(pair.id);
    const gone = inputs.find((input) => !REOPENABLE_STATES.includes(input.state) || !existsSync(input.file));
    if (gone) {
      const why = REOPENABLE_STATES.includes(gone.state) ? 'no longer on the disk' : INPUT_STATE_TEXT[gone.state];
      throw new MergeError(`${gone.filename} cannot be analyzed again: ${why}`, 409);
    }
    const name = pair.outputPath ? path.basename(pair.outputPath) : 'the merged file';
    for (const input of inputs) {
      if (input.uploadStatus !== 'MERGED') continue;
      await db.updateUpload(input.uploadId, {
        status: 'HELD',
        holdKind: 'MANUAL',
        holdMessage: `Held by hand: analyzed again after the merge into ${name}`,
        holdTwin: null,
      });
      this.emit('upload-held', { uploadId: input.uploadId });
    }
    logger.info({ pairId: pair.id, outputPath: pair.outputPath }, 'Merged pair analyzed again');
  }

  /** The merged file was picked up: its upload. */
  async setOutputUpload(pairId: string, uploadId: string): Promise<void> {
    const pair = await db.updateMergePair(pairId, { outputUploadId: uploadId });
    this.emit('pair-updated', { pairId, status: pair.status });
  }

  /**
   * Removes a pair; its files stay as they are. Not while Dyadrr runs it; a job the
   * runner has not picked up yet (container stopped) is withdrawn.
   */
  async remove(id: string): Promise<void> {
    const pair = await this.find(id);
    if (ACTIVE.includes(pair.status) && pair.jobId && (await dyadrr.state(pair.jobId)).state === 'running') {
      throw new MergeError(`Dyadrr is ${pair.status === 'MERGING' ? 'merging' : 'analyzing'} the pair: stop it first`);
    }
    await rm(path.join(dyadrr.jobsDir, '..', 'expect', `${pair.id}.json`), { force: true });
    if (pair.jobId) await dyadrr.remove(pair.jobId);
    await db.deleteMergePair(id);
    this.lastProgress.delete(id);
    logger.info({ pairId: id }, 'Merge pair removed');
    this.emit('pair-removed', { pairId: id });
  }

  /**
   * A held file deleted: its pairs still to act on go too (Analyze again would find no
   * file). Not one Dyadrr runs (the file cannot be deleted then), nor a merged one.
   */
  async forgetUpload(uploadId: string): Promise<number> {
    const pairs = (await db.getMergePairsOfUpload(uploadId)).filter((p) => pairToForget(p.status));
    for (const pair of pairs) await this.remove(pair.id);
    return pairs.length;
  }

  /** Why a held file cannot be ripped again now (issue #184): a pair of it is being analyzed or merged. */
  async ripAgainBlocked(uploadId: string): Promise<string | null> {
    const busy = (await db.getMergePairsOfUpload(uploadId)).find((p) => ACTIVE.includes(p.status));
    if (!busy) return null;
    return busy.status === 'MERGING'
      ? 'The held file is in a pair being merged: wait for the merge to end, or stop it'
      : 'The held file is in a pair being analyzed: wait for the analysis to end, or stop it';
  }

  /**
   * A held file about to be ripped again (issue #184): its pairs still to act on stay, without
   * their report and the points marked by hand (they were of the old file), stopped until the new
   * file is here (fileRippedAgain). A merged pair stays as it is. Ripped as another film (issue
   * #189): they are removed instead, being of the film before.
   */
  async ripAgain(upload: Upload, filmChanged = false): Promise<void> {
    const blocked = await this.ripAgainBlocked(upload.id);
    if (blocked) throw new MergeError(blocked);
    if (filmChanged) {
      const removed = await this.forgetUpload(upload.id);
      logger.info({ uploadId: upload.id, pairsRemoved: removed }, 'Held file ripped again as another film: its pairs removed');
      return;
    }
    for (const pair of (await db.getMergePairsOfUpload(upload.id)).filter((p) => pairToForget(p.status))) {
      await rm(path.join(dyadrr.jobsDir, '..', 'expect', `${pair.id}.json`), { force: true });
      this.lastProgress.delete(pair.id);
      const updated = await db.updateMergePair(pair.id, {
        status: 'CANCELLED',
        phase: null,
        progress: null,
        reasonCode: RIPPED_AGAIN,
        reasonMessage: `${upload.filename} is being ripped again: the pair is analyzed again once its new file is here`,
        report: null,
        dyadrrVersion: null,
        creditsStartMs: null,
        commonStartMs: null,
        commonEndMs: null,
        mergeReasonCode: null,
        mergeReasonMessage: null,
        completedAt: new Date(),
      });
      logger.info({ pairId: pair.id, uploadId: upload.id }, 'Merge pair waits for its file ripped again');
      this.emit('pair-updated', { pairId: pair.id, status: updated.status });
    }
  }

  /** The new file of a held file ripped again is here (issue #184): its pairs waiting for it are analyzed again. */
  async fileRippedAgain(uploadId: string): Promise<number> {
    const pairs = (await db.getMergePairsOfUpload(uploadId)).filter((p) => p.status === 'CANCELLED' && p.reasonCode === RIPPED_AGAIN);
    let started = 0;
    for (const pair of pairs) {
      if (!mergeActive()) {
        await db.updateMergePair(pair.id, { reasonMessage: 'Its file was ripped again: analyze the pair again' });
        this.emit('pair-updated', { pairId: pair.id, status: pair.status });
        continue;
      }
      try {
        await this.analyze(pair.id);
        started++;
      } catch (error) {
        // The other file gone meanwhile, say: the pair says why, Analyze again tries once more
        const message = error instanceof Error ? error.message : String(error);
        logger.warn({ pairId: pair.id, uploadId, error: message }, 'Pair of a file ripped again not analyzed');
        await db.updateMergePair(pair.id, { reasonMessage: `Its file was ripped again, but the analysis did not start: ${message}` });
        this.emit('pair-updated', { pairId: pair.id, status: pair.status });
      }
    }
    return started;
  }

  /** Whether an upload is in a pair being analyzed (or merged): its file must stay. */
  async uploadBusy(uploadId: string): Promise<boolean> {
    return (await db.getMergePairsOfUpload(uploadId)).some((p) => ACTIVE.includes(p.status));
  }

  private async find(id: string): Promise<MergePair> {
    const pair = await db.getMergePairById(id);
    if (!pair) throw new MergeError('Pair not found', 404);
    return pair;
  }

  private checkUploadIds(uploadIds: unknown): [string, string] {
    if (!Array.isArray(uploadIds) || uploadIds.length !== 2 || uploadIds.some((id) => typeof id !== 'string' || !id)) {
      throw new MergeError('uploadIds must be two upload ids', 400);
    }
    if (uploadIds[0] === uploadIds[1]) throw new MergeError('Pick two different files', 400);
    return [uploadIds[0], uploadIds[1]];
  }

  /** The names chosen by hand for the two files, without .mkv (null: the proposed one). */
  private checkInputNames(value: unknown): [string | null, string | null] {
    if (value === undefined || value === null) return [null, null];
    if (!Array.isArray(value) || value.length !== 2) throw new MergeError('inputNames must be two names (null: the proposed one)', 400);
    return value.map((name) => {
      if (name === null || name === undefined || name === '') return null;
      if (typeof name !== 'string') throw new MergeError('inputNames must be two names (null: the proposed one)', 400);
      const clean = cleanName(name);
      if (!clean || clean.startsWith('.')) throw new MergeError(`"${name}" is not a file name`, 400);
      return clean;
    }) as [string | null, string | null];
  }

  private checkLanguage(value: unknown): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value !== 'string' || !LANGUAGE.test(value.trim()) || value.trim().toLowerCase() === 'und') {
      throw new MergeError('originalLanguage must be a language code (en, eng, ja, pt-BR)', 400);
    }
    return value.trim().toLowerCase();
  }

  /**
   * The points marked by hand (#164, #168): each a whole number of ms, null, or left out to keep
   * the pair's. Dyadrr takes the start of the end credits from 0.35.0 (TehMaat/dyadrr#83) and
   * the boundaries of the film in common from 0.36.0 (TehMaat/dyadrr#85): an older one would stop
   * the analysis.
   */
  private checkMarks(marks: Partial<Record<keyof HandMarks, unknown>>, pair: MergePair): HandMarks {
    const commonTooOld = (v: string) => `Dyadrr ${v} cannot be given the boundaries of the film in common: it needs ${COMMON_BOUNDS_SINCE} or later`;
    const take = (name: keyof HandMarks, since: string, tooOld: (version: string) => string): number | null => {
      const value = marks[name];
      if (value === undefined) return pair[name];
      if (value === null) return null;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || (name === 'creditsStartMs' && value === 0)) {
        throw new MergeError(`${name} must be a whole number of ms on the better video, or null`, 400);
      }
      if (pair.dyadrrVersion && !versionAtLeast(pair.dyadrrVersion, since)) {
        throw new MergeError(tooOld(pair.dyadrrVersion), 400);
      }
      return value;
    };
    const hand: HandMarks = {
      creditsStartMs: take('creditsStartMs', CREDITS_START_SINCE, (v) => `Dyadrr ${v} cannot be given the start of the end credits: it needs ${CREDITS_START_SINCE} or later`),
      commonStartMs: take('commonStartMs', COMMON_BOUNDS_SINCE, commonTooOld),
      commonEndMs: take('commonEndMs', COMMON_BOUNDS_SINCE, commonTooOld),
    };
    if (hand.commonStartMs !== null && hand.commonEndMs !== null && hand.commonStartMs >= hand.commonEndMs) {
      throw new MergeError('The film in common must start before it ends', 400);
    }
    return hand;
  }

  /** The upload, and where its file is read: its own path, or where it seeds (released locally). */
  private async pairable(uploadId: string, pairId?: string): Promise<{ upload: Upload; file: string }> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new MergeError('Upload not found', 404);
    if (!PAIRABLE.includes(upload.status)) throw new MergeError(`${upload.filename} is ${upload.status}: it cannot be merged now`);
    if (upload.ripAgainId) throw new MergeError(`${upload.filename} is being ripped again: wait for its new file`);
    const { file, miss } = lookupUploadFile(upload);
    if (!file) {
      if (miss) logger.warn({ uploadId, filename: upload.filename, ...miss }, `Released locally, cannot be paired: ${upload.filename}: ${describeMiss(miss)}`);
      throw new MergeError(
        miss ? `${upload.filename} was released locally and cannot be read where it seeds: ${describeMiss(miss)}` : `${upload.filename} is no longer on the disk`
      );
    }
    const busy = (await db.getMergePairsOfUpload(uploadId)).find((p) => p.id !== pairId && ACTIVE.includes(p.status));
    if (busy) throw new MergeError(`${upload.filename} is already in another pair being analyzed or merged`);
    if (await db.uploadInDvJoin(uploadId)) throw new MergeError(`${upload.filename} is being joined for Dolby Vision 8.1: wait for it to end, or stop it`);
    try {
      dyadrr.toJobPath(file.path);
    } catch {
      throw new MergeError(`${upload.filename} is not in the watch folder, the downloads or the release folder, so Dyadrr cannot read it`);
    }
    return { upload, file: file.path };
  }

  /** The film's original language, from a rip of either file or TMDB; null when unknown. */
  private async originalLanguageOf(uploads: Upload[]): Promise<string | null> {
    for (const upload of uploads) {
      const rip = await db.getRipByOutputFile(upload.filepath);
      if (rip?.originalLanguage) return rip.originalLanguage;
    }
    for (const upload of uploads) {
      for (const name of mkvNames(upload.filepath)) {
        const film = await filmByName({ title: name.title, year: name.year ?? null });
        if (film?.originalLanguage) return film.originalLanguage;
      }
    }
    return null;
  }

  /** Follows the jobs of the pairs being analyzed: progress, then the report. */
  private async poll(): Promise<void> {
    for (const pair of await db.getMergePairsByStatus(ACTIVE)) {
      // A merge waiting for the rips: started once none is writing
      if (pair.status === 'MERGING' && !pair.jobId) {
        if (!(await ripper.writing())) {
          const started = await this.submitMerge(pair);
          this.emit('pair-updated', { pairId: pair.id, status: started.status });
        }
        continue;
      }
      // An analysis without a job never started (a pair created before 0.23.2): analyze again
      if (!pair.jobId) {
        await this.finish(pair, null, 'error', 'NOT_STARTED', 'The analysis never started: analyze again');
        continue;
      }
      try {
        await this.follow(pair, pair.jobId);
      } catch (error) {
        logger.error({ pairId: pair.id, error }, 'Failed to follow a merge job');
      }
    }
  }

  private async follow(pair: MergePair, jobId: string): Promise<void> {
    const state = await dyadrr.state(jobId);
    const merging = pair.status === 'MERGING';
    if (state.state === 'missing') {
      const lost = 'The Dyadrr job files are gone (deleted by hand?)';
      if (merging) await this.finishMerge(pair, null, 'error', 'JOB_LOST', `${lost}: merge again`);
      else await this.finish(pair, null, 'error', 'JOB_LOST', `${lost}: analyze again`);
      return;
    }
    if (state.state === 'running') {
      const { phase, progress } = currentProgress((await dyadrr.log(jobId)).events);
      const percent = progressPercent(progress);
      const key = `${phase}|${percent}`;
      if (this.lastProgress.get(pair.id) === key) return;
      this.lastProgress.set(pair.id, key);
      await db.updateMergePair(pair.id, { phase, progress: percent });
      this.emit('pair-progress', { pairId: pair.id, phase, progress: percent, done: progress?.done ?? null, total: progress?.total ?? null });
      return;
    }
    if (state.state !== 'done') return;

    const report = await dyadrr.report(jobId);
    const decision = jobOutcome(report);
    const reason = report?.reasons?.[0];
    const messages = report ? [] : (await dyadrr.log(jobId)).messages;
    const reasonCode = reason?.code ?? (report ? null : 'NO_REPORT');
    const reasonMessage =
      reason?.message ?? (report ? null : `Dyadrr ended with ${state.exitCode} and no report${messages.length ? `: ${messages.at(-1)}` : ''}`);
    if (merging) await this.finishMerge(pair, report, decision, reasonCode, reasonMessage);
    else await this.finish(pair, report, decision, reasonCode, reasonMessage);
    // The job's log stays in the history (the Logs page, the pair's page) once its files go
    await logs.keepDyadrrJob({
      job: jobId,
      pairId: pair.id,
      command: merging ? 'merge' : 'analyze',
      files: [pair.fileA, pair.fileB],
      exitCode: state.exitCode,
      decision,
      code: reasonCode,
    });
    await jobReports.keep({ job: jobId, command: merging ? 'merge' : 'analyze', files: [pair.fileA, pair.fileB], pairId: pair.id }, report);
    await dyadrr.remove(jobId);
  }

  /**
   * A merge ended. Merged and verified: the inputs are kept or deleted (the setting)
   * and marked MERGED; the merged file is picked up by the watcher and uploaded.
   * Refused (Dyadrr analyzed again, and the pair no longer passes): REFUSED. Stopped or
   * failed (NO_SPACE, INPUT_CHANGED, VERIFY_FAILED...): back to ELIGIBLE, to retry.
   */
  private async finishMerge(
    pair: MergePair,
    report: DyadrrReport | null,
    decision: string,
    reasonCode: string | null,
    reasonMessage: string | null
  ): Promise<void> {
    await rm(path.join(dyadrr.jobsDir, '..', 'expect', `${pair.id}.json`), { force: true });
    const output = (report as Record<string, any> | null)?.output;
    const merged = decision === 'eligible' && Boolean(output?.delivered);
    const status = merged ? 'MERGED' : decision === 'refused' ? 'REFUSED' : 'ELIGIBLE';
    const inputsAfter = merged ? await this.getInputsAfter() : null;
    await db.updateMergePair(pair.id, {
      status,
      jobId: null,
      phase: null,
      progress: null,
      mergeReport: report ? JSON.stringify(report) : null,
      mergeReasonCode: merged ? null : reasonCode ?? (decision === 'eligible' ? 'NOT_DELIVERED' : null),
      mergeReasonMessage: merged ? null : reasonMessage ?? (decision === 'eligible' ? 'Dyadrr did not deliver the merged file' : null),
      ...(decision === 'refused' ? { reasonCode, reasonMessage } : {}),
      inputsAfter,
      mergedAt: merged ? new Date() : null,
    });
    this.lastProgress.delete(pair.id);
    logger.info({ pairId: pair.id, status, reasonCode, outputPath: pair.outputPath }, 'Merge ended');
    if (merged) await this.afterMerge(pair, inputsAfter!);
    this.emit('pair-updated', { pairId: pair.id, status, ended: true });
  }

  /** The two inputs after a verified merge: MERGED, and deleted when the setting says so. */
  private async afterMerge(pair: MergePair, inputsAfter: InputsAfter): Promise<void> {
    const name = pair.outputPath ? path.basename(pair.outputPath) : 'the merged file';
    for (const side of ['A', 'B'] as const) {
      const uploadId = side === 'A' ? pair.uploadAId : pair.uploadBId;
      const file = side === 'A' ? pair.fileA : pair.fileB;
      const upload = await db.getUploadById(uploadId);
      if (!upload) continue;
      // Only the upload's own file, in the watch folder: the downloads belong to the torrent
      // client, and a file read where it seeds (released locally) stays there. Its old path
      // in the watch folder may be the merged file's name by now
      const deleted =
        inputsAfter === 'delete' && inputFileState({ file, deletedAt: null, upload, outputPath: pair.outputPath, exists: true }) === 'present';
      if (deleted) {
        await rm(upload.filepath, { force: true });
        await db.updateMergePair(pair.id, side === 'A' ? { fileADeletedAt: new Date() } : { fileBDeletedAt: new Date() });
        logger.info({ pairId: pair.id, filepath: upload.filepath }, 'Merge input deleted');
      }
      // An input already on a server stays COMPLETED; the others count as done, through the merge
      if (upload.status !== 'COMPLETED') {
        await db.updateUpload(uploadId, {
          status: 'MERGED',
          holdKind: null,
          holdMessage: `Merged into ${name}${deleted ? ' (file deleted)' : ''}`,
        });
        this.emit('upload-merged', { uploadId });
      }
    }
  }

  /** The two files of a merged pair, each with where it stands now: what can be deleted (issue #144). */
  async inputs(id: string) {
    const pair = await this.find(id);
    return Promise.all(
      (['A', 'B'] as const).map(async (side) => {
        const uploadId = side === 'A' ? pair.uploadAId : pair.uploadBId;
        const file = side === 'A' ? pair.fileA : pair.fileB;
        const deletedAt = side === 'A' ? pair.fileADeletedAt : pair.fileBDeletedAt;
        const upload = await db.getUploadById(uploadId);
        const state = inputFileState({ file, deletedAt, upload, outputPath: pair.outputPath, exists: existsSync(file) });
        return { side, uploadId, file, filename: path.basename(file), uploadStatus: upload?.status ?? null, deletedAt, state };
      })
    );
  }

  /**
   * Deletes some of the two files of a merged pair, kept after the merge (issue #144):
   * only the ones in the watch folder, still their upload's own file, never the merged
   * file nor one where a film released locally seeds. One already gone is recorded as
   * deleted. An input already on a server loses only its copy here. Checked first:
   * when one cannot be deleted, none is.
   */
  async deleteInputs(id: string, uploadIds: unknown): Promise<PublicPair> {
    const pair = await this.find(id);
    if (pair.status !== 'MERGED') throw new MergeError('Only the files of a merged pair are deleted here', 409);
    const inputs = await this.inputs(id);
    const ids = Array.isArray(uploadIds) ? [...new Set(uploadIds)] : [];
    const chosen = inputs.filter((input) => ids.includes(input.uploadId));
    if (chosen.length === 0 || chosen.length !== ids.length) throw new MergeError('Choose which of the two files to delete', 400);
    const stuck = chosen.find((input) => !DELETABLE_STATES.includes(input.state));
    if (stuck) throw new MergeError(`${stuck.filename} cannot be deleted: ${INPUT_STATE_TEXT[stuck.state]}`, 409);

    const name = pair.outputPath ? path.basename(pair.outputPath) : 'the merged file';
    for (const input of chosen) {
      if (input.state === 'present') await rm(input.file, { force: true });
      await db.updateMergePair(id, input.side === 'A' ? { fileADeletedAt: new Date() } : { fileBDeletedAt: new Date() });
      if (input.uploadStatus === 'MERGED') {
        await db.updateUpload(input.uploadId, { holdMessage: `Merged into ${name} (file deleted)` });
        this.emit('upload-merged', { uploadId: input.uploadId });
      }
      logger.info({ pairId: id, filepath: input.file, gone: input.state === 'missing' }, 'Merge input deleted by hand');
    }
    const updated = await this.find(id);
    this.emit('pair-updated', { pairId: id, status: updated.status });
    return publicPair(updated);
  }

  /**
   * Pairs merged before the files deleted were recorded one by one: with "delete", the
   * ones in the watch folder went at the merge (afterMerge). Recorded once, at start.
   */
  private async backfillDeleted(): Promise<void> {
    for (const pair of await db.getMergePairsByStatus(['MERGED'])) {
      if (pair.inputsAfter !== 'delete' || pair.fileADeletedAt || pair.fileBDeletedAt) continue;
      const at = pair.mergedAt ?? new Date();
      const data = {
        ...(fileWhere(pair.fileA) === 'watch' ? { fileADeletedAt: at } : {}),
        ...(fileWhere(pair.fileB) === 'watch' ? { fileBDeletedAt: at } : {}),
      };
      if (Object.keys(data).length) await db.updateMergePair(pair.id, data);
    }
  }

  private async finish(
    pair: MergePair,
    report: DyadrrReport | null,
    decision: string,
    reasonCode: string | null,
    reasonMessage: string | null
  ): Promise<void> {
    const status = decision.toUpperCase();
    await db.updateMergePair(pair.id, {
      status,
      jobId: null,
      phase: null,
      progress: null,
      reasonCode,
      reasonMessage,
      report: report ? JSON.stringify(report) : null,
      dyadrrVersion: report?.dyadrr ?? null,
      completedAt: new Date(),
    });
    this.lastProgress.delete(pair.id);
    logger.info({ pairId: pair.id, status, reasonCode }, 'Merge analysis ended');
    this.emit('pair-updated', { pairId: pair.id, status, ended: true });
  }
}

export const mergePairs = new MergePairs();

logs.addLive(async () =>
  (await db.getMergePairsByStatus(ACTIVE)).flatMap((p) =>
    p.jobId ? [{ job: p.jobId, pairId: p.id, command: p.status === 'MERGING' ? ('merge' as const) : ('analyze' as const), files: [p.fileA, p.fileB] }] : []
  )
);
