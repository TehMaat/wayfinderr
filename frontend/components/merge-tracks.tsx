'use client';

import { AlertTriangle, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { channelsLabel } from '@/lib/media';
import { fileName } from '@/lib/merge';
import {
  countTracks,
  isLastItalian,
  isPicked,
  takenByItself,
  toggleTrack,
  type MergeTrack,
  type MergeTracks as Tracks,
  type TrackPicks,
  type TrackSide,
} from '@/lib/merge-tracks';
import { cn } from '@/lib/utils';
import { t, tn, tx } from '@/lib/i18n';

const ITALIAN = ['ita', 'it'];

/** mkvmerge's codec names, the long ones as usually written */
const codecLabel = (codec: string) => codec.replace('HDMV PGS', 'PGS').replace('DTS-HD Master Audio', 'DTS-HD MA').replace('SubRip/SRT', 'SRT');

/** What a track is, in a few words after its codec */
const trackInfo = (track: MergeTrack, last: boolean): string => {
  if (last) return t('At least one Italian audio track is needed');
  if (!track.selectable) return t('Dyadrr does not take this format');
  return [
    track.main && t('Main'),
    // Not said twice when the track's name already does
    track.forced && !/forced|forzat/i.test(track.name ?? '') && (track.type === 'subtitles' ? tx('subtitles', 'Forced') : t('Forced')),
    track.commentary && !/comment/i.test(track.name ?? '') && t('Commentary'),
    track.name,
    track.elsewhere && t('The other file has this language too'),
  ]
    .filter(Boolean)
    .join(' · ');
};

/**
 * The tracks of the merged file (#253): the audio and subtitle tracks of the two files, with the
 * ones Dyadrr takes by itself ticked, side by side where there is room (#261). Closed until opened: left
 * alone, the merge is the usual one.
 */
export function MergeTracks({
  tracks,
  files,
  picks,
  choices,
  onChange,
  open,
  onOpenChange,
}: {
  tracks: Tracks;
  files: Record<TrackSide, string>;
  picks: TrackPicks;
  choices: Record<string, string>; // the choices made so far: they decide some tracks
  onChange: (picks: TrackPicks) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const count = countTracks(tracks, picks, choices);
  const byHand = count.added + count.removed > 0;
  const changes = [
    count.added > 0 && tn(count.added, '{n} track added', '{n} tracks added'),
    count.removed > 0 && tn(count.removed, '{n} track left out', '{n} tracks left out'),
  ].filter(Boolean);

  const row = (side: TrackSide, track: MergeTrack) => {
    const picked = isPicked(side, track, picks, choices);
    const byItself = takenByItself(track, choices);
    const last = isLastItalian(side, track, tracks, picks, choices);
    const locked = last || !track.selectable;
    const channels = channelsLabel({ channels: track.channels ?? undefined });
    const info = trackInfo(track, last);
    return (
      <label
        key={track.id}
        className={cn(
          'flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-1',
          locked ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-accent/50',
          picked && !byItself && 'bg-primary/10'
        )}
      >
        <Checkbox
          checked={picked}
          disabled={locked}
          onChange={() => onChange(toggleTrack(side, track.id, tracks, picks, choices))}
          className="shrink-0 dark:scheme-dark"
        />
        <Badge variant={ITALIAN.includes(track.language ?? '') ? 'success' : 'secondary'} className="w-9 shrink-0 justify-center font-mono uppercase">
          {track.language ?? 'und'}
        </Badge>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className={cn('text-[13px]', !picked && 'text-muted-foreground', !picked && byItself && 'line-through')}>
            {[codecLabel(track.codec), channels].filter(Boolean).join(' ')}
          </span>
          {info && <span className="min-w-0 wrap-break-word text-xs text-muted-foreground">{info}</span>}
        </span>
        {picked && !byItself && <Badge className="shrink-0">{tx('track', 'Added')}</Badge>}
        {!picked && byItself && (
          <Badge variant="warning" className="shrink-0">
            {tx('track', 'Left out')}
          </Badge>
        )}
      </label>
    );
  };

  const group = (side: TrackSide) => {
    const { video, tracks: list } = tracks[side];
    const picture = video ? [video.codec, video.height && `${video.height}p`, video.hdr].filter(Boolean).join(' ') : '';
    const name = side === 'reference' ? t('Video') : t('Italian');
    return (
      <div role="group" aria-label={`${name}: ${fileName(files[side])}`} className="min-w-0 rounded-md border px-1 pb-1.5 pt-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5">
          <Badge variant={side === 'reference' ? 'info' : 'success'}>{name}</Badge>
          <span className="min-w-0 wrap-break-word text-sm font-medium">{fileName(files[side])}</span>
          <span className="basis-full text-xs text-muted-foreground">
            {side === 'reference'
              ? t('The video always stays ({picture}). Everything is kept unless you leave it out.', { picture: picture || '—' })
              : t('Only the Italian is taken by itself. Tick the others you want to add.')}
          </span>
        </div>
        {(['audio', 'subtitles'] as const).map((type) => {
          const some = list.filter((track) => track.type === type);
          if (some.length === 0) return null;
          return (
            <div key={type}>
              <p className="px-2.5 pt-2 text-xs font-medium text-muted-foreground">{type === 'audio' ? t('Audio') : t('Subtitles')}</p>
              {some.map((track) => row(side, track))}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
          className="flex min-h-10 flex-1 basis-60 items-center gap-2 rounded-md text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-90')} />
          <span>
            <span className="block text-sm font-medium">{t('Tracks')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('In the merged file: {audio} audio, {subtitles} subtitles', { audio: count.audio, subtitles: count.subtitles })}
              {' · '}
              {byHand ? changes.join(', ') : t('automatic choice')}
            </span>
          </span>
        </button>
        {byHand && (
          <Button variant="outline" size="sm" onClick={() => onChange({})}>
            {t('Back to the automatic choice')}
          </Button>
        )}
      </div>
      {open && (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {group('reference')}
          {group('donor')}
        </div>
      )}
      {count.fromDonor > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t('The tracks added are moved like the Italian, but Dyadrr does not check the sync of each one. They are never the default.')}</span>
        </div>
      )}
    </div>
  );
}
