const ranges = (letter: string, numbers: number[]): string => {
  const name = (n: number) => `${letter}${String(n).padStart(2, '0')}`;
  const runs: [number, number][] = [];
  for (const n of numbers) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? name(a) : `${name(a)}${b === a + 1 ? ', ' : '–'}${name(b)}`)).join(', ');
};

/** Episodes in few words: "E01–E03, E05". */
export const episodeRanges = (episodes: number[]): string => ranges('E', episodes);

/** Seasons in few words: "S01–S03, S05". */
export const seasonRanges = (seasons: number[]): string => ranges('S', seasons);
