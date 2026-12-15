'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Ban, Check, Clapperboard, Combine, ExternalLink, ListChecks, Merge, MoreHorizontal, Play, Repeat, RotateCcw, Trash2, UploadCloud, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { RipJoinDialog } from '@/components/rip-join-dialog';
import { remuxRip, removeRip, retryRip, ripAgain, setRipHold, setRipVersion, skipRip } from '@/lib/actions';
import { VersionDialog } from '@/components/version-dialog';
import { RipChooseDialog } from '@/components/rip-choose-dialog';
import { canJoin, isArchivedMkv, ripName, tmdbUrl } from '@/lib/rips';
import { useAppStore, type Rip, type RipperStatus } from '@/lib/store';
import { t, tr } from '@/lib/i18n';

// What the backend allows in each status
export const canChoose = (r: Rip) =>
  Boolean(r.titles) && (r.status === 'NEEDS_ATTENTION' || r.status === 'FAILED' || r.status === 'SKIPPED');
// Needs attention without a scanned disc: an archive without the space to unpack it
export const canRetry = (r: Rip) =>
  r.status === 'FAILED' || r.status === 'SKIPPED' || (r.status === 'NEEDS_ATTENTION' && !r.titles);
export const canSkip = (r: Rip) => r.status !== 'DONE' && r.status !== 'SKIPPED';
// Hold for merge: set before the rip is done (its file is held as it arrives); unset any time before
export const canHoldRip = (r: Rip) => r.status !== 'DONE';
// Rip without MakeMKV: not started or failed, with the tools its disc needs (same as missingTools in the backend's remux.ts)
export const canRemux = (r: Rip, tools: RipperStatus['remux']) => {
  if (!tools || isArchivedMkv(r) || !['FAILED', 'NEEDS_ATTENTION', 'SKIPPED', 'QUEUED'].includes(r.status)) return false;
  if (r.status === 'QUEUED' && r.engine === 'remux') return false;
  const type = r.sourceType === 'RAR' ? r.contentType : r.sourceType;
  if (type === 'BDMV') return tools.mkvmerge;
  if (type === 'DVD') return tools.dvd;
  if (type === 'ISO') return tools.sevenZip && (tools.mkvmerge || tools.dvd);
  return tools.mkvmerge || tools.dvd;
};

export function RipActions({ rip, onChoose }: { rip: Rip; onChoose: (rip: Rip) => void }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [againOpen, setAgainOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const tools = useAppStore((s) => s.ripStatus?.remux ?? null);
  const remux = canRemux(rip, tools);
  const joinable = useAppStore((s) => canJoin(rip, s.rips));
  // A part of a join not done yet: skipping it skips every disc of the film
  const joinParts = useAppStore((s) =>
    rip.joinId && rip.status !== 'DONE' ? s.rips.filter((r) => r.joinId === rip.joinId).length : 0
  );
  // A joined film done: ripping it again rips every disc of it
  const joinedDiscs = useAppStore((s) =>
    rip.joinId && rip.status === 'DONE' ? s.rips.filter((r) => r.joinId === rip.joinId).length : 0
  );
  // Its file held for a merge (issue #184): it stays held, its pairs wait for the new file
  const held = rip.upload?.status === 'HELD';
  // After a rip without MakeMKV, Retry goes back to MakeMKV
  const retryLabel = rip.engine === 'remux' ? t('Retry with MakeMKV') : t('Retry');
  // Nothing to choose before the disc is scanned (an archive short of space): retry once there is room
  const attention = rip.status === 'NEEDS_ATTENTION' && Boolean(rip.titles);
  const noRoom = rip.status === 'NEEDS_ATTENTION' && !rip.titles;
  const choose = () => onChoose(rip);
  // Stopping these deletes work in progress
  const confirmSkip = rip.status === 'RIPPING' || rip.status === 'UNPACKING' || joinParts > 0;
  // Skipped: "Rip anyway" picks by hand when the disc was scanned, otherwise starts over
  const ripAnyway = () => (rip.titles ? choose() : retryRip(rip.id));

  // With merging on, or to turn it off again
  const mergeOn = useAppStore((s) => Boolean(s.mergeStatus?.enabled && s.mergeStatus.languageSupported));
  const holdable = canHoldRip(rip) && (mergeOn || rip.holdForMerge);

  // The film's version for the release name: any time, not on a skipped disc
  const versionable = rip.status !== 'SKIPPED';

  const hasItems =
    versionable ||
    attention || canRetry(rip) || canSkip(rip) || remux || joinable || rip.canRipAgain || rip.upload || rip.tmdbId || holdable;

  return (
    <div className="flex items-center justify-end gap-1">
      {attention && (
        <Button size="sm" className="h-7 px-2.5" onClick={choose}>
          {t('Choose…')}</Button>
      )}
      {noRoom && (
        <Button size="sm" className="h-7 px-2.5" onClick={() => retryRip(rip.id)}>
          {t('Retry')}</Button>
      )}

      {hasItems ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {attention && (
              <DropdownMenuItem onSelect={choose}>
                <ListChecks />
                {t('Choose…')}</DropdownMenuItem>
            )}
            {noRoom && (
              <DropdownMenuItem onSelect={() => retryRip(rip.id)}>
                <RotateCcw />
                {t('Retry')}</DropdownMenuItem>
            )}
            {rip.status === 'FAILED' && (
              <>
                <DropdownMenuItem onSelect={() => retryRip(rip.id)}>
                  <RotateCcw />
                  {retryLabel}
                </DropdownMenuItem>
                {rip.titles && (
                  <DropdownMenuItem onSelect={choose}>
                    <ListChecks />
                    {t('Choose…')}</DropdownMenuItem>
                )}
              </>
            )}
            {rip.status === 'SKIPPED' && (
              <>
                <DropdownMenuItem onSelect={ripAnyway}>
                  <Play />
                  {t('Rip anyway')}</DropdownMenuItem>
                {rip.titles && (
                  <DropdownMenuItem onSelect={() => retryRip(rip.id)}>
                    <RotateCcw />
                    {t('Scan again')}</DropdownMenuItem>
                )}
              </>
            )}
            {/* Not now (its upload running, its held file in a pair at work): shown, with why */}
            {rip.canRipAgain && (
              <DropdownMenuItem disabled={Boolean(rip.ripAgainBlocked)} onSelect={() => setAgainOpen(true)}>
                <Repeat />
                {rip.ripAgainBlocked ? (
                  <span className="flex flex-col">
                    <span>{t('Rip again…')}</span>
                    <span className="max-w-64 text-xs text-muted-foreground">{tr(rip.ripAgainBlocked)}</span>
                  </span>
                ) : (
                  t('Rip again…')
                )}
              </DropdownMenuItem>
            )}
            {remux && (
              <DropdownMenuItem onSelect={() => remuxRip(rip.id)}>
                <Wrench />
                {t('Rip without MakeMKV')}</DropdownMenuItem>
            )}
            {joinable && (
              <DropdownMenuItem onSelect={() => setJoinOpen(true)}>
                <Combine />
                {rip.joinId ? t('Join discs again…') : t('Join discs…')}
              </DropdownMenuItem>
            )}
            {versionable && (
              <DropdownMenuItem onSelect={() => setVersionOpen(true)}>
                <Clapperboard />
                {t('Version…')}</DropdownMenuItem>
            )}
            {holdable && (
              <DropdownMenuItem onSelect={() => setRipHold(rip.id, !rip.holdForMerge)}>
                {rip.holdForMerge ? <Check /> : <Merge />}
                {rip.holdForMerge ? t('Hold for merge (on)') : t('Hold for merge')}
              </DropdownMenuItem>
            )}
            {rip.upload && (
              <DropdownMenuItem asChild>
                <Link href={`/uploads/${rip.upload.id}`}>
                  <UploadCloud />
                  {t('View upload')}</Link>
              </DropdownMenuItem>
            )}
            {rip.tmdbId && (
              <DropdownMenuItem asChild>
                <a href={tmdbUrl(rip.tmdbId)} target="_blank" rel="noreferrer">
                  <ExternalLink />
                  {t('Open on TMDB')}</a>
              </DropdownMenuItem>
            )}
            {canSkip(rip) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  onSelect={() => (confirmSkip ? setConfirmOpen(true) : skipRip(rip.id))}
                >
                  <Ban />
                  {t('Skip')}</DropdownMenuItem>
              </>
            )}
            {rip.status === 'SKIPPED' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => removeRip(rip.id)}>
                  <Trash2 />
                  {t('Remove from list')}</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="w-7" />
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={joinParts > 0 ? t('Skip the whole film?') : rip.status === 'UNPACKING' ? t('Stop unpacking?') : t('Stop this rip?')}
        description={
          joinParts > 0 ? (
            <>
              {t('This disc is part')}{' '}{rip.joinPart} {' '}{t('of')}{' '}<span className="font-medium text-foreground">{ripName(rip)}</span>{t(': all')}{' '}
              {joinParts} {' '}{t('discs are skipped, and what was ripped of them so far is deleted. You can rip or join them again later.')}</>
          ) : rip.status === 'UNPACKING' ? (
            <>
              {t('Unpacking')}{' '}<span className="font-medium text-foreground">{ripName(rip)}</span> {' '}{t('stops and the files unpacked so far are deleted. You can unpack it later with “Rip anyway”.')}</>
          ) : (
            <>
              {rip.engine === 'remux' ? t('The rip without MakeMKV of') : t('MakeMKV stops ripping')}{' '}
              <span className="font-medium text-foreground">{ripName(rip)}</span>
              {rip.engine === 'remux' ? ' stops' : ''} {' '}{t('and the partial file is removed. You can rip it later with “Rip anyway”.')}</>
          )
        }
        confirmLabel={t('Skip')}
        onConfirm={() => skipRip(rip.id)}
      />
      {/* One disc: the title, film and version to rip it with (issue #189); a joined film is ripped again as it is */}
      {againOpen && joinedDiscs === 0 && <RipChooseDialog rip={rip} open={againOpen} onOpenChange={setAgainOpen} again />}
      <ConfirmDialog
        open={againOpen && joinedDiscs > 0}
        onOpenChange={setAgainOpen}
        title={t('Rip the film again?')}
        description={
          <>
            <span className="font-medium text-foreground">{ripName(rip)}</span> {' '}{t('is ripped again from')}{' '}
            {joinedDiscs > 0 ? t('its {joinedDiscs} discs, then joined again,', { joinedDiscs }) : t('its disc')} {' '}
            {held
              ? t('with the current settings (same film and title). Its file is held for a merge: it is deleted now and stays held without a file until the rip is done, then the new file comes back to it with the same name. Its pairs are stopped now, without their analysis and the points marked by hand, and analyzed again once the new file is here.')
              : t('with the current settings (same film and title). Its file in the watch folder, if still there, is deleted now: the new rip gets the same name and its upload replaces the copy on the server.')}
          </>
        }
        confirmLabel={t('Rip again')}
        onConfirm={() => ripAgain(rip.id)}
      />
      {versionOpen && (
        <VersionDialog
          open={versionOpen}
          onOpenChange={setVersionOpen}
          name={ripName(rip)}
          current={rip.version}
          unsetLabel="Not chosen"
          suggestion={rip.suggestion.version}
          onSave={(version) => setRipVersion(rip.id, version)}
        />
      )}
      {(joinable || joinOpen) && <RipJoinDialog rip={rip} open={joinOpen} onOpenChange={setJoinOpen} />}
    </div>
  );
}
