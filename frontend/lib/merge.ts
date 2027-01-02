import type { DvPair, MergeChoiceName, MergeInputsAfter, MergeMergedUpload, MergePair, MergePairStatus, MergeSettingChoiceName, MergeVideoCheck, Upload } from './store';
import { t } from '@/lib/i18n';

// Dyadrr's choices (its docs/en/cli.md, "Choices"): what each one decides and what each value does
export const MERGE_CHOICES: Record<
  MergeChoiceName,
  { label: string; when: string; values: { value: string; label: string; hint: string }[] }
> = {
  tail: {
    label: t('Italian past the end of the video'),
    when: t('The Italian file goes on after the better video ends'),
    values: [
      {
        value: 'trim',
        label: t('Cut it'),
        hint: t('The Italian audio stops where the better video ends: what goes on after it is dropped.'),
      },
      {
        value: 'keep',
        label: t('Keep it'),
        hint: t('The Italian audio is kept to its end, past the end of the picture.'),
      },
    ],
  },
  italian: {
    label: t('Italian audio tracks'),
    when: t('The Italian file has more than one Italian audio track'),
    values: [
      {
        value: 'all',
        label: t('All of them'),
        hint: t('Every Italian audio track of the Italian file goes into the merged file.'),
      },
      {
        value: 'main',
        label: t('Main one only'),
        hint: t('Only the main Italian track goes into the merged file: the others (commentary, other mixes) are left out.'),
      },
    ],
  },
  referenceItalianSubs: {
    label: t('Italian PGS subtitles already in the better video'),
    when: t('The better video already has Italian image subtitles'),
    values: [
      {
        value: 'keep',
        label: t('Keep them (never default)'),
        hint: t('The Italian image subtitles of the better video stay in the merged file, never marked as default.'),
      },
      {
        value: 'drop',
        label: t('Drop them'),
        hint: t('The Italian image subtitles of the better video are removed: only the Italian subtitles of the Italian file are kept.'),
      },
    ],
  },
  edgeMismatch: {
    label: t('Italian audio over a different intro or ending'),
    when: t('The two files start or end differently (logos, credits)'),
    values: [
      {
        value: 'drop',
        label: t('Leave it out'),
        hint: t('Where the two files differ (logos, credits), the Italian track is silent.'),
      },
      {
        value: 'keep',
        label: t('Keep it (out of sync there)'),
        hint: t('The Italian audio covers those parts too, out of sync where the two files differ.'),
      },
    ],
  },
  videoOffset: {
    label: t('Merge at the offset of the video'),
    when: t('The checkpoints disagree, but the video is at a constant offset'),
    values: [
      {
        value: 'accept',
        label: t('Merge at the offset of the video'),
        hint: t('The two videos match at a constant offset, from their scene cuts: the Italian goes there. Where the audio tracks used to measure disagree with the video, the Italian keeps the sync it has in its own file.'),
      },
    ],
  },
};

/** "Ask each time", the value every choice also has in Choices */
export const ASK_EACH_TIME = {
  value: 'ask',
  label: t('Ask each time'),
  hint: t('The analysis leaves it pending and shows what each value would do: you choose before the merge.'),
};

/** What happens to the two files once the merged file is verified */
export const INPUTS_AFTER: { value: MergeInputsAfter; label: string; hint: string }[] = [
  {
    value: 'keep',
    label: t('Keep them (delete them later)'),
    hint: t('The two files stay where they are once the merged file is verified: delete them later.'),
  },
  {
    value: 'delete',
    label: t('Delete them'),
    hint: t('Once the merged file is verified, the two files are deleted. One in the downloads or being seeded never is.'),
  },
];

export const MERGED_UPLOAD: { value: MergeMergedUpload; label: string; hint: string }[] = [
  {
    value: 'manual',
    label: t('Upload it by hand'),
    hint: t('The merged file is held: look at it, then upload it from its pair or from the uploads. A merge gone wrong never reaches a server.'),
  },
  {
    value: 'auto',
    label: t('Upload it at once'),
    hint: t('The merged file goes to the upload queue as soon as it is picked up.'),
  },
];

export const MERGE_CHOICE_NAMES = Object.keys(MERGE_CHOICES) as MergeChoiceName[];

/** The choices that are settings: all but the offset of the video, confirmed before each merge */
export const MERGE_SETTING_CHOICE_NAMES = MERGE_CHOICE_NAMES.filter((name): name is MergeSettingChoiceName => name !== 'videoOffset');

/** Dyadrr's video check: what each value does, and what it costs */
export const VIDEO_CHECKS: { value: MergeVideoCheck; label: string; hint: string }[] = [
  {
    value: 'off',
    label: t('Off'),
    hint: t('The video is never read: a pair whose checkpoints disagree is refused, as before.'),
  },
  {
    value: 'diagnose',
    label: t('Explain refusals'),
    hint: t('When the checkpoints disagree, Dyadrr reads the scene cuts of the two videos and says in the refusal whether the video is at a constant offset. The pair stays refused.'),
  },
  {
    value: 'merge',
    label: t('Merge at the video offset'),
    hint: t('As “Explain refusals”, and when the video is at a constant offset the pair can be merged there, after you confirm it before the merge.'),
  },
];

/** What a value of a choice does, for its (i) */
export const choiceValueHint = (name: MergeChoiceName, value: string | null) =>
  (value === ASK_EACH_TIME.value ? ASK_EACH_TIME : MERGE_CHOICES[name]?.values.find((v) => v.value === value))?.hint ?? null;

export const choiceValueLabel = (name: MergeChoiceName, value: string | null) =>
  MERGE_CHOICES[name]?.values.find((v) => v.value === value)?.label ?? value ?? '—';

export const PAIR_STATUS: Record<
  MergePairStatus,
  {
    label: string;
    tone: 'info' | 'success' | 'warning' | 'destructive' | 'secondary';
  }
> = {
  ANALYZING: { label: t('Analyzing'), tone: 'info' },
  ELIGIBLE: { label: t('Can be merged'), tone: 'success' },
  REFUSED: { label: t('Refused'), tone: 'warning' },
  ERROR: { label: t('Error'), tone: 'destructive' },
  CANCELLED: { label: t('Stopped'), tone: 'secondary' },
  MERGING: { label: t('Merging'), tone: 'info' },
  MERGED: { label: t('Merged'), tone: 'success' },
};

// The tabs of the Merge page: what to follow, the pairs stuck, the history
export type MergeTab = 'active' | 'refused' | 'merged';

export const MERGE_TABS: { value: MergeTab; label: string }[] = [
  { value: 'active', label: t('Active') },
  { value: 'refused', label: t('Refused') },
  { value: 'merged', label: t('Merged') },
];

/** The tab a pair is in: refused, failed and stopped in Refused, merged in Merged, the rest in Active */
export const mergeTabOf = (status: MergePairStatus): MergeTab =>
  status === 'MERGED' ? 'merged' : status === 'REFUSED' || status === 'ERROR' || status === 'CANCELLED' ? 'refused' : 'active';

/** The Merge page on a tab (Active without parameter) */
export const mergeTabHref = (tab: MergeTab) => (tab === 'active' ? '/merge' : `/merge?tab=${tab}`);

export const isMergeTab = (value: string | null): value is MergeTab => MERGE_TABS.some((tt) => tt.value === value);

// Dyadrr's progress phases (its docs/en/report.md, "Progress")
export const PHASE_LABELS: Record<string, string> = {
  read: t('Reading the files'),
  anchors: t('First measure'),
  edges: t('Common material'),
  checkpoints: t('Checkpoints'),
  'edge-probes': t('Beyond the edges'),
  transfer: t('Italian transfer check'),
  credits: t('End credits'),
  plan: t('Start and end plan'),
  intermediate: t('Italian tracks'),
  merge: t('Merging'),
  verify: t('Checking the merged file'),
};

/** A time on the film's timeline: 1:33:45 */
export const formatMs = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const total = Math.round(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const time =
    h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  return ms < 0 ? `−${time}` : time;
};

/** An offset in ms, signed: +667 ms, −23 973 ms */
export const formatOffset = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const rounded = Math.round(ms);
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded).toLocaleString('en-US').replace(/,/g, ' ')} ms`;
};

export const fileName = (filepath: string) => filepath.split(/[\\/]/).pop() ?? filepath;

// A pair still on the page and not merged: its held files are followed on its card, not in "Held for a merge"
const OPEN_PAIR: MergePairStatus[] = ['ANALYZING', 'ELIGIBLE', 'MERGING', 'REFUSED', 'ERROR', 'CANCELLED'];
// Dyadrr is not running it: a held side can be paired with another file, uploaded or deleted from its card
export const pairIdle = (pair: MergePair) => pair.status !== 'ANALYZING' && pair.status !== 'MERGING' && pair.status !== 'MERGED';

/** The uploads in a pair still on the page */
export const pairedUploadIds = (pairs: MergePair[]): Set<string> =>
  new Set(pairs.filter((p) => OPEN_PAIR.includes(p.status)).flatMap((p) => [p.uploadAId, p.uploadBId]));

/**
 * The held files not in a pair: the ones listed in "Held for a merge" (and counted in the sidebar).
 * A merged file held until uploaded by hand is in the Merged tab, with its pair (#172).
 * So are the two files being joined for Dolby Vision 8.1, and the joined one (issue #272).
 */
export const unpairedHeld = (uploads: Upload[], pairs: MergePair[], dvPairs: DvPair[] = []): Upload[] => {
  const paired = pairedUploadIds(pairs);
  const merged = new Set([...pairs.map((p) => p.outputUploadId), ...dvPairs.map((p) => p.output?.id)].filter(Boolean));
  for (const p of dvPairs) if (p.join.status === 'JOINING') [p.base, p.dv].forEach((f) => paired.add(f.uploadId));
  return uploads.filter((u) => u.status === 'HELD' && !paired.has(u.id) && !merged.has(u.id));
};

/** The file's partner in a pair, or null when the file is not in it */
export const partnerOf = (pair: MergePair, uploadId: string): string | null =>
  pair.uploadAId === uploadId ? pair.uploadBId : pair.uploadBId === uploadId ? pair.uploadAId : null;

/** The files already paired with this one (not merged), by partner: Pair… marks them, and pairing them again reuses that pair */
export const pairedPartners = (pairs: MergePair[], uploadId: string): Map<string, MergePair> => {
  const partners = new Map<string, MergePair>();
  for (const pair of pairs) {
    const partner = pair.status === 'MERGED' ? null : partnerOf(pair, uploadId);
    if (partner && !partners.has(partner)) partners.set(partner, pair);
  }
  return partners;
};

/**
 * A merged pair is analyzed (and merged) again while both its files are kept (#173): the files
 * are held again, the merged file stays until a new merge replaces it. The server checks they are
 * still on the disk.
 */
export const reopenable = (pair: MergePair) => pair.status === 'MERGED' && pair.inputFiles.every((f) => !f.deletedAt);
