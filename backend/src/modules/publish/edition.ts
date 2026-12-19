/**
 * The version (edition) a release name says after the film's title: Extended, Director's Cut...
 * Ported from bookrr's internal/edition (issue #206): the plan offers it, never chooses it by
 * itself. The list of versions is the backend's release/name.ts VERSIONS.
 */

/** A name as lower-case words, apostrophes dropped: "Director’s.Cut" -> ["directors", "cut"]. */
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Whether two versions give the same release name ("Director's Cut", "directors cut"). */
export const sameEdition = (a: string, b: string): boolean => words(a).join('.') === words(b).join('.');

// The editions a release name can say, the first that matches wins ("Extended Director's Cut" is a Director's Cut)
const EDITIONS: { re: RegExp; version: string }[] = [
  { re: /\bdirectors? ?cut\b/, version: "Director's Cut" },
  { re: /\bfinal ?cut\b/, version: 'Final Cut' },
  { re: /\bextended\b/, version: 'Extended' },
  { re: /\bunrated\b/, version: 'Unrated' },
  { re: /\buncut\b/, version: 'Uncut' },
  { re: /\bspecial edition\b/, version: 'Special Edition' },
  { re: /\b(\d+(st|nd|rd|th) )?anniversary( edition)?\b/, version: 'Anniversary Edition' },
  { re: /\bremastered\b/, version: 'Remastered' },
  { re: /\bimax\b/, version: 'IMAX' },
  { re: /\btheatrical( cut| edition)?\b/, version: 'Theatrical' },
];

/**
 * The version a release name says after the film's title (one of titles, when the name starts
 * with it), "" when it says none: "Orbita.Silenziosa.2010.Extended.Cut.2160p" -> "Extended". The
 * words of the title are never taken for a version ("The.Final.Cut.2004").
 */
export const editionOf = (name: string, ...titles: string[]): string => {
  let w = words(name);
  for (const title of titles) {
    const tw = words(title);
    if (tw.length === 0 || tw.length > w.length) continue;
    if (tw.every((x, i) => w[i] === x)) {
      w = w.slice(tw.length);
      break;
    }
  }
  const text = w.join(' ');
  return EDITIONS.find((e) => e.re.test(text))?.version ?? '';
};
