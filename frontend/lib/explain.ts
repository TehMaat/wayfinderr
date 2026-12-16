// Dyadrr's explanations (issue #192, TehMaat/dyadrr#91): next to the code and the technical
// message, every refusal and warning says what it means for the film, and an eligible pair has a
// summary. Dyadrr writes the sentence in English (`text`) and the numbers in `facts`, with a fixed
// `kind`: here the sentence is written again in the interface language. A kind this version does
// not know yet shows Dyadrr's English text.

import { lang, locale, t, tn } from '@/lib/i18n';

export type Fact = number | string | boolean | null | number[];

export interface Explanation {
  kind: string;
  text: string;
  facts: Record<string, Fact>;
  advice: { code: string; text: string } | null;
}

/** The sentence and the advice, in the interface language */
export interface Explained {
  text: string;
  advice: string | null;
}

// ---------------------------------------------------------------- forms

/** An instant of the film, h:mm:ss */
export function clock(ms: number): string {
  const total = Math.round(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${ms < 0 ? '-' : ''}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const decimal = (x: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(x);

/** A duration without sign: 40 ms, 1.5 s, 2 min 10 s, 1 h 5 min */
export function duration(ms: number): string {
  const a = Math.abs(ms);
  if (a < 1000) return `${Math.round(a)} ms`;
  if (a < 60_000) return `${decimal(a / 1000)} s`;
  const totalS = Math.round(a / 1000);
  if (totalS < 3600) {
    const m = Math.floor(totalS / 60);
    const s = totalS % 60;
    return s === 0 ? `${m} min` : `${m} min ${s} s`;
  }
  const totalMin = Math.round(a / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const percent = (fraction: number) => `${decimal(fraction * 100)}%`;

const num = (facts: Record<string, Fact>, key: string): number => {
  const v = facts[key];
  return typeof v === 'number' ? v : 0;
};
const str = (facts: Record<string, Fact>, key: string): string => {
  const v = facts[key];
  return typeof v === 'string' ? v : '';
};

const LANGUAGES: Record<string, string> = {
  eng: 'English',
  fra: 'French',
  deu: 'German',
  spa: 'Spanish',
  por: 'Portuguese',
  jpn: 'Japanese',
  kor: 'Korean',
  zho: 'Chinese',
  rus: 'Russian',
};
const LANGUAGES_IT: Record<string, string> = {
  eng: 'inglese',
  fra: 'francese',
  deu: 'tedesco',
  spa: 'spagnolo',
  por: 'portoghese',
  jpn: 'giapponese',
  kor: 'coreano',
  zho: 'cinese',
  rus: 'russo',
};
/** A language code as a name, in the interface language */
const languageName = (code: Fact) => {
  if (typeof code !== 'string' || !code) return t('measuring language');
  return (lang() === 'it' ? LANGUAGES_IT : LANGUAGES)[code] ?? code;
};

/** How much an offset between voice and lips shows (Dyadrr's lipSync) */
const lipSyncText = (value: Fact) =>
  value === 'unnoticed' ? t('not noticeable')
  : value === 'noticeable' ? t('someone watching the lips may notice it')
  : value === 'noticed' ? t('noticeable: voice and lips do not match')
  : '';

const ADVICE: Record<string, () => string> = {
  'fix-language-tag': () => t('If a track has the wrong language, fix its tag (mkvpropedit) and analyze again.'),
  'keep-original-language': () => t('Rip the Italian disc again keeping the English or the original-language audio.'),
  'look-for-other-edition': () => t('Look for the same edition of the film as the better video.'),
  'check-same-film': () => t('Check that the two files are the same film.'),
  'try-video-check-merge': () => t('Try the video check set to merge: if the picture has a single offset, the merge can follow it.'),
  'set-common-start': () => t('If the opening really differs, mark where the film in common starts.'),
  'set-common-end': () => t('If the ending really differs, mark where the film in common ends.'),
  'set-credits-start': () => t('If the end credits start elsewhere, mark where.'),
  'common-end-before-credits': () =>
    t('The picture has too few scene cuts at the end to check the offset there: if those are the end credits, mark where the film in common ends before them.'),
};

// ---------------------------------------------------------------- sentences

type Sentence = (f: Record<string, Fact>) => string;

const SENTENCES: Record<string, Sentence> = {
  // Refusals
  'no-italian-audio': () => t('Neither file has an audio track tagged Italian: if one of them is Italian, its language tag is wrong.'),
  'both-italian-audio': () => t('Both files already have Italian audio: there is nothing to add.'),
  'no-common-language': () =>
    t('The Italian file has no other audio language in common with the better video (usually English): the offset cannot be measured.'),
  'donor-better-video': (f) =>
    t('The Italian file already has the better video ({donor} against {reference}): keep that one, there is nothing to merge.', {
      donor: str(f, 'donorVideo'),
      reference: str(f, 'referenceVideo'),
    }),
  'different-frame-rates': (f) =>
    t('The two videos run at different speeds ({donor} fps against {reference}): the Italian would slip by {slip} every hour, and Dyadrr does not change speed.', {
      donor: decimal(num(f, 'donorFps')),
      reference: decimal(num(f, 'referenceFps')),
      slip: duration(num(f, 'slipMsPerHour')),
    }),
  'different-speed': (f) =>
    t('The two files run at slightly different speeds ({percent}%): the Italian would slip by {slip} every hour. Dyadrr does not change speed.', {
      percent: decimal(num(f, 'fasterPercent')),
      slip: duration(num(f, 'slipMsPerHour')),
    }),
  'pal-speedup': (f) =>
    (f.faster === 'donor'
      ? t('One file comes from a PAL master: the Italian file runs {percent}% faster ({donor} against {reference}). Dyadrr does not change speed.', {
          percent: decimal(num(f, 'fasterPercent')),
          donor: clock(num(f, 'donorDurationMs')),
          reference: clock(num(f, 'referenceDurationMs')),
        })
      : t('One file comes from a PAL master: the better video runs {percent}% faster ({reference} against {donor}). Dyadrr does not change speed.', {
          percent: decimal(num(f, 'fasterPercent')),
          donor: clock(num(f, 'donorDurationMs')),
          reference: clock(num(f, 'referenceDurationMs')),
        })),
  'ambiguous-match': () =>
    t('The audio looks alike in several places equally well (repeated music, silence): Dyadrr cannot tell which one is right.'),
  'no-match': (f) =>
    t('No stretch of the {language} audio sounds alike in the two files: they may not be the same film, or the two tracks have different mixes.', {
      language: languageName(f.language),
    }),
  'offset-too-large': (f) =>
    (f.later === 'donor'
      ? t('In the Italian file the film starts {offset} later than in the better video, more than the {max} Dyadrr accepts: a very long intro or extra material at the start.', {
          offset: duration(num(f, 'offsetMs')),
          max: duration(num(f, 'maxOffsetMs')),
        })
      : t('In the better video the film starts {offset} later than in the Italian file, more than the {max} Dyadrr accepts: a very long intro or extra material at the start.', {
          offset: duration(num(f, 'offsetMs')),
          max: duration(num(f, 'maxOffsetMs')),
        })),
  'donor-has-more': (f) =>
    t('Between {after} and {before} the Italian file has {amount} more: from there the same frame comes {amount} later in it. Probably another edition (a longer or added scene).', {
      after: clock(num(f, 'afterMs')),
      before: clock(num(f, 'beforeMs')),
      amount: duration(num(f, 'amountMs')),
    }),
  'reference-has-more': (f) =>
    t('Between {after} and {before} the better video has {amount} that the Italian file lacks: there the Italian would be missing. Probably another edition (a scene cut in the Italian).', {
      after: clock(num(f, 'afterMs')),
      before: clock(num(f, 'beforeMs')),
      amount: duration(num(f, 'amountMs')),
    }),
  'small-shift': (f) =>
    tn(Math.round(Number(f.frames)),
      'Between {after} and {before} the Italian slips by {n} frame ({amount}): a retouched cut or a splice in the master, not a scene.',
      'Between {after} and {before} the Italian slips by {n} frames ({amount}): a retouched cut or a splice in the master, not a scene.', {
        after: clock(num(f, 'afterMs')),
        before: clock(num(f, 'beforeMs')),
        amount: duration(num(f, 'amountMs')),
      }),
  'several-cuts': (f) => {
    const donor = num(f, 'donorMoreMs');
    const reference = num(f, 'referenceMoreMs');
    const params = { n: num(f, 'jumps'), at: times(f.atMs), donor: duration(donor), reference: duration(reference) };
    if (donor > 0 && reference > 0) {
      return t('The offset changes {n} times along the film (at {at}): in all the Italian file has {donor} more and the better video {reference} more. Probably another edition.', params);
    }
    return donor > 0
      ? t('The offset changes {n} times along the film (at {at}): in all the Italian file has {donor} more. Probably another edition.', params)
      : t('The offset changes {n} times along the film (at {at}): in all the better video has {reference} more. Probably another edition.', params);
  },
  'small-shifts': (f) =>
    t('The Italian slips {n} times along the film (at {at}), by up to {largest}: retouched cuts or splices in the master, not scenes.', {
      n: num(f, 'jumps'),
      at: times(f.atMs),
      largest: duration(num(f, 'largestMs')),
    }),
  'erratic-offset': (f) =>
    tn(Number(f.points),
      'The offset jumps back and forth with no pattern ({n} point away from it): more likely a different mix of the audio than a different cut.',
      'The offset jumps back and forth with no pattern ({n} points away from it): more likely a different mix of the audio than a different cut.'),
  'different-opening': (f) =>
    t('Before {at} the two files are {delta} apart for {outside}: a different opening or an extra prologue.', {
      at: clock(num(f, 'boundaryMs')),
      delta: duration(num(f, 'deltaMs')),
      outside: duration(num(f, 'outsideMs')),
    }),
  'different-ending': (f) =>
    t('After {at} the two files go on {delta} apart for {outside}: a different ending or an extra epilogue.', {
      at: clock(num(f, 'boundaryMs')),
      delta: duration(num(f, 'deltaMs')),
      outside: duration(num(f, 'outsideMs')),
    }),
  'reference-only-material': (f) =>
    num(f, 'count') > 1
      ? tn(Number(f.count) - 1,
          'At {at} (and in {n} more point) the better video has audio that is nowhere in the Italian file: a scene the Italian lacks, or different music.',
          'At {at} (and in {n} more points) the better video has audio that is nowhere in the Italian file: a scene the Italian lacks, or different music.',
          { at: clock(num(f, 'firstAtMs')) })
      : t('At {at} the better video has audio that is nowhere in the Italian file: a scene the Italian lacks, or different music.', {
          at: clock(num(f, 'firstAtMs')),
        }),
  drift: (f) =>
    t('The Italian slides by {perHour} every hour against the better video: a slightly different speed. By the end of the film it would be {total} off.', {
      perHour: duration(num(f, 'msPerHourAbs')),
      total: duration(num(f, 'totalMs')),
    }),
  'too-few-checkpoints': (f) => {
    const parts = [
      ...(num(f, 'confirming') < num(f, 'minimum')
        ? [t('only {n} points confirm the offset ({minimum} needed)', { n: num(f, 'confirming'), minimum: num(f, 'minimum') })]
        : []),
      ...(typeof f.maxGapMs === 'number' ? [t('nothing confirms it for {gap}', { gap: duration(f.maxGapMs) })] : []),
      ...(f.missingStart ? [t('nothing confirms it in the first {percent}% of the film in common', { percent: num(f, 'edgePercent') })] : []),
      ...(f.missingEnd ? [t('nothing confirms it in the last {percent}%', { percent: num(f, 'edgePercent') })] : []),
    ];
    const text = parts.join('; ');
    return t('{what}: too much silence or music to trust the alignment.', { what: text.charAt(0).toUpperCase() + text.slice(1) });
  },
  'low-coverage': (f) =>
    (f.creditsExcluded
      ? t('The two files have only {percent} of the film in common ({common} of {film}, without the end credits): very different editions, or not the same film.', {
          percent: percent(num(f, 'coverage')),
          common: duration(num(f, 'commonMs')),
          film: duration(num(f, 'filmMs')),
        })
      : t('The two files have only {percent} of the film in common ({common} of {film}): very different editions, or not the same film.', {
          percent: percent(num(f, 'coverage')),
          common: duration(num(f, 'commonMs')),
          film: duration(num(f, 'filmMs')),
        })),
  'ending-without-italian': (f) =>
    (typeof f.italianEndMs === 'number'
      ? t('The Italian stops at {end}, {missing} before the end credits start ({credits}): the end of the film would have no Italian.', {
          end: clock(f.italianEndMs),
          missing: duration(num(f, 'missingMs')),
          credits: clock(num(f, 'creditsStartMs')),
        })
      : t('With any value of {choice} the Italian stops at least {missing} before the end credits start ({credits}): the end of the film would have no Italian.', {
          choice: str(f, 'choice'),
          missing: duration(num(f, 'missingMs')),
          credits: clock(num(f, 'creditsStartMs')),
        })),

  // Warnings
  'original-language-not-common': (f) =>
    t('The original language ({original}) is not in both files: the offset is measured on {language}, which works as well if the two tracks are the same dub.', {
      original: str(f, 'originalLanguage') || '?',
      language: languageName(f.language),
    }),
  'video-quality-uncertain': (f) =>
    t('The two videos have the same resolution, HDR and codec, but the Italian file\'s has a {percent}% higher bitrate: the one kept may not be the better.', {
      percent: Math.round(num(f, 'excess') * 100),
    }),
  'measure-mix-differs': (f) =>
    t('The two {language} tracks are only moderately alike: probably different mixes. The offset holds, with less margin than usual.', {
      language: languageName(f.language),
    }),
  'main-tracks-disagree': (f) =>
    t('The main tracks give an offset {difference} away from the one used (measured on other tracks, such as commentaries): if the main tracks are right, the Italian is off by that much, {lipSync}.', {
      difference: duration(num(f, 'differenceMs')),
      lipSync: lipSyncText(f.lipSync),
    }),
  'offset-from-video': (f) =>
    t('The audio tracks disagree, the picture does not: the offset comes from the picture ({offset}). The measuring tracks are up to {largest} away from it; the Italian keeps the sync it has on its own disc.', {
      offset: duration(num(f, 'offsetMs')),
      largest: duration(num(f, 'largestMs')),
    }),
  'common-boundary-extended': (f) =>
    (f.side === 'start'
      ? t('The start you marked at {at} is beyond the measured one: {unchecked} of film are taken as common without a check.', {
          at: clock(num(f, 'givenMs')),
          unchecked: duration(num(f, 'uncheckedMs')),
        })
      : t('The end you marked at {at} is beyond the measured one: {unchecked} of film are taken as common without a check.', {
          at: clock(num(f, 'givenMs')),
          unchecked: duration(num(f, 'uncheckedMs')),
        })),
  'common-boundary-ignored': (f) => {
    const why = f.why === 'contradicted' ? t('the film goes on at another offset in between')
      : f.why === 'no-room' ? t('the two files have no film in common beyond {at}', { at: clock(num(f, 'measuredMs')) })
      : t('it is outside the measured film in common');
    const params = { at: clock(num(f, 'givenMs')), why, measured: clock(num(f, 'measuredMs')) };
    return f.side === 'start'
      ? t('The start you marked at {at} is not used: {why}. The measured one at {measured} stays.', params)
      : t('The end you marked at {at} is not used: {why}. The measured one at {measured} stays.', params);
  },
  'italian-cut-at-start': (f) =>
    t('Before {at} {what} (other logos or opening): the Italian starts there, and the first {outside} have none.', {
      at: clock(num(f, 'boundaryMs')),
      what: differs(f.what),
      outside: duration(num(f, 'outsideMs')),
    }),
  'italian-cut-at-end': (f) =>
    t('After {at} {what} (other credits, outro or logos): the Italian stops there, and the last {outside} have none.', {
      at: clock(num(f, 'boundaryMs')),
      what: differs(f.what),
      outside: duration(num(f, 'outsideMs')),
    }),
  'subframe-jumps': (f) =>
    tn(Number(f.count),
      'In {n} stretch the Italian is off by up to {largest}: {lipSync}.',
      'In {n} stretches the Italian is off by up to {largest}: {lipSync}.', {
        largest: duration(num(f, 'largestMs')),
        lipSync: lipSyncText(f.lipSync),
      }),
  'many-inconclusive': (f) =>
    t('{percent} of the points ({count} of {total}) fall on silence or music: the check covers less of the film than usual.', {
      percent: percent(num(f, 'count') / Math.max(1, num(f, 'total'))),
      count: num(f, 'count'),
      total: num(f, 'total'),
    }),
  'italian-unverified': (f) =>
    t('On the Italian disc the Italian could not be compared with the {language}: its sync with the picture is taken on trust.', {
      language: languageName(f.language),
    }),
  'italian-off-on-donor': (f) =>
    t('Already on the Italian disc the Italian is {offset} off the {language}: it stays so in the merged file, {lipSync}.', {
      offset: duration(num(f, 'offsetMs')),
      language: languageName(f.language),
      lipSync: lipSyncText(f.lipSync),
    }),
  'credits-start-differs': (f) =>
    t('The end credits start you marked ({given}) is {difference} from where Dyadrr finds them ({measured}): yours is used.', {
      given: clock(num(f, 'givenMs')),
      measured: clock(num(f, 'measuredMs')),
      difference: duration(num(f, 'givenMs') - num(f, 'measuredMs')),
    }),
  'italian-track-skipped': (f) =>
    (str(f, 'name')
      ? t('Italian track {id} ("{name}") is left out: only the main one is taken.', { id: num(f, 'trackId'), name: str(f, 'name') })
      : t('Italian track {id} is left out: only the main one is taken.', { id: num(f, 'trackId') })),
  'italian-over-different-intro': (f) =>
    t('The first {duration} of Italian are kept over an intro that differs in the better video: there they are not in sync.', {
      duration: duration(num(f, 'durationMs')),
    }),
  'italian-over-different-ending': (f) =>
    t('The last {duration} of Italian are kept over an ending that differs in the better video: there they are not in sync.', {
      duration: duration(num(f, 'durationMs')),
    }),
  'italian-past-video-end': (f) =>
    t('{duration} of Italian go on after the end of the video (kept).', { duration: duration(num(f, 'durationMs')) }),
  'no-italian-at-start': (f) => t('The first {duration} of the film have no Italian.', { duration: duration(num(f, 'durationMs')) }),
  'no-italian-at-end': (f) => t('The last {duration} of the film have no Italian.', { duration: duration(num(f, 'durationMs')) }),
  'abrupt-start': (f) =>
    t('The Italian starts at {at} in the middle of a sound ({level} dBFS): the first instant sounds cut.', {
      at: clock(num(f, 'atMs')),
      level: decimal(num(f, 'levelDbfs')),
    }),
  'italian-subs-dropped': (f) =>
    t('Italian subtitle track {id} is in a format that cannot be carried over (such as VobSub): it is left out.', { id: num(f, 'trackId') }),
  'reference-has-italian-subs': (f) =>
    (f.kept === null || f.kept === undefined
      ? tn(Number(f.count), 'The better video already has {n} Italian subtitle track: to keep or drop.', 'The better video already has {n} Italian subtitle tracks: to keep or drop.')
      : f.kept
        ? tn(Number(f.count), 'The better video already has {n} Italian subtitle track: kept, after those of the Italian file.', 'The better video already has {n} Italian subtitle tracks: kept, after those of the Italian file.')
        : tn(Number(f.count), 'The better video already has {n} Italian subtitle track: dropped.', 'The better video already has {n} Italian subtitle tracks: dropped.')),
  'no-forced-italian-subs': () =>
    t('The better video has forced subtitles (for lines in a foreign language) in another language, and the Italian file has none in Italian: those lines will have no Italian subtitles.'),
  'sdr-subs-on-hdr': () => t('The Italian subtitles come from an SDR disc and go over an HDR video: some players show them too bright.'),
  'subtitles-dropped-at-cut': (f) =>
    tn(Number(f.count),
      '{n} subtitle on screen right at a cut is lost (at {at}).',
      '{n} subtitles on screen right at a cut are lost (the first at {at}).',
      { at: clock(num(f, 'firstAtMs')) }),
  'mkvmerge-warning': () => t('mkvmerge reported something and went on: the file is made and checked; the technical message says what.'),
  'italian-off-in-output': (f) =>
    t('In the merged file the Italian is {offset} off the original audio: {lipSync}.', {
      offset: duration(num(f, 'offsetMs')),
      lipSync: lipSyncText(f.lipSync),
    }),
  'output-unverified': () =>
    t('In the merged file the Italian could not be compared again with the original audio: the check after the merge is missing.'),
  'input-not-deleted': (f) =>
    t('{file} was not deleted (changed since it was read, or not deletable): it stays where it is.', { file: str(f, 'file') }),

  // Summaries of an eligible pair
  'same-cut': (f) =>
    t('Same cut: {move}; {common}, {confirming} of {checkpoints} points agree.', {
      move: move(num(f, 'offsetMs')),
      common: common(f),
      confirming: num(f, 'confirming'),
      checkpoints: num(f, 'checkpoints'),
    }),
  'same-picture': (f) =>
    t('Same picture: {move}, at the offset of the video; {common}.', { move: move(num(f, 'offsetMs')), common: common(f) }),
};

function times(list: Fact): string {
  return Array.isArray(list) ? list.map(clock).join(', ') : '';
}

function differs(what: Fact): string {
  switch (what) {
    case 'video':
      return t('the picture differs');
    case 'end credits music':
      return t('the end credits music differs');
    case 'end credits pictures':
      return t('the end credits pictures differ');
    default:
      return t('the two files differ');
  }
}

function move(offsetMs: number): string {
  if (offsetMs === 0) return t('the Italian stays where it is');
  return offsetMs > 0
    ? t('the Italian is moved {amount} later', { amount: duration(offsetMs) })
    : t('the Italian is moved {amount} earlier', { amount: duration(offsetMs) });
}

function common(f: Record<string, Fact>): string {
  return f.creditsExcluded
    ? t('{percent} of the film in common (without the end credits)', { percent: percent(num(f, 'coverage')) })
    : t('{percent} of the film in common', { percent: percent(num(f, 'coverage')) });
}

/** The sentence and the advice of an explanation or a summary, in the interface language */
export function explained(e: Explanation | null | undefined): Explained | null {
  if (!e || typeof e !== 'object') return null;
  const sentence = SENTENCES[e.kind];
  const facts = e.facts ?? {};
  const text = sentence ? sentence(facts) : e.text;
  const adviceCode = e.advice?.code;
  const advice = adviceCode ? (ADVICE[adviceCode]?.() ?? e.advice?.text ?? null) : null;
  return { text, advice };
}

/** The kinds this version writes in the interface language (the rest show Dyadrr's English) */
export const KNOWN_KINDS = Object.keys(SENTENCES);
export const KNOWN_ADVICE = Object.keys(ADVICE);
