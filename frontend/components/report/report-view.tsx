'use client';

import { Fragment, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Combine,
  FileVideo,
  Flag,
  Gauge,
  GalleryHorizontal,
  ListChecks,
  Merge,
  Route,
  ScrollText,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tooltip } from '@/components/ui/tooltip';
import { CheckpointChart } from '@/components/report/checkpoint-chart';
import { SpotClips, type SpotFiles } from '@/components/report/spot-clips';
import { FilmEnding } from '@/components/report/film-ending';
import { Timeline } from '@/components/report/timeline';
import { ExplainedCode, SummaryLine } from '@/components/report/explanation';
import type { CommonBoundsSetter, CreditsStartSetter } from '@/components/report/credits-start';
import {
  CODE_MEANINGS,
  formatClock,
  formatNumber,
  REPORT_FORMAT,
  type Bars,
  type Check,
  type DyadrrReport,
  type InputFile,
  type InputTrack,
  type Output,
  type PlanEdge,
  type VideoMeasure,
} from '@/lib/dyadrr';
import { choiceValueLabel, fileName, MERGE_CHOICES } from '@/lib/merge';
import { timeline, type TimelineMark } from '@/lib/timeline';
import type { MergeChoiceName } from '@/lib/store';
import { cn, formatBitrate, formatBytes } from '@/lib/utils';
import { locale, t } from '@/lib/i18n';

// ---------------------------------------------------------------- primitives

/** A time on the timeline, h:mm:ss.mmm, with the raw ms in the tooltip */
export function Ms({ value, empty = '—' }: { value: number | null | undefined; empty?: string }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="tabular" title={`${formatNumber(value)} ms`}>
      {formatClock(value)}
    </span>
  );
}

/** A code, with what it means in the tooltip */
export function Code({ code, tone = 'secondary' }: { code: string; tone?: 'secondary' | 'warning' | 'destructive' | 'info' }) {
  const meaning = CODE_MEANINGS[code];
  const badge = (
    <Badge variant={tone} className="font-mono">
      {code}
    </Badge>
  );
  return meaning ? (
    <Tooltip content={meaning}>
      <span>{badge}</span>
    </Tooltip>
  ) : (
    badge
  );
}

function Section({
  id,
  title,
  icon: Icon,
  children,
  aside,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <Card id={id} className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {title}
        </CardTitle>
        {aside}
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

function Facts({ items, className }: { items: [string, React.ReactNode, string?][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4', className)}>
      {items.map(([label, value, hint]) => (
        <div key={label} className="min-w-0" title={hint}>
          <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
          <dd className="truncate text-sm tabular">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function Table({ head, children, className }: { head: string[]; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto scrollbar-thin', className)}>
      <table className="w-full text-left text-xs">
        <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-1.5 font-medium first:pl-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">{children}</tbody>
      </table>
    </div>
  );
}

const Td = ({ children, className }: { children?: React.ReactNode; className?: string }) => (
  <td className={cn('px-2 py-1.5 align-top first:pl-0', className)}>{children ?? <span className="text-muted-foreground">—</span>}</td>
);

const Result = ({ result }: { result: string }) => (
  <Badge variant={result === 'pass' ? 'success' : result === 'fail' ? 'destructive' : 'secondary'}>{result}</Badge>
);

const yes = (v: boolean | null | undefined) => (v === null || v === undefined ? '—' : v ? 'yes' : 'no');
const ms = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${formatNumber(v, digits)} ms`;

function Collapsible({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        {label}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- sections

export const DECISION_TONE = { eligible: 'success', refused: 'warning', error: 'destructive', cancelled: 'secondary' } as const;
export const DECISION_LABEL = { eligible: t('Eligible'), refused: t('Refused'), error: t('Error'), cancelled: t('Stopped') } as const;

function Outcome({ report, files }: { report: DyadrrReport; files: SpotFiles | null }) {
  const decision = report.decision ?? 'error';
  const calibration = report.calibration;
  return (
    <Section id="outcome" title={t('Outcome')} icon={ScrollText}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={DECISION_TONE[decision] ?? 'secondary'} className="px-2 py-1 text-xs">
          {report.mode === 'merge' && decision === 'eligible' ? t('Merged and verified') : report.mode === 'dovi' && decision === 'eligible' ? t('Joined and verified') : DECISION_LABEL[decision] ?? decision}
        </Badge>
        {report.mode && <span className="text-xs text-muted-foreground">{t('dyadrr {mode}', { mode: report.mode })}</span>}
      </div>
      {decision === 'eligible' && <SummaryLine summary={report.summary} />}
      {(report.reasons ?? []).map((r) => (
        <div key={r.code} className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Code code={r.code} tone={decision === 'error' ? 'destructive' : 'warning'} />
            {!r.explanation && CODE_MEANINGS[r.code] && <span className="text-xs text-muted-foreground">{CODE_MEANINGS[r.code]}</span>}
          </div>
          <ExplainedCode code={r.code} message={r.message} explanation={r.explanation} />
          {files && <SpotClips report={report} code={r.code} files={files} />}
        </div>
      ))}
      <Facts
        items={[
          [t('Dyadrr'), report.dyadrr ?? '—'],
          [t('Duration'), report.durationMs != null ? `${formatNumber(report.durationMs / 1000, 1)} s` : '—'],
          [t('Started'), report.startedAt ? new Date(report.startedAt).toLocaleString(locale()) : '—'],
          [
            t('Calibration'),
            calibration ? `v${calibration.version}${calibration.provisional?.length ? ` · ${t('{n} provisional', { n: calibration.provisional.length })}` : ''}` : '—',
            calibration?.provisional?.length ? t('Provisional: {names}', { names: calibration.provisional.join(', ') }) : undefined,
          ],
          [t('Original language'), report.arguments?.originalLanguage ?? '—'],
          [t('Measured on'), report.roles?.measureLanguage?.language ?? report.measurement?.language ?? '—', report.roles?.measureLanguage?.reason],
          ...(report.tools ? (Object.entries(report.tools).map(([k, v]) => [k, v ?? '—']) as [string, string][]) : []),
        ]}
      />
      {calibration && (
        <Collapsible label={t('Calibration values')}>
          <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 font-mono text-[11px] sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(calibration.values ?? {}).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2">
                <span className={cn(calibration.provisional?.includes(k) ? 'text-warning' : 'text-muted-foreground')}>{k}</span>
                <span className="tabular">{String(v)}</span>
              </div>
            ))}
          </div>
        </Collapsible>
      )}
    </Section>
  );
}

const trackFlags = (tt: InputTrack) =>
  [tt.default && 'default', tt.forced && 'forced', tt.commentary && 'commentary', tt.visualImpaired && 'AD'].filter(Boolean).join(', ');

function FileCard({ file, role, index }: { file: InputFile; role: 'reference' | 'donor' | null; index: number }) {
  const video = file.video;
  const tracks = file.tracks ?? [];
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex min-w-0 items-center gap-2">
        <Badge variant="outline" className="shrink-0">
          {index === 0 ? 'A' : 'B'}
        </Badge>
        {role && (
          <Badge variant={role === 'reference' ? 'info' : 'success'} className="shrink-0">
            {role === 'reference' ? t('Video (reference)') : t('Italian (donor)')}
          </Badge>
        )}
        <span className="truncate text-sm font-medium" title={file.path}>
          {fileName(file.path)}
        </span>
      </div>
      <Facts
        items={[
          [t('Video'), video ? `${video.codec} ${video.width}×${video.height}` : '—'],
          ['HDR', video ? `${video.hdr}${video.dvProfile ? t(' · DV profile {dvProfile}', { dvProfile: video.dvProfile }) : ''}` : '—'],
          [t('Frame rate'), video ? `${video.fps.toFixed(3)} fps` : '—'],
          [t('Bitrate'), video?.bitrate ? formatBitrate(video.bitrate) : '—'],
          [t('Duration'), <Ms key="d" value={file.durationMs} />],
          [t('Size'), file.fingerprint ? formatBytes(file.fingerprint.size, 1) : '—'],
          [
            t('Integrity'),
            file.integrity ? <Result key="i" result={file.integrity.result} /> : '—',
            file.integrity?.detail,
          ],
          [t('Italian'), `${file.italianAudio ? 'audio' : t('no audio')}${file.italianSubtitles ? ' + subtitles' : ''}`],
        ]}
      />
      {tracks.length > 0 && (
        <Table head={['ID', t('Type'), t('Language'), t('Codec'), t('Channels'), t('Name'), t('Flags')]}>
          {tracks.map((tt) => (
            <tr key={tt.id} className={cn(tt.language === 'ita' || tt.language === 'it' ? 'bg-success/5' : '')}>
              <Td className="tabular">{tt.id}</Td>
              <Td>{tt.type}</Td>
              <Td>{tt.language}</Td>
              <Td>
                {tt.codec}
                {tt.profile && <span className="text-muted-foreground"> · {tt.profile}</span>}
              </Td>
              <Td>{tt.channels ? `${tt.channels}${tt.channelLayout ? ` (${tt.channelLayout})` : ''}` : undefined}</Td>
              <Td className="max-w-[16rem] truncate">{tt.name}</Td>
              <Td>{trackFlags(tt) || undefined}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function Files({ report }: { report: DyadrrReport }) {
  const inputs = report.inputs ?? [];
  const roleOf = (i: number) =>
    report.roles ? (report.roles.reference === i ? 'reference' : report.roles.donor === i ? 'donor' : null) : null;
  return (
    <Section id="files" title={t('Files')} icon={FileVideo}>
      {report.roles?.reason && <p className="text-xs text-muted-foreground">{t('Roles: {reason}', { reason: report.roles.reason })}</p>}
      {report.roles?.video && (
        <p className="text-xs text-muted-foreground">
          {t('Video comparison:')}{' '}<Result result={report.roles.video.result} /> {report.roles.video.detail}
        </p>
      )}
      {inputs.length === 0 && (report.arguments?.files ?? []).length > 0 && (
        <ul className="text-sm">
          {report.arguments!.files!.map((f) => (
            <li key={f} className="truncate" title={f}>
              {fileName(f)} <span className="text-muted-foreground">{t('(not read)')}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 2xl:grid-cols-2">
        {inputs.map((file, i) =>
          file ? (
            <FileCard key={i} file={file} role={roleOf(i)} index={i} />
          ) : (
            <p key={i} className="rounded-md border p-3 text-sm text-muted-foreground">
              {t('File')}{' '}{i === 0 ? 'A' : 'B'}{t(': not read')}</p>
          )
        )}
      </div>
    </Section>
  );
}

const checkOrder = (c: Check) => (c.result === 'fail' ? (c.blocking ? 0 : 1) : c.result === 'pass' ? 2 : 3);

function Checks({ checks }: { checks: Check[] }) {
  const sorted = [...checks].sort((a, b) => checkOrder(a) - checkOrder(b));
  return (
    <Section id="checks" title={t('Checks')} icon={ListChecks}>
      <Table head={[t('Check'), t('Result'), t('Blocking'), t('Code'), t('Measured'), t('Threshold'), t('Detail')]}>
        {sorted.map((c) => (
          <tr key={c.name} className={cn(c.result === 'fail' && (c.blocking ? 'bg-destructive/5' : 'bg-warning/5'))}>
            <Td className="font-mono">{c.name}</Td>
            <Td>
              <Result result={c.result} />
            </Td>
            <Td>{c.blocking ? 'yes' : 'no'}</Td>
            <Td>{c.code ? <Code code={c.code} /> : undefined}</Td>
            <Td className="tabular">{c.measured !== undefined ? String(c.measured) : undefined}</Td>
            <Td className="tabular">{c.threshold !== undefined ? String(c.threshold) : undefined}</Td>
            <Td className="min-w-48 wrap-break-word">{c.detail}</Td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

const VIDEO_RESULTS: Record<VideoMeasure['result'], { label: string; tone: 'success' | 'warning' | 'secondary' }> = {
  constant: { label: t('Constant'), tone: 'success' },
  changes: { label: t('Changes'), tone: 'warning' },
  insufficient: { label: t('Too few cuts'), tone: 'secondary' },
};

/** Dyadrr's video check: the scene cuts of the two videos, window by window */
function VideoCheck({ video }: { video: VideoMeasure }) {
  const result = VIDEO_RESULTS[video.result];
  const valid = video.windows.filter((w) => w.offsetMs !== null).length;
  return (
    <>
      <p className="text-xs font-medium">{t('Video check')}</p>
      <Facts
        items={[
          [t('Mode'), video.mode],
          [t('Result'), <Badge key="r" variant={result?.tone ?? 'secondary'}>{result?.label ?? video.result}</Badge>],
          [
            t('Video offset'),
            video.offsetMs !== null ? `${ms(video.offsetMs)} (${video.frames} ${t('frame(s))')}` : '—',
            t('Median of the valid windows'),
          ],
          [t('Valid windows'), `${valid} / ${video.windows.length}`, t('Windows with enough scene cuts matched between the two videos')],
        ]}
      />
      <Collapsible label={t('Video windows ({count})', { count: video.windows.length })}>
        <Table head={[t('Position'), t('Cuts'), t('Matched'), t('Offset')]}>
          {video.windows.map((w, i) => (
            <tr key={i}>
              <Td>
                <Ms value={w.positionMs} />
              </Td>
              <Td className="tabular">
                {w.referenceCuts} / {w.donorCuts}
              </Td>
              <Td className="tabular">{w.matched}</Td>
              <Td className="tabular">{w.offsetMs !== null ? ms(w.offsetMs, 1) : '—'}</Td>
            </tr>
          ))}
        </Table>
      </Collapsible>
    </>
  );
}

function Measure({ report }: { report: DyadrrReport }) {
  const m = report.measurement!;
  const transfer = m.transfer;
  return (
    <Section id="measure" title={t('Measure')} icon={Gauge}>
      <Facts
        items={[
          [t('Language'), m.language],
          [t('Tracks'), m.pair ? `${m.pair.referenceTrackId} → ${m.pair.donorTrackId}${m.pair.mix ? ` (${m.pair.mix})` : ''}` : '—', t('Reference track → donor track, signal used')],
          ['Offset S', m.offset ? ms(m.offset.offsetMs) : '—', t('Final offset, for mkvmerge --sync')],
          [t('Offset from'), m.offset?.source === 'video' ? t('the video') : t('the audio'), t('The video: its scene cuts, when the checkpoints disagree (video check)')],
          ['Anchor S', m.offset ? ms(m.offset.anchorMs) : '—'],
          [t('Median'), m.offset ? ms(m.offset.medianMs, 1) : '—', t('Median of the consistent checkpoints')],
          [t('Dispersion'), m.offset ? `${formatNumber(m.offset.dispersionMs, 1)} ms` : '—', t('Median absolute deviation of the consistent checkpoints')],
          [t('Speed ratio'), m.speedRatio != null ? m.speedRatio.toFixed(5) : '—'],
          [t('Drift'), m.drift ? `${formatNumber(m.drift.msPerHour, 2)} ms/h` : '—', m.drift ? t('{formatNumber} ms over {formatClock}', { formatNumber: formatNumber(m.drift.totalMs, 1), formatClock: formatClock(m.drift.spanMs) }) : undefined],
          [t('Coverage'), m.commonMaterial ? `${Math.round(m.commonMaterial.coverage * 100)}%` : '—'],
          [t('In common'), m.commonMaterial ? <span key="c"><Ms value={m.commonMaterial.startMs} /> – <Ms value={m.commonMaterial.endMs} /></span> : '—'],
          [
            t('Verified'),
            m.commonMaterial && m.commonMaterial.verifiedStartMs !== null ? (
              <span key="v">
                <Ms value={m.commonMaterial.verifiedStartMs} /> – <Ms value={m.commonMaterial.verifiedEndMs} />
              </span>
            ) : (
              '—'
            ),
            t('From the first to the last consistent checkpoint'),
          ],
          [
            t('Continues elsewhere'),
            m.commonMaterial?.continuesElsewhere
              ? [m.commonMaterial.continuesElsewhere.start && 'start', m.commonMaterial.continuesElsewhere.end && 'end'].filter(Boolean).join(', ') || 'no'
              : '—',
          ],
        ]}
      />
      {m.contradiction && (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs">
          <p className="font-medium">{t('Contradiction: {kind}', { kind: m.contradiction.kind })}</p>
          <ul className="mt-1 space-y-0.5">
            {m.contradiction.jumps.map((j, i) => (
              <li key={i} className="tabular">
                <Ms value={j.afterMs} /> → <Ms value={j.beforeMs} />: {ms(j.fromOffsetMs)} → {ms(j.toOffsetMs)} ({ms(j.amountMs, 1)}, {j.frames} {' '}{t('frame(s))')}</li>
            ))}
          </ul>
        </div>
      )}
      {m.video && <VideoCheck video={m.video} />}
      {(m.anchors ?? []).length > 0 && (
        <>
          <p className="text-xs font-medium">{t('Anchors')}</p>
          <Table head={[t('Position'), t('Outcome'), t('Offset'), 'NCC', t('Ratio')]}>
            {m.anchors.map((a, i) => (
              <tr key={i}>
                <Td>
                  <Ms value={a.positionMs} />
                </Td>
                <Td>
                  <Badge variant={a.outcome === 'accepted' || a.outcome === 'agrees' ? 'success' : a.outcome === 'shifted' ? 'info' : 'warning'}>{a.outcome}</Badge>
                </Td>
                <Td className="tabular">{ms(a.offsetMs)}</Td>
                <Td className="tabular">{a.ncc?.toFixed(3)}</Td>
                <Td className="tabular">{a.ratio?.toFixed(2)}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
      {(report.roles?.pairs ?? []).length > 0 && (
        <Collapsible label={t('Track pairs tried ({count})', { count: report.roles!.pairs!.length })}>
          <Table head={[t('Tracks'), t('Mix'), t('Position'), t('Offset'), 'NCC', t('Ratio')]}>
            {report.roles!.pairs!.map((p, i) => (
              <tr key={i}>
                <Td className="tabular">
                  {p.referenceTrackId} → {p.donorTrackId}
                </Td>
                <Td>{p.mix}</Td>
                <Td>
                  <Ms value={p.positionMs} />
                </Td>
                <Td className="tabular">{p.match ? ms(p.match.offsetMs) : t('no audio')}</Td>
                <Td className="tabular">{p.match?.ncc.toFixed(3)}</Td>
                <Td className="tabular">{p.match?.ratio.toFixed(2)}</Td>
              </tr>
            ))}
          </Table>
        </Collapsible>
      )}
      {transfer && (
        <>
          <p className="text-xs font-medium">{t('Italian transfer check (inside the Italian file)')}</p>
          <Facts
            items={[
              [t('Tracks'), `${transfer.measureTrackId} ↔ ${transfer.italianTrackId}`, t('Measuring-language track ↔ Italian track')],
              [t('Same format'), yes(transfer.sameFormat)],
              [t('Offset'), ms(transfer.offsetMs, 1)],
              [t('Sure peaks'), `${transfer.confident}${transfer.probes?.length ? ` of ${transfer.probes.length}` : ''}`],
            ]}
          />
          {(transfer.candidates ?? []).length > 1 && (
            <Table head={[t('Track'), t('Offset'), t('Sure peaks')]}>
              {transfer.candidates!.map((c) => (
                <tr key={c.trackId}>
                  <Td className="tabular">{c.trackId}</Td>
                  <Td className="tabular">{ms(c.offsetMs, 1)}</Td>
                  <Td className="tabular">{c.confident}</Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Section>
  );
}

const EDGE_CASE: Record<string, [string, string]> = {
  aligned: [t('Aligned'), t('Both files start (or end) together')],
  'reference-longer': [t('More video'), t('The better video has more here than the Italian file')],
  'donor-longer': [t('More Italian file'), t('The Italian file has more here than the better video')],
};

// In the plan, a time left null depends on a choice still to make
const PENDING = t('to choose');

function Edge({ label, edge }: { label: string; edge: PlanEdge }) {
  return (
    <div className="space-y-1 rounded-md border p-3">
      <p className="text-xs font-medium">{label}</p>
      <Facts
        className="sm:grid-cols-3 lg:grid-cols-3"
        items={[
          [t('Case'), EDGE_CASE[edge.case]?.[0] ?? edge.case, EDGE_CASE[edge.case]?.[1] ?? edge.case],
          [t('By'), `${formatNumber(edge.amountMs)} ms`],
          [t('Other intro/ending'), edge.mismatchMs ? `${formatNumber(edge.mismatchMs)} ms` : 'no', t('Italian outside the material in common')],
          [t('Cut'), <Ms key="c" value={edge.cutMs} empty={edge.mismatchMs ? PENDING : 'none'} />],
          [t('Without Italian'), edge.gapMs === null ? PENDING : `${formatNumber(edge.gapMs)} ms`],
          ...(edge.cutLevelDbfs !== undefined ? ([[t('Level at the cut'), edge.cutLevelDbfs === null ? '—' : `${edge.cutLevelDbfs.toFixed(1)} dBFS`]] as [string, string][]) : []),
          ...(edge.excess !== undefined
            ? ([[t('Past the video'), `${edge.excess ?? t('to choose')}${edge.excessMs ? ` · ${formatNumber(edge.excessMs)} ms` : ''}`]] as [string, string][])
            : []),
        ]}
      />
    </div>
  );
}

function PlanSection({ report }: { report: DyadrrReport }) {
  const plan = report.plan!;
  return (
    <Section id="plan" title={t('Plan')} icon={Route}>
      <Facts
        items={[
          ['Offset S', ms(plan.offsetMs)],
          [t('Film'), <span key="f"><Ms value={plan.film?.startMs} /> – <Ms value={plan.film?.endMs} /></span>],
          [t('Italian'), <span key="i"><Ms value={plan.italian?.startMs} empty={PENDING} /> – <Ms value={plan.italian?.endMs} empty={PENDING} /></span>],
          [
            t('Pending'),
            plan.pending?.length ? plan.pending.map((p) => MERGE_CHOICES[p as MergeChoiceName]?.label ?? p).join(', ') : 'none',
            plan.pending?.length ? plan.pending.map((p) => MERGE_CHOICES[p as MergeChoiceName]?.label ?? p).join(', ') : undefined,
          ],
        ]}
      />
      <div className="grid gap-3 lg:grid-cols-2">
        {plan.start && <Edge label={t('Start')} edge={plan.start} />}
        {plan.end && <Edge label={t('End')} edge={plan.end} />}
      </div>
      {(plan.audio ?? []).length > 0 && (
        <>
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <AudioLines className="h-3.5 w-3.5" /> {' '}{t('Italian audio')}</p>
          <Table head={[t('Track'), t('Name'), t('Role'), t('Taken'), t('From – to'), t('Why')]}>
            {plan.audio.map((a) => (
              <tr key={a.id}>
                <Td className="tabular">{a.id}</Td>
                <Td>{a.name}</Td>
                <Td>{a.role}</Td>
                <Td>{a.taken === null ? t('to choose') : yes(a.taken)}</Td>
                <Td>
                  <Ms value={a.startMs} empty={PENDING} /> – <Ms value={a.endMs} empty={PENDING} />
                </Td>
                <Td className="min-w-48">{a.reason}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
      {(plan.subtitles ?? []).length > 0 && (
        <>
          <p className="text-xs font-medium">{t('Subtitles of the Italian file')}</p>
          <Table head={[t('Track'), t('Language'), t('Name'), t('Kind'), t('Forced'), t('Taken'), t('Why')]}>
            {plan.subtitles.map((s) => (
              <tr key={s.id} className={cn(!s.taken && 'text-muted-foreground')}>
                <Td className="tabular">{s.id}</Td>
                <Td>{s.language}</Td>
                <Td>{s.name}</Td>
                <Td>{s.pgs ? 'PGS' : s.text ? 'text' : 'other'}</Td>
                <Td>{s.forced ? `yes${s.forcedBy ? ` (${s.forcedBy})` : ''}` : 'no'}</Td>
                <Td>{yes(s.taken)}</Td>
                <Td className="min-w-48">{s.reason}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
      {(plan.referenceItalianSubtitles ?? []).length > 0 && (
        <>
          <p className="text-xs font-medium">{t('Italian subtitles already in the better video')}</p>
          <Table head={[t('Track'), t('Name'), t('Forced'), t('Kept'), t('Why')]}>
            {plan.referenceItalianSubtitles.map((s) => (
              <tr key={s.id}>
                <Td className="tabular">{s.id}</Td>
                <Td>{s.name}</Td>
                <Td>{yes(s.forced)}</Td>
                <Td>{s.kept === null ? t('to choose') : yes(s.kept)}</Td>
                <Td>{s.reason}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}

const ORIGIN: Record<string, string> = { option: 'setting', env: 'environment', prompt: 'asked', default: 'default' };

function Choices({ report }: { report: DyadrrReport }) {
  const choices = report.choices ?? [];
  return (
    <Section id="choices" title={t('Choices')} icon={SlidersHorizontal}>
      <Table head={[t('Choice'), t('Status'), t('Value'), t('From'), t('What each value does')]}>
        {choices.map((c) => {
          const name = c.name as MergeChoiceName;
          return (
            <tr key={c.name} className={cn(!c.needed && 'text-muted-foreground')}>
              <Td>{MERGE_CHOICES[name]?.label ?? c.name}</Td>
              <Td>
                <Badge variant={c.status === 'pending' ? 'info' : c.status === 'decided' ? 'success' : 'secondary'}>{c.status}</Badge>
              </Td>
              <Td>{c.value ? choiceValueLabel(name, c.value) : undefined}</Td>
              <Td>{c.origin ? ORIGIN[c.origin] ?? c.origin : undefined}</Td>
              <Td className="min-w-[16rem]">
                {(c.effects ?? []).length ? (
                  <ul className="space-y-0.5">
                    {c.effects!.map((e) => (
                      <li key={e.value}>
                        <span className="font-medium">{choiceValueLabel(name, e.value)}</span>{t(': Italian')}{' '}<Ms value={e.italianStartMs} /> –{' '}
                        <Ms value={e.italianEndMs} />
                        {e.audioTrackIds && <span className="text-muted-foreground">  {t('· tracks {join}', { join: e.audioTrackIds.join(', ') || 'none' })}</span>}
                        {e.warnings.length > 0 && <span className="text-warning"> · {e.warnings.join(', ')}</span>}
                      </li>
                    ))}
                  </ul>
                ) : undefined}
              </Td>
            </tr>
          );
        })}
      </Table>
    </Section>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  analysis: t('Analysis'),
  plan: t('Plan'),
  build: t('Build'),
  verify: t('Verification'),
  inputs: t('Inputs'),
};

function Warnings({ report, files }: { report: DyadrrReport; files: SpotFiles | null }) {
  const warnings = report.warnings ?? [];
  const groups = new Map<string, typeof warnings>();
  for (const w of warnings) groups.set(w.source ?? 'other', [...(groups.get(w.source ?? 'other') ?? []), w]);
  return (
    <Section id="warnings" title={t('Warnings ({n})', { n: warnings.length })} icon={AlertTriangle}>
      {[...groups.entries()].map(([source, list]) => (
        <div key={source} className="space-y-1">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{SOURCE_LABEL[source] ?? source}</p>
          <ul className="space-y-1.5">
            {list.map((w, i) => (
              <li key={i} className="flex flex-wrap items-start gap-2 text-xs">
                <Code code={w.code} tone="warning" />
                <div className="min-w-0 flex-1 space-y-1">
                  {w.explanation ? (
                    <ExplainedCode code={w.code} message={w.message} explanation={w.explanation} size="xs" />
                  ) : (
                    <p className="wrap-break-word">
                      {w.message}
                      {w.value !== undefined && <span className="text-muted-foreground tabular"> · {formatNumber(w.value, 1)}</span>}
                    </p>
                  )}
                  {files && <SpotClips report={report} code={w.code} files={files} />}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

/** The programs Dyadrr ran, with what they said */
function Commands({ commands }: { commands: NonNullable<Output['build']>['commands'] }) {
  if (commands.length === 0) return null;
  return (
    <Collapsible label={`Commands (${commands.length})`}>
      <ul className="space-y-2">
        {commands.map((c, i) => (
          <li key={i} className="space-y-1 rounded-md border p-2 text-[11px]">
            <p className="flex items-center gap-2">
              <span className="font-medium">{c.tool}</span>
              <Badge variant={c.exitCode === 0 ? 'success' : c.exitCode === 1 ? 'warning' : 'destructive'}>
                {t('exit')}{' '}{c.exitCode ?? '—'}
              </Badge>
            </p>
            <pre className="whitespace-pre-wrap break-all font-mono text-muted-foreground">{c.args.join(' ')}</pre>
            {[...c.warnings, ...c.errors].map((m, j) => (
              <p key={j} className={j < c.warnings.length ? 'text-warning' : 'text-destructive'}>
                {m}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}

function MergeSection({ report }: { report: DyadrrReport }) {
  const output = report.output;
  const build = output?.build;
  const verification = output?.verification;
  return (
    <Section id="merge" title={t('Merge')} icon={Merge}>
      {report.expect && (
        <div className="space-y-1 text-xs">
          <p>
            {report.expect.scope === 'inputs'
              ? t('Same files as the confirmed analysis (--expect-scope inputs):')
              : t('Same as the confirmed analysis (--expect):')}{' '}
            <Result result={report.expect.result} />
          </p>
          {report.expect.differences.length > 0 && (
            <ul className="list-inside list-disc text-warning">
              {report.expect.differences.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {output ? (
        <>
          <Facts
            items={[
              [t('File'), fileName(output.path), output.path],
              [t('Delivered'), yes(output.delivered)],
              [t('Size'), output.sizeBytes ? formatBytes(output.sizeBytes, 1) : '—'],
              [t('Duration'), <Ms key="d" value={output.durationMs} />],
              [t('First cut'), <Ms key="s" value={build?.startCutMs} />],
              [t('Last cut'), <Ms key="e" value={build?.endCutMs} />],
              [t('Space'), build?.space ? t('{formatBytes} needed, {formatBytes2} free', { formatBytes: formatBytes(build.space.requiredBytes, 1), formatBytes2: formatBytes(build.space.availableBytes, 1) }) : '—'],
              [t('Inputs after'), output.inputs ? `${output.inputs.value} (${ORIGIN[output.inputs.origin] ?? output.inputs.origin})` : '—'],
            ]}
          />
          {(build?.tracks ?? []).length > 0 && (
            <>
              <p className="text-xs font-medium">{t('Tracks of the merged file')}</p>
              <Table head={['#', t('From'), t('Track'), t('Type'), t('Codec'), t('Language'), t('Name'), t('Flags'), t('Italian from – to')]}>
                {build!.tracks.map((tt, i) => (
                  <tr key={i} className={cn(tt.source === 'donor' && 'bg-success/5')}>
                    <Td className="tabular">{i}</Td>
                    <Td>{tt.source === 'donor' ? t('Italian file') : t('Video file')}</Td>
                    <Td className="tabular">{tt.sourceTrackId}</Td>
                    <Td>{tt.type}</Td>
                    <Td>{tt.codec}</Td>
                    <Td>{tt.language}</Td>
                    <Td>{tt.name}</Td>
                    <Td>{[tt.default && 'default', tt.forced && 'forced'].filter(Boolean).join(', ') || undefined}</Td>
                    <Td>
                      {tt.expectedStartMs != null ? (
                        <>
                          <Ms value={tt.expectedStartMs} /> – <Ms value={tt.expectedEndMs} />
                        </>
                      ) : undefined}
                    </Td>
                  </tr>
                ))}
              </Table>
            </>
          )}
          {(build?.droppedSubtitles ?? []).length > 0 && (
            <p className="text-xs text-warning">
              {t('Subtitles lost at the cuts:')}{' '}
              {build!.droppedSubtitles.map((d) => t('track {trackId} at {formatClock} ({edge})', { trackId: d.trackId, formatClock: formatClock(d.subtitleStartMs), edge: d.edge })).join(', ')}
            </p>
          )}
          {verification && (
            <>
              <p className="flex items-center gap-2 text-xs font-medium">
                {t('Verification')}{' '}<Result result={verification.result} />
              </p>
              <Table head={[t('Check'), t('Result'), t('Blocking'), t('Code'), t('Details')]}>
                {verification.checks.map((c) => (
                  <tr key={c.name}>
                    <Td className="font-mono">{c.name}</Td>
                    <Td>
                      <Result result={c.result} />
                    </Td>
                    <Td>{c.blocking ? 'yes' : 'no'}</Td>
                    <Td>{c.code ? <Code code={c.code} /> : undefined}</Td>
                    <Td className="min-w-48">{c.details.length ? c.details.join(' · ') : undefined}</Td>
                  </tr>
                ))}
              </Table>
              {verification.italian.length > 0 && (
                <Table head={[t('Italian track'), t('Codec'), t('Start (expected)'), t('End (expected)'), t('Tolerance')]}>
                  {verification.italian.map((tt) => (
                    <tr key={tt.trackId}>
                      <Td className="tabular">
                        
                        {t('{trackId} (from {sourceTrackId})', { trackId: tt.trackId, sourceTrackId: tt.sourceTrackId })}
                      </Td>
                      <Td>{tt.codec}</Td>
                      <Td>
                        <Ms value={tt.startMs} /> (<Ms value={tt.expectedStartMs} />)
                      </Td>
                      <Td>
                        <Ms value={tt.endMs} /> (<Ms value={tt.expectedEndMs} />)
                      </Td>
                      <Td className="tabular">{t('±{toleranceMs} ms', { toleranceMs: tt.toleranceMs })}</Td>
                    </tr>
                  ))}
                </Table>
              )}
              {verification.transfer && (
                <p className="text-xs text-muted-foreground">
                  
                  {t('Transfer in the merged file: {ms}, {confident} sure peak(s)', { ms: ms(verification.transfer.offsetMs, 1), confident: verification.transfer.confident })}
                </p>
              )}
            </>
          )}
          <Commands commands={build?.commands ?? []} />
          {output.inputs && output.inputs.deleted.length > 0 && (
            <p className="text-xs text-muted-foreground">{t('Deleted by Dyadrr: {map}', { map: output.inputs.deleted.map(fileName).join(', ') })}</p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No merged file: the merge stopped before building it.')}</p>
      )}
    </Section>
  );
}

const bars = (b: Bars | null) => (b ? `${b.top}/${b.bottom} · ${b.left}/${b.right}` : '—');
const edges = (e: { start: number; end: number } | null) => (e ? `${formatNumber(e.start)} / ${formatNumber(e.end)}` : '—');

/** The join for Dolby Vision 8.1 (#238, #271): whether the two videos go together, and the checks of the file */
function DoviSection({ report }: { report: DyadrrReport }) {
  const d = report.dovi!;
  const output = report.output;
  return (
    <Section id="dovi" title={t('Dolby Vision')} icon={Combine}>
      <Facts
        items={[
          [t('File'), output?.delivered ? fileName(output.path) : t('not delivered'), output?.path],
          [t('Dolby Vision taken from'), d.source ? t('profile {n}', { n: d.source.profile ?? '?' }) : '—'],
          [t('Levels'), d.source ? `${d.source.levels.join(', ')} (CM ${d.source.cmVersion})` : '—', t('What its metadata carry: 1 the brightness of each scene, 2 and 8 the trims, 5 the black bars')],
          [t('Frames'), `${d.videoFrames === null ? '—' : formatNumber(d.videoFrames)} / ${d.source ? formatNumber(d.source.frames) : '—'}`, t('Of the video / of the Dolby Vision')],
          [t('Offset'), d.offsetFrames === null ? '—' : t('{n} frames', { n: d.offsetFrames }), t('Frames of the video before the first one of the Dolby Vision')],
          [t('Added start / end'), edges(d.added), t('Frames of the video that had no Dolby Vision, at the start and at the end')],
          [t('Left out start / end'), edges(d.removed), t('Dolby Vision without a frame of the video, at the start and at the end')],
          [t('Black bars of the video'), bars(d.bars?.video ?? null), t('Top/bottom · left/right, in pixels')],
          [t('Black bars of the Dolby Vision'), bars(d.bars?.source ?? null), t('Top/bottom · left/right, in pixels')],
          [t('Space'), d.space ? t('{formatBytes} needed, {formatBytes2} free', { formatBytes: formatBytes(d.space.requiredBytes, 1), formatBytes2: formatBytes(d.space.availableBytes, 1) }) : '—'],
          ...(d.luminance
            ? ([
                [t('Brightness, difference'), formatNumber(d.luminance.meanDifference, 1), t('The one measured less the one the Dolby Vision says, scene by scene: in PQ, out of 4095')],
                [t('Brightness, correlation'), d.luminance.correlation === null ? '—' : formatNumber(d.luminance.correlation, 3), t('1: the scenes go up and down together')],
              ] as [string, string, string][])
            : []),
        ]}
      />
      {d.windows.length > 0 && (
        <Collapsible label={t('Scene changes compared ({n} stretches)', { n: d.windows.length })}>
          <Table head={[t('From'), t('To'), t('Cuts'), t('Matched'), t('Second best'), t('Offset'), t('Used'), t('Black bars')]}>
            {d.windows.map((w) => (
              <tr key={w.startMs}>
                <Td>
                  <Ms value={w.startMs} />
                </Td>
                <Td>
                  <Ms value={w.endMs} />
                </Td>
                <Td className="tabular">{w.cuts}</Td>
                <Td className="tabular">{w.matched}</Td>
                <Td className="tabular">{w.secondBest}</Td>
                <Td className="tabular">{w.offsetFrames}</Td>
                <Td>{yes(w.valid)}</Td>
                <Td className="tabular">{bars(w.bars)}</Td>
              </tr>
            ))}
          </Table>
        </Collapsible>
      )}
      {d.checks.length > 0 && (
        <Table head={[t('Check'), t('Result'), t('Details')]}>
          {d.checks.map((c) => (
            <tr key={c.name}>
              <Td className="font-mono">{c.name}</Td>
              <Td>
                <Result result={c.result} />
              </Td>
              <Td className="min-w-48">{c.details.length ? c.details.join(' · ') : undefined}</Td>
            </tr>
          ))}
        </Table>
      )}
      <Commands commands={d.commands} />
    </Section>
  );
}

// ---------------------------------------------------------------- page body

/** The sections there is something to show in, for the table of contents */
export const reportSections = (report: DyadrrReport, withFiles = false) =>
  [
    ['outcome', t('Outcome'), true],
    ['merge', t('Merge'), report.mode === 'merge'],
    ['dovi', t('Dolby Vision'), Boolean(report.dovi)],
    ['files', t('Files'), (report.inputs ?? []).length > 0 || (report.arguments?.files ?? []).length > 0],
    ['checks', t('Checks'), (report.checks ?? []).length > 0],
    ['ending', t('Film ending'), Boolean(report.measurement?.credits)],
    // The frames need the pair's files (#163)
    ['timeline', t('Timeline'), withFiles && timeline(report) !== null],
    ['checkpoints', t('Checkpoints'), Boolean(report.measurement)],
    ['measure', t('Measure'), Boolean(report.measurement)],
    ['plan', t('Plan'), Boolean(report.plan)],
    ['choices', t('Choices'), (report.choices ?? []).length > 0],
    ['warnings', t('Warnings'), (report.warnings ?? []).length > 0],
  ].filter(([, , shown]) => shown) as [string, string, true][];

/**
 * Dyadrr's report in sections: what it decided and why, then everything it measured. With the
 * pair's files, the points behind a refusal or a warning can be downloaded from both (#148).
 */
export function ReportView({
  report,
  files = null,
  onCreditsStart = null,
  onCommonBounds = null,
  savedMarks = [],
}: {
  report: DyadrrReport;
  files?: SpotFiles | null;
  /** Marks the start of the end credits by hand and saves it on the pair (#164, #175); null when it cannot be done now */
  onCreditsStart?: CreditsStartSetter | null;
  /** Marks the boundaries of the film in common by hand and saves them on the pair (#168, #175); null when it cannot be done now */
  onCommonBounds?: CommonBoundsSetter | null;
  /** The points saved on the pair and not analyzed yet, for the timeline (#175) */
  savedMarks?: TimelineMark[];
}) {
  const sections = reportSections(report, files !== null);
  const filmEnd =
    report.plan?.film?.endMs ??
    (report.roles && report.inputs?.[report.roles.reference]?.durationMs) ??
    report.inputs?.find(Boolean)?.durationMs ??
    null;
  return (
    <div className="space-y-4">
      {report.format !== undefined && report.format !== REPORT_FORMAT && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {t('Report format')}{' '}{report.format}{t(': this page reads format')}{' '}{REPORT_FORMAT}{t('. Some fields may be missing or mean something else; the raw JSON has everything.')}</div>
      )}
      <nav className="flex flex-wrap gap-1.5">
        {sections.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>
      {sections.map(([id]) => (
        <Fragment key={id}>
          {id === 'outcome' && <Outcome report={report} files={files} />}
          {id === 'merge' && <MergeSection report={report} />}
          {id === 'dovi' && <DoviSection report={report} />}
          {id === 'files' && <Files report={report} />}
          {id === 'checks' && <Checks checks={report.checks ?? []} />}
          {id === 'ending' && (
            <Section id="ending" title={t('Film ending')} icon={Flag}>
              <FilmEnding report={report} files={files} onCreditsStart={onCreditsStart} />
            </Section>
          )}
          {id === 'timeline' && files && (
            <Section id="timeline" title={t('Timeline')} icon={GalleryHorizontal}>
              <Timeline report={report} files={files} onCreditsStart={onCreditsStart} onCommonBounds={onCommonBounds} saved={savedMarks} />
            </Section>
          )}
          {id === 'checkpoints' && (
            <Section id="checkpoints" title={t('Checkpoints')} icon={Clapperboard}>
              <p className="text-xs text-muted-foreground">
                {t('Each point is a stretch of the better video looked for in the Italian file: how far from the offset S it matched (or how similar, NCC), on the better video\'s timeline. Points without a value matched nowhere or were silent.')}</p>
              <CheckpointChart measurement={report.measurement!} plan={report.plan ?? null} filmEndMs={filmEnd} />
            </Section>
          )}
          {id === 'measure' && <Measure report={report} />}
          {id === 'plan' && <PlanSection report={report} />}
          {id === 'choices' && <Choices report={report} />}
          {id === 'warnings' && <Warnings report={report} files={files} />}
        </Fragment>
      ))}
    </div>
  );
}
