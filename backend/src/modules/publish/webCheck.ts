/**
 * What a file says against being a WEB-DL (issue #237): nothing in a file says that it is one, but a
 * disc leaves signs a streaming service never does. With one of them the film does not go on by itself.
 */
import type { MediaInfo } from '../../types/index.js';

/** Above these a video comes from a disc: the services stay well below (bits per second). */
const MAX_BITRATE = { hd: 25_000_000, uhd: 60_000_000 };

/** The signs of a disc in a file, "" when there is none: "MakeMKV, DTS-HD MA, PGS, 31 Mb/s". */
export const discSigns = (media: MediaInfo): string => {
  const signs: string[] = [];
  if (/makemkv/i.test(media.container?.encoder ?? '')) signs.push('MakeMKV');
  for (const { codec, profile } of media.audioTracks) {
    if (codec === 'truehd' || codec === 'mlp') signs.push('TrueHD');
    else if (codec === 'dts') signs.push(/^DTS-HD (MA|HRA)/i.exec(profile ?? '')?.[0] ?? 'DTS');
    else if (codec.startsWith('pcm_')) signs.push('PCM');
  }
  for (const { codec } of media.subtitles) {
    if (codec === 'hdmv_pgs_subtitle') signs.push('PGS');
    else if (codec === 'dvd_subtitle') signs.push('VobSub');
  }
  const video = media.videoTracks?.[0];
  if (video?.codec === 'mpeg2video') signs.push('MPEG-2');
  if (video?.codec === 'vc1') signs.push('VC-1');
  const bitrate = video?.bitrate ?? media.container?.bitrate ?? 0;
  const uhd = Boolean(video && (video.width >= 3200 || video.height >= 2160));
  if (bitrate > (uhd ? MAX_BITRATE.uhd : MAX_BITRATE.hd)) signs.push(`${Math.round(bitrate / 1_000_000)} Mb/s`);
  return [...new Set(signs)].join(', ');
};
