/**
 * The name a WEB-DL film arrives with (issue #237), read with a template the user can change:
 * "{titolo}_{anno}.{servizio}" reads "Il Faro Spento_2021.Amazon.mkv".
 *
 * The films ripped from the discs arrive in the same folder, so the name must be the one of a WEB-DL
 * beyond doubt: it ends with its service, and after it only a suffix ("_1", "_2": the two videos of a
 * Dolby Vision pair, #238).
 */
import { editionOf } from '../../services/ripper/releaseName.js';
import { escape, readable, Service, servicesPattern, serviceTag, tokensIn } from './episodeName.js';

export const DEFAULT_FILM_TEMPLATE = '{titolo}_{anno}.{servizio}';

type Part = 'title' | 'year' | 'service';

/** The parts of the template, with their name in English and in Italian. */
const PARTS: Record<string, Part> = { titolo: 'title', title: 'title', anno: 'year', year: 'year', servizio: 'service', service: 'service' };

// The service is what tells a WEB-DL from a rip
const tokensOf = (template: string) => tokensIn(template, PARTS, { title: '{titolo}', service: '{servizio}' });

export const checkFilmTemplate = (template: string): void => void tokensOf(template);

export interface FilmName {
  title: string;
  year: number | null;
  /** As the file writes it. */
  service: string;
  /** Its tag, "" when the service is not in the table. */
  tag: string;
  suffix: string;
}

/** What a release name writes where the service would be: "Il Faro Spento_2021.1080p.mkv" is no service. */
const NOT_A_SERVICE = /^(\d+[pi]?|[48]k|uhd|hd|sd|hdr\d*|dv|blu-?ray|bd.*|br-?rip|dvd.*|remux|web.*|hdtv.*|hybrid|[xh]26\d|hevc|avc|ita|eng|multi|subs?|proper|repack|cd\d+|disc.*|part.*|sample|trailer)$/i;

const patternOf = (template: string, service: string): RegExp => {
  const source = tokensOf(template)
    .map((token) => {
      if ('text' in token) return escape(token.text);
      if (token.part === 'title') return '(?<title>.+?)';
      return token.part === 'year' ? '\\(?(?<year>(?:18|19|20)\\d{2})\\)?' : `(?<service>${service})`;
    })
    .join('');
  return new RegExp(`^${source}(?<suffix>[\\s_-].*)?$`, 'iu');
};

/**
 * Reads the name of a file (with or without .mkv); null when it is not the one of a WEB-DL. A
 * service that is not in the table is taken too, without its tag: the file says more (webCheck.ts).
 */
export const parseFilmName = (filename: string, template: string, services: Service[]): FilmName | null => {
  const name = filename.replace(/\.mkv$/i, '').normalize('NFC');
  for (const service of [...(services.length ? [servicesPattern(services)] : []), "[\\p{L}\\p{N}+&' ]+"]) {
    const g = patternOf(template, service).exec(name)?.groups;
    const title = readable(g?.title ?? '');
    if (!g || !title || NOT_A_SERVICE.test(g.service.trim())) continue;
    if (!serviceTag(g.service, services) && editionOf([g.service])) continue;
    return { title, year: g.year ? Number(g.year) : null, service: g.service.trim(), tag: serviceTag(g.service, services), suffix: g.suffix ?? '' };
  }
  return null;
};

/** The service a name ends with when the rest does not follow the template, "" when there is none. */
export const strayService = (filename: string, services: Service[]): string => {
  if (!services.length) return '';
  return new RegExp(`[._](${services.map((s) => escape(s.name)).join('|')})(?:_\\d)?$`, 'iu').exec(filename.replace(/\.mkv$/i, ''))?.[1] ?? '';
};
