/**
 * Full discs (the Blu-ray as it is: BDMV folder or ISO) among the releases of the indexers, ported
 * from bookrr's internal/unit3d/fulldisc.go (issue #206). Their names rarely say "Full Disc", and
 * "BluRay" alone is also in the names of the encodes and of the remuxes.
 */
import { parseRelease, qualityOf, type Quality } from './release.js';

// A value is a whole word, as in release.ts
const rx = (body: string) => new RegExp(`(?:^|[^a-z0-9])(${body})(?:$|[^a-z])`);

/** What only a disc says: "BD50", "BDFull", "Full Disc", "BDMV", "COMPLETE.UHD.BLURAY". */
const discMarkRe = rx('bd[ .-]?(?:25|50|66|100)|bd[ .-]?full|full[ .-]?disc|bdmv|complete[ .-](?:uhd[ .-])?blu-?ray');
/** What a disc never says: an encoder, a remux, a rip, a web source. */
const notDiscRe = rx('remux|[hx][ .]?26[45]|x26[45]|bd-?rip|br-?rip|hd-?rip|dvd-?rip|web-?dl|web-?rip|hdtv|xvid|divx|av1|upscal(?:e|ed)?|mkv|mp4');
const discBluRayRe = rx('blu-?ray|bd');
/** The video of a Blu-ray as its names write it, without an encoder. */
const discCodecRe = rx('avc|hevc|vc-?1|mpeg-?2');

const GIB = 2 ** 30;
/** Sizes past which a "BluRay AVC/HEVC" with no encoder in the name is a disc: a BD25 holds a 1080p film in about 20 GB, a UHD disc is a BD50 at least. */
const DISC_MIN_SIZE = 15 * GIB;
const UHD_DISC_MIN_SIZE = 35 * GIB;

/**
 * Whether a release is a full disc, from its name, its size (0 if unknown) and whether its
 * indexer files it under Movies/BluRay (2050 for Newznab and Torznab).
 */
export const fullDisc = (name: string, size: number, bluRayCategory: boolean): boolean => {
  const s = name.trim().toLowerCase();
  if (notDiscRe.test(s)) return false;
  if (discMarkRe.test(s)) return true;
  if (!discBluRayRe.test(s) && !(bluRayCategory && discCodecRe.test(s))) return false;
  if (bluRayCategory) return true;
  if (!discCodecRe.test(s)) return false;
  return size >= (parseRelease(s).resolution === '2160p' ? UHD_DISC_MIN_SIZE : DISC_MIN_SIZE);
};

/** The quality of a full disc found on an indexer, typed "Full Disc" whatever its name says. */
export const discQuality = (name: string): Quality => qualityOf(name, 'Full Disc', '', '');
