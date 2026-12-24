
import { t } from '@/lib/i18n';
import type { Explanation } from '@/lib/explain';

/**
 * Dyadrr's report, as the report page reads it (Dyadrr's docs/en/report.md, format 1;
 * the types are `Report` in its src/report.ts). Partial and tolerant: every field
 * may be missing or null (a report written by the runner has the outcome only), and
 * fields this page does not know are left alone.
 */

export const REPORT_FORMAT = 1;

export type Decision = 'eligible' | 'refused' | 'error' | 'cancelled';
export type CheckResult = 'pass' | 'fail' | 'skipped';
export type CheckpointOutcome = 'consistent' | 'shifted' | 'inconclusive' | 'contradictory' | 'unmatched';
export type AnchorOutcome = 'accepted' | 'agrees' | 'shifted' | 'disagrees' | 'ambiguous' | 'no-match';

export interface Match {
  offsetMs: number;
  ncc: number;
  ratio: number;
}

export interface PairIds {
  referenceTrackId: number;
  donorTrackId: number;
  mix?: string;
}

export interface Checkpoint {
  requestedMs?: number;
  positionMs: number;
  energyDbfs: number | null;
  outcome: CheckpointOutcome;
  offsetMs: number | null;
  deviationMs: number | null;
  ncc: number | null;
  ratio: number | null;
  added?: boolean;
  alternatePair?: PairIds | null;
  local?: Match | null;
  wide?: Match | null;
  alternates?: (PairIds & { anchorOffsetMs: number; match: Match | null })[];
}

export interface Check {
  name: string;
  result: CheckResult;
  blocking: boolean;
  code?: string;
  measured?: number | string;
  threshold?: number | string;
  detail?: string;
}

export interface InputTrack {
  id: number;
  type: 'video' | 'audio' | 'subtitles';
  codec: string;
  profile?: string | null;
  language: string | null;
  channels?: number | null;
  channelLayout?: string | null;
  name: string | null;
  default?: boolean;
  forced?: boolean;
  commentary?: boolean;
  visualImpaired?: boolean;
  startMs?: number | null;
  endMs?: number | null;
}

export interface InputFile {
  path: string;
  durationMs: number | null;
  startTimeMs?: number | null;
  fingerprint?: { size: number; modifiedAt: string };
  video?: {
    codec: string;
    width: number;
    height: number;
    fps: number;
    hdr: string;
    dvProfile?: number | null;
    bitrate: number | null;
    trackId?: number;
  } | null;
  tracks?: InputTrack[];
  italianAudio?: boolean;
  italianSubtitles?: boolean;
  integrity?: { result: 'pass' | 'fail'; detail?: string; toleranceMs?: number; tracks?: { id: number; result: CheckResult; detail?: string }[] } | null;
}

export interface ChoiceEffect {
  value: string;
  italianStartMs: number | null;
  italianEndMs: number | null;
  audioTrackIds?: number[] | null;
  referenceSubtitleTrackIds?: number[] | null;
  warnings: string[];
}

export interface Choice {
  name: string;
  needed: boolean;
  status: 'decided' | 'pending' | 'ignored' | 'not-needed';
  value?: string;
  origin?: 'option' | 'env' | 'prompt';
  effects?: ChoiceEffect[];
}

export interface PlanEdge {
  case: 'aligned' | 'reference-longer' | 'donor-longer';
  amountMs: number;
  mismatchMs: number;
  cutMs: number | null;
  gapMs: number | null;
  cutLevelDbfs?: number | null;
  excess?: 'none' | 'trimmed' | 'kept' | null;
  excessMs?: number;
}

export interface SubtitleTrack {
  id: number;
  language: string | null;
  name: string | null;
  pgs: boolean;
  text?: boolean;
  forced: boolean;
  forcedBy?: string | null;
  commentary?: boolean;
  reason: string;
  taken?: boolean;
  kept?: boolean | null;
}

export interface Plan {
  offsetMs: number;
  film: { startMs: number; endMs: number };
  commonMaterial: { startMs: number; endMs: number };
  start: PlanEdge;
  end: PlanEdge;
  italian: { startMs: number | null; endMs: number | null };
  audio: { id: number; name: string | null; role: string; reason: string; taken: boolean | null; startMs: number | null; endMs: number | null }[];
  subtitles: SubtitleTrack[];
  referenceItalianSubtitles: SubtitleTrack[];
  pending: string[];
}

export interface Measurement {
  language: string;
  pair: PairIds;
  anchors: (Match & { positionMs: number; outcome: AnchorOutcome })[];
  speedRatio: number | null;
  offset: { anchorMs: number; medianMs: number; offsetMs: number; dispersionMs: number; source?: 'audio' | 'video' } | null;
  drift: { msPerHour: number; totalMs: number; spanMs: number } | null;
  contradiction: { kind: string; jumps: { afterMs: number; beforeMs: number; fromOffsetMs: number; toOffsetMs: number; amountMs: number; frames: number }[] } | null;
  checkpoints: Checkpoint[];
  commonMaterial: {
    startMs: number;
    endMs: number;
    continuesElsewhere?: { start: boolean; end: boolean };
    verifiedStartMs: number | null;
    verifiedEndMs: number | null;
    coverage: number;
    // Since Dyadrr 0.33.0: the coverage is on the film without the end credits
    creditsExcluded?: boolean;
    // Since Dyadrr 0.36.0 (TehMaat/dyadrr#85): the boundaries given with --common-start and
    // --common-end, the sides where they apply, and the boundaries measured without them
    given?: { startMs: number | null; endMs: number | null } | null;
    manual?: { start: boolean; end: boolean };
    measuredStartMs?: number;
    measuredEndMs?: number;
    // Since Dyadrr 0.37.0 (TehMaat/dyadrr#87): the sides where a boundary given beyond the measured
    // one widens it, and whether the end credits were checked to the end of the film
    extendedByHand?: { start: boolean; end: boolean };
    creditsVerified?: boolean;
  } | null;
  edgeProbes?: { side: 'start' | 'end'; positionMs: number; match: Match | null }[] | null;
  transfer: {
    measureTrackId: number;
    italianTrackId: number;
    sameFormat?: boolean;
    offsetMs: number | null;
    confident: number;
    probes?: { positionMs: number; match: Match | null; mix?: string }[];
    candidates?: { trackId: number; offsetMs: number | null; confident: number }[];
  } | null;
  // Dyadrr's video check (--video-check, since 0.28.0): null when the video was not read
  video?: VideoMeasure | null;
  // Dyadrr's end credits (since 0.33.0, TehMaat/dyadrr#69): null when the measure stopped before them
  credits?: CreditsMeasure | null;
  bytesRead?: { reference: number; donor: number };
}

export const CREDITS_SIGNALS = ['subtitles', 'chapters', 'audio', 'video'] as const;
export type CreditsSignal = (typeof CREDITS_SIGNALS)[number];

/** Where the end credits of the better video start, from four signals (Dyadrr's study §4.11) */
export interface CreditsMeasure {
  filmStartMs: number;
  filmEndMs: number;
  windowStartMs: number;
  signals: Record<CreditsSignal, number | null>;
  subtitles: { file: 'reference' | 'donor'; trackId: number; endMs: number }[];
  lastChapterMs: number | null;
  audio: { trackId: number; samples: { positionMs: number; centerDbfs: number; leftRightDbfs: number }[] } | null;
  video: { startMs: number; endMs: number; kind: 'stretch' | 'probe'; frames: number; darkFraction: number; cuts: number }[];
  agreeing: CreditsSignal[];
  /** The accepted start; null when not recognized, with the reason */
  startMs: number | null;
  /** Since Dyadrr 0.35.0 (TehMaat/dyadrr#83): option when startMs is the one given with --credits-start */
  origin?: 'measured' | 'option';
  /** Since Dyadrr 0.35.0: the start the signals agree on, also with --credits-start; null when not recognized */
  measuredStartMs?: number | null;
  /** Why the signals do not recognize the credits; null when they do */
  reason: string | null;
  /** The ending check after the plan (study §9.7); null when the analysis did not get to the plan */
  ending: EndingCheck | null;
}

export interface EndingCheck {
  creditsStartMs: number | null;
  italianEndMs: number | null;
  missingMs: number | null;
  result: 'pass' | 'fail' | 'pending' | 'not-recognized';
  refusedValues: { choice: string; value: string; missingMs: number }[];
}

export interface VideoWindow {
  positionMs: number;
  durationMs: number;
  referenceCuts: number;
  donorCuts: number;
  matched: number;
  offsetMs: number | null; // null: too few matched cuts
}

export interface VideoMeasure {
  mode: 'diagnose' | 'merge';
  result: 'constant' | 'changes' | 'insufficient';
  offsetMs: number | null;
  frames: number | null;
  medianMs: number | null;
  windows: VideoWindow[];
}

export interface FinalTrack {
  source: 'reference' | 'donor';
  sourceTrackId: number;
  type: string;
  codec: string;
  language: string | null;
  name: string | null;
  default: boolean;
  forced: boolean;
  expectedStartMs?: number | null;
  expectedEndMs?: number | null;
}

export interface Output {
  path: string;
  delivered: boolean;
  sizeBytes: number | null;
  durationMs: number | null;
  build: {
    startCutMs: number | null;
    endCutMs: number | null;
    tracks: FinalTrack[];
    droppedSubtitles: { trackId: number; edge: 'start' | 'end'; cutMs: number; subtitleStartMs: number }[];
    space?: { requiredBytes: number; availableBytes: number; italianBytes?: number };
    commands: { tool: string; args: string[]; exitCode: number | null; warnings: string[]; errors: string[] }[];
    replaced?: boolean;
  } | null;
  verification: {
    result: 'pass' | 'fail';
    checks: { name: string; result: CheckResult; blocking: boolean; code?: string; details: string[] }[];
    italian: { trackId: number; sourceTrackId: number; codec: string; toleranceMs: number; expectedStartMs: number; startMs: number | null; expectedEndMs: number; endMs: number | null }[];
    duration: { referenceEndMs: number; minMs: number; maxMs: number; endMs: number | null; declaredMs: number | null } | null;
    transfer: { offsetMs: number | null; confident: number; candidates?: { trackId: number; offsetMs: number | null; confident: number }[] } | null;
  } | null;
  inputs: { value: 'keep' | 'delete'; origin: string; deleted: string[] } | null;
}

export interface Bars {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What Dyadrr measured to put the Dolby Vision of a file into the video of another; null: it did not get there. */
export interface DoviMeasure {
  source: { profile: number | null; frames: number; cmVersion: string; levels: number[] } | null;
  videoFrames: number | null;
  offsetFrames: number | null;
  windows: { startMs: number; endMs: number; cuts: number; matched: number; secondBest: number; offsetFrames: number; valid: boolean; bars: Bars | null }[];
  added: { start: number; end: number } | null;
  removed: { start: number; end: number } | null;
  bars: { video: Bars; source: Bars | null; sourceFrom: 'level5' | 'picture' | null; vary: boolean } | null;
  luminance: { scenes: number; meanDifference: number; spread: number; correlation: number | null; maxDifference: number } | null;
  space: { requiredBytes: number; availableBytes: number } | null;
  commands: NonNullable<Output['build']>['commands'];
  checks: { name: string; result: 'pass' | 'fail'; details: string[] }[];
}

/** A report of the history (#271): of an analysis, a merge or a join for Dolby Vision 8.1. */
export type JobCommand = 'analyze' | 'merge' | 'dovi';
export interface JobReportRow {
  job: string;
  command: JobCommand;
  decision: Decision;
  code: string;
  files: string[];
  pairId: string | null;
  dyadrr: string | null;
  createdAt: string;
}

export interface DyadrrReport {
  format?: number;
  dyadrr?: string | null;
  mode?: 'analyze' | 'merge' | 'dovi' | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  tools?: Record<string, string | null> | null;
  arguments?: {
    files?: string[];
    originalLanguage?: string | null;
    videoCheck?: { value: string; origin: string };
    // --credits-start in ms (since Dyadrr 0.35.0, #164)
    creditsStartMs?: number | null;
    // --common-start and --common-end in ms (since Dyadrr 0.36.0, #168)
    commonStartMs?: number | null;
    commonEndMs?: number | null;
    choices?: Record<string, { value: string; origin: string }>;
  } | null;
  calibration?: { version: number; values: Record<string, number>; provisional: string[] } | null;
  decision?: Decision;
  // explanation: what it means for the film (since Dyadrr 0.39.0, #192); null for an error
  reasons?: { code: string; message: string; explanation?: Explanation | null }[] | null;
  // The summary of an eligible pair (since Dyadrr 0.39.0, #192)
  summary?: Explanation | null;
  inputs?: (InputFile | null)[] | null;
  roles?: {
    reference: 0 | 1;
    donor: 0 | 1;
    reason: string | null;
    video?: Check | null;
    measureLanguage?: { language: string; reason: string; originalLanguage: string | null; originalNotCommon?: boolean } | null;
    pairs?: (PairIds & { positionMs: number; match: Match | null })[];
  } | null;
  measurement?: Measurement | null;
  checks?: Check[] | null;
  choices?: Choice[] | null;
  plan?: Plan | null;
  // scope: Dyadrr 0.38.0 or later; inputs when only the files were compared (#175)
  expect?: { path: string; scope?: 'all' | 'inputs'; result: 'pass' | 'fail'; differences: string[] } | null;
  output?: Output | null;
  // Of `dyadrr dovi` (since Dyadrr 0.42.0, #238)
  dovi?: DoviMeasure | null;
  warnings?: { code: string; message: string; value?: number; source?: string; explanation?: Explanation | null }[] | null;
}

/** A time on the timeline, to the ms: 1:02:41.412 (the raw ms in the tooltip). */
export const formatClock = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const sign = ms < 0 ? '−' : '';
  const total = Math.round(Math.abs(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const rest = total % 1000;
  return `${sign}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
};

/** A message with times in ms (Dyadrr's "first at 3761412 ms"), each followed by its h:mm:ss.mmm */
export const withClock = (message: string) =>
  message.replace(/\b(\d{5,}) ms\b/g, (whole, n: string) => `${whole} (${formatClock(Number(n))})`);

/** A plain number with spaces for thousands: 3 761 412 */
/** The first Dyadrr that takes the start of the end credits marked by hand (--credits-start, TehMaat/dyadrr#83) */
export const CREDITS_START_SINCE = '0.35.0';

/** The first Dyadrr that takes the boundaries of the film in common marked by hand (--common-start, --common-end, TehMaat/dyadrr#85) */
export const COMMON_BOUNDS_SINCE = '0.36.0';

/**
 * The points of the film marked by hand on the report, on the better video's timeline: each is
 * passed to Dyadrr as an option (#164, #168); null for the one Dyadrr measures.
 */
export interface HandMarks {
  creditsStartMs: number | null;
  commonStartMs: number | null;
  commonEndMs: number | null;
}

/** True when a Dyadrr version (1.2.3, maybe with a suffix) is the same as or later than another */
export const versionAtLeast = (version: string | null | undefined, least: string): boolean => {
  const parts = (v: string) => (/^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim()) ?? []).slice(1, 4).map(Number);
  const [a, b] = [parts(version ?? ''), parts(least)];
  if (a.length < 3) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
};

export const formatNumber = (n: number | null | undefined, digits = 0): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const fixed = n.toFixed(digits);
  const [int, dec] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ').replace('-', '−');
  return dec ? `${grouped}.${dec}` : grouped;
};

export const CHECKPOINT_OUTCOMES: { value: CheckpointOutcome; label: string; color: string; hint: string }[] = [
  { value: 'consistent', label: t('Consistent'), color: 'hsl(var(--success))', hint: t('Same offset as the anchors') },
  { value: 'shifted', label: t('Shifted'), color: 'hsl(var(--info))', hint: t('Off by less than a frame') },
  { value: 'inconclusive', label: t('Inconclusive'), color: 'hsl(var(--muted-foreground))', hint: t('Silence, or a match not sharp enough') },
  { value: 'contradictory', label: t('Contradictory'), color: 'hsl(var(--warning))', hint: t('A sure match at another offset') },
  { value: 'unmatched', label: t('Unmatched'), color: 'hsl(var(--destructive))', hint: t('Content that matches nowhere') },
];

export const outcomeColor = (outcome: string) =>
  CHECKPOINT_OUTCOMES.find((o) => o.value === outcome)?.color ?? 'hsl(var(--muted-foreground))';

export const COMMAND_LABEL: Record<JobCommand, string> = { analyze: t('Analysis'), merge: t('Merge'), dovi: t('DV 8.1 join') };

// What each code means (Dyadrr's docs/en/codes.md, in short)
export const CODE_MEANINGS: Record<string, string> = {
  // Refusals (exit 20)
  NO_ITALIAN_AUDIO: t('Neither file has Italian audio'),
  BOTH_ITALIAN_AUDIO: t('Both files have Italian audio: nothing to merge'),
  NO_COMMON_LANGUAGE: t('No language in both files to measure on'),
  DONOR_BETTER_VIDEO: t('The Italian file\'s video is clearly better'),
  FPS_MISMATCH: t('Different speeds (metadata, or the speed diagnosis)'),
  PAL_SPEEDUP: t('PAL speed-up, from the measured ratio'),
  NO_MATCH: t('No anchor finds a match similar enough'),
  AMBIGUOUS_MATCH: t('Matches similar but not unique'),
  OFFSET_TOO_LARGE: t('A sure offset, but beyond the maximum'),
  CHECKPOINT_CONTRADICTION:
    t('The offset changes along the film by a frame or more, or the film goes on at another offset past an edge far from the end'),
  CHECKPOINT_UNMATCHED: t('A stretch with content matches nowhere'),
  DRIFT: t('The offset grows with time'),
  TOO_FEW_CHECKPOINTS: t('Too few consistent checkpoints, or badly spread'),
  LOW_COVERAGE: t('The material in common covers too little of the film'),
  ENDING_WITHOUT_ITALIAN: t('The Italian audio stops before the end credits: the film would end without Italian'),
  // Of the join for Dolby Vision 8.1 (dyadrr dovi, #238)
  DOVI_BASE_NOT_HDR10: t('The first video is not HDR10 or HDR10+'),
  DOVI_MISSING: t('The second video has no Dolby Vision that can be joined (only profiles 5 and 8)'),
  DOVI_FRAMING_DIFFERS: t('The two videos have another resolution or other black bars'),
  DOVI_NOT_ALIGNED: t('The scene changes of the two videos do not match: another edit, or another episode'),
  DOVI_FRAMES_DIFFER: t('The two videos do not have the same frames all along'),
  // Errors (exit 30, 40)
  BAD_ARGUMENTS: t('Invalid arguments, options or calibration, or an --expect report that cannot be used'),
  INPUT_UNREADABLE: t('A file missing, unreadable or not MKV, or audio that does not decode'),
  INPUT_TRUNCATED: t('A file is truncated'),
  INPUT_BUSY: t('A file is still being written: retry later'),
  INPUT_CHANGED: t('The files, roles, offset or plan differ from the confirmed analysis'),
  CHOICE_REQUIRED: t('A choice this pair needs is missing'),
  OUTPUT_EXISTS: t('The merged file is already there'),
  OUTPUT_NOT_WRITABLE: t('The output or temp folder cannot be written'),
  NO_SPACE: t('Not enough disk space: retry when there is'),
  TOOL_MISSING: t('mkvmerge, ffprobe or ffmpeg missing'),
  TOOL_TOO_OLD: t('mkvmerge or ffmpeg too old'),
  MERGE_FAILED: t('mkvmerge (or ffmpeg) failed'),
  VERIFY_FAILED: t('A check of the merged file failed: it is not delivered'),
  INTERNAL: t('Unexpected error, or Dyadrr ended without a report'),
  INTERRUPTED: t('The job ended without an outcome (container stopped, out of memory): retry'),
  CANCELLED: t('Stopped'),
  // Warnings
  VIDEO_QUALITY_UNCERTAIN: t('The videos can only be compared uncertainly'),
  ORIGINAL_LANGUAGE_NOT_COMMON: t('The original language is not in both files'),
  MEASURE_MIX_DIFFERS: t('The measuring pair is similar enough, but in a low band'),
  MAIN_TRACKS_DISAGREE: t('The main tracks give another offset than the measuring pair'),
  ITALIAN_TRANSFER_OFFSET: t('In the Italian file, the Italian is off the measuring language'),
  ITALIAN_UNVERIFIED: t('The Italian could not be checked against the measuring language'),
  ITALIAN_TRACKS_SKIPPED: t('An Italian audio track left out (--italian main)'),
  REFERENCE_HAS_ITALIAN_SUBS: t('The better video already has Italian PGS subtitles'),
  ITALIAN_SUBS_NOT_PGS: t('Italian subtitles neither PGS nor text (VobSub): left out'),
  NO_FORCED_ITALIAN_SUBS: t('Forced subtitles in another language, none in Italian'),
  SDR_SUBS_ON_HDR: t('Italian PGS from an SDR disc over an HDR video'),
  SUBTITLES_DROPPED_AT_CUT: t('Subtitles on screen at a cut, lost'),
  INTRO_MISMATCH: t('Different intros: Italian kept there, out of sync'),
  OUTRO_MISMATCH: t('Different endings: Italian kept there, out of sync'),
  LONG_GAP_WITHOUT_ITALIAN: t('More than 10 minutes without Italian at the start or the end'),
  TAIL_EXCESS_KEPT: t('Italian past the end of the video, kept'),
  ABRUPT_START: t('The Italian starts loud at the first cut'),
  MANY_INCONCLUSIVE: t('More than 10% of the checkpoints inconclusive'),
  SUBFRAME_JUMPS: t('Jumps under a frame: the Italian is off by that much there'),
  EDGE_CONTINUES_ELSEWHERE: t('Past an edge near the end the film goes on at another offset: cut there'),
  VIDEO_OFFSET: t('The offset comes from the video: the checkpoints disagree, the scene cuts do not'),
  CREDITS_START_DIFFERS: t('The start of the end credits marked by hand is far from the one the signals agree on'),
  COMMON_BOUNDARY_IGNORED: t('A boundary of the film in common marked by hand is outside the one measured: not used'),
  COMMON_BOUNDARY_EXTENDED: t('A boundary of the film in common marked by hand is beyond the one measured: the stretch in between is taken without a check'),
  DOVI_POOR_RPU: t('Its Dolby Vision only has the brightness of the scenes: it adds little to the HDR10'),
  DOVI_MASTER_DIFFERS: t('The brightness of the Dolby Vision is far from the one of the video: compare it on the TV with the original'),
  DOVI_BARS_VARY: t('The black bars change along the video and the Dolby Vision does not say where'),
  DOVI_TRACKS_LEFT_OUT: t('Audio or subtitles only the Dolby Vision version has were left out'),
  MKVMERGE_WARNING: t('mkvmerge warning'),
  OUTPUT_TRANSFER_OFFSET: t('In the merged file the Italian is off the measuring language'),
  OUTPUT_TRANSFER_UNVERIFIED: t('In the merged file the Italian could not be checked again'),
  INPUT_NOT_DELETED: t('An input could not be deleted: it stays'),
};
