/**
 * The name an episode arrives with (issue #236), read with a template the user can change:
 * "{serie}_{SxxExx}_{episodio}.{servizio}" reads "La Costa Lunga_S01E02_Il faro.Amazon.mkv".
 *
 * Everything hangs on SxxExx. The title before it may hold underscores (a downloader writes them for
 * the dots of "S.Q.U.A.D."), the title of the episode may hold dots or be missing, and after the last
 * part any suffix is allowed ("_1", "_2": the two videos of a Dolby Vision pair, #238).
 */

export class NameTemplateError extends Error {}

export const DEFAULT_EPISODE_TEMPLATE = '{serie}_{SxxExx}_{episodio}.{servizio}';

/** The parts of the template, with their name in English and in Italian. */
const PARTS: Record<string, Part> = {
  serie: 'series',
  series: 'series',
  sxxexx: 'code',
  episodio: 'title',
  episode: 'title',
  servizio: 'service',
  service: 'service',
  anno: 'year',
  year: 'year',
};
type Part = 'series' | 'code' | 'title' | 'service' | 'year';

/** A streaming service: its name in the files and its tag in a release name. */
export interface Service {
  name: string;
  tag: string;
}

export const DEFAULT_SERVICES = [
  'Amazon = AMZN',
  'Prime Video = AMZN',
  'Netflix = NF',
  'Disney+ = DSNP',
  'Apple TV+ = ATVP',
  'HBO Max = HMAX',
  'Max = MAX',
  'Paramount+ = PMTP',
  'Discovery+ = DSCP',
  'Crunchyroll = CR',
  'NOW = NOW',
  'RaiPlay = RAI',
].join('\n');

/** The table of the services: one "Name = TAG" a line (or split by commas, in the environment). */
export const parseServices = (text: string): Service[] => {
  const out: Service[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/[\n,]/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^(.+?)\s*=\s*([A-Za-z0-9]+)$/.exec(line);
    if (!m) throw new NameTemplateError(`not "Name = TAG": ${line}`);
    const key = serviceKey(m[1]);
    if (!key) throw new NameTemplateError(`not "Name = TAG": ${line}`);
    if (seen.has(key)) throw new NameTemplateError(`the service is there twice: ${m[1]}`);
    seen.add(key);
    out.push({ name: m[1], tag: m[2].toUpperCase() });
  }
  return out;
};

export const servicesText = (services: Service[]) => services.map((s) => `${s.name} = ${s.tag}`).join('\n');

/** "Disney+" and "disney +" are the same, "Disney" is not. */
export const serviceKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, '');

/** The tag of a service as a file writes it, by its name or by the tag itself; "" when it is not in the table. */
export const serviceTag = (service: string, services: Service[]): string => {
  const key = serviceKey(service);
  if (!key) return '';
  return (services.find((s) => serviceKey(s.name) === key) ?? services.find((s) => s.tag.toLowerCase() === key))?.tag ?? '';
};

export interface EpisodeName {
  /** The title of the series as the file writes it. */
  series: string;
  year: number | null;
  season: number;
  episode: number;
  /** The last one of a file with more episodes (S01E01E02). */
  episodeEnd: number | null;
  title: string;
  service: string;
  suffix: string;
}

export const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SEPARATORS = /^[\s._]+$/;

export type Token<P> = { part: P } | { text: string };

/** A template in its pieces, with the parts it can have; throws NameTemplateError when it cannot be used. */
export const tokensIn = <P extends string>(template: string, parts: Record<string, P>, needed: Partial<Record<P, string>>): Token<P>[] => {
  const tokens: Token<P>[] = [];
  const seen = new Set<P>();
  for (const piece of template.trim().replace(/\.mkv$/i, '').split(/(\{[^{}]*\})/).filter(Boolean)) {
    const m = /^\{([^{}]*)\}$/.exec(piece);
    if (!m) {
      if (/[{}]/.test(piece)) throw new NameTemplateError(`a brace without its pair: ${piece}`);
      if (/[/\\]/.test(piece)) throw new NameTemplateError('it is the name of the file, without folders');
      tokens.push({ text: piece });
      continue;
    }
    const part = parts[m[1].trim().toLowerCase()];
    if (!part) throw new NameTemplateError(`unknown part: ${piece}`);
    if (seen.has(part)) throw new NameTemplateError(`${piece} is there twice`);
    const last = tokens[tokens.length - 1];
    if (last && 'part' in last) throw new NameTemplateError(`something must split ${piece} from the part before it`);
    seen.add(part);
    tokens.push({ part });
  }
  for (const [part, shown] of Object.entries(needed)) if (!seen.has(part as P)) throw new NameTemplateError(`the template needs ${shown}`);
  return tokens;
};

const tokensOf = (template: string) => tokensIn(template, PARTS, { series: '{serie}', code: '{SxxExx}' });

/** The services of the table by name or by tag, the longest first, to look for one in a name. */
export const servicesPattern = (services: Service[]) =>
  [...services.map((s) => s.name), ...services.map((s) => s.tag)]
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|');

export const checkEpisodeTemplate = (template: string): void => void tokensOf(template);

const CODE = 'S(?<season>\\d{1,3})[ ._]?E(?<episode>\\d{1,4})(?:-?E(?<end>\\d{1,4}))?(?!\\d)';

/** The expression of a template; with `services`, only a service of the table is taken. */
const patternOf = (tokens: Token<Part>[], services: Service[] | null): RegExp => {
  const nextToCode = (i: number) => [tokens[i - 1], tokens[i + 1]].some((t) => t && 'part' in t && t.part === 'code');
  const literal = (i: number, text: string) => (SEPARATORS.test(text) && nextToCode(i) ? '[\\s._]+' : escape(text));
  let source = '';
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if ('text' in token) {
      const next = tokens[i + 1];
      // A file without the title of the episode: "La Costa Lunga_S01E02.Amazon.mkv"
      if (next && 'part' in next && next.part === 'title') {
        source += `(?:${literal(i, token.text)}(?<title>.+))?`;
        i++;
      } else source += literal(i, token.text);
      continue;
    }
    switch (token.part) {
      case 'series':
        source += '(?<series>.+?)';
        break;
      case 'code':
        source += CODE;
        break;
      case 'title':
        source += '(?<title>.+?)';
        break;
      case 'year':
        source += '\\(?(?<year>(?:19|20)\\d{2})\\)?';
        break;
      case 'service':
        source += services
          ? `(?<service>${servicesPattern(services)})`
          : '(?<service>[^._]+)';
    }
  }
  // "Now.Faro Play" is not the service Now with a suffix: after a dot there is another name
  return new RegExp(`^${source}(?<suffix>[${services ? '' : '.'}\\s_-].*)?$`, 'iu');
};

/** Reads the name of a file (with or without .mkv); null when it does not follow the template. */
export const parseEpisodeName = (filename: string, template: string, services: Service[]): EpisodeName | null => {
  const name = filename.replace(/\.mkv$/i, '').normalize('NFC');
  const tokens = tokensOf(template);
  const patterns = [...(services.length ? [patternOf(tokens, services)] : []), patternOf(tokens, null)];
  for (const pattern of patterns) {
    const g = pattern.exec(name)?.groups;
    if (!g) continue;
    const series = g.series.replace(/^[\s._]+|[\s._]+$/g, '');
    if (!series) continue;
    const episode = Number(g.episode);
    const end = g.end ? Number(g.end) : null;
    return {
      series,
      year: g.year ? Number(g.year) : null,
      season: Number(g.season),
      episode,
      episodeEnd: end !== null && end > episode ? end : null,
      title: readable((g.title ?? '').trim()),
      service: (g.service ?? '').trim(),
      suffix: g.suffix ?? '',
    };
  }
  return null;
};

/**
 * A title as a person writes it: the underscores among single letters were dots ("F_A_R_O_" ->
 * "F.A.R.O."), the others were signs or spaces; dots are spaces only in a title that has none.
 */
export const readable = (title: string): string => {
  let out = title.replace(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}][_.]){1,}[\p{L}\p{N}](?![\p{L}\p{N}])[_.]?/gu, (m) => {
    const letters = m.split(/[_.]/).filter(Boolean);
    return letters.length > 1 && letters.every((l) => /\p{L}/u.test(l)) ? `${letters.join('.')}.` : m;
  });
  out = out.replace(/_/g, ' ');
  if (!/\s/.test(out.trim())) out = out.replace(/\.(?=[\p{L}\p{N}]{2})/gu, ' ');
  return out.replace(/\s+/g, ' ').trim();
};

/** The ways to ask TMDB for a series, the likeliest first. */
export const seriesQueries = (series: string): string[] => {
  const shown = readable(series);
  const initials = shown.replace(/(?:[\p{L}\p{N}]\.){2,}/gu, (m) => m.replace(/\./g, ''));
  return [...new Set([shown, initials, series.replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim()])].filter(Boolean);
};

const two = (n: number) => String(n).padStart(2, '0');

/** "S01E02", "S01E01E02" for a file with two. */
export const episodeCode = (e: { season: number; episode: number; episodeEnd: number | null }) =>
  `S${two(e.season)}E${two(e.episode)}${e.episodeEnd ? `E${two(e.episodeEnd)}` : ''}`;
