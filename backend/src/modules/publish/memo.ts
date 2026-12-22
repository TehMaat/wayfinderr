/**
 * Remembers the results of a function of a text (issue #213): the names and the qualities of the
 * torrents are read again at every request of the missing films, thousands of them, and never
 * change. Past max texts it starts again from none, so it cannot grow without end.
 */
export const memo = <T>(fn: (s: string) => T, max: number): ((s: string) => T) => {
  const known = new Map<string, T>();
  return (s) => {
    const hit = known.get(s);
    if (hit !== undefined) return hit;
    const v = fn(s);
    if (known.size >= max) known.clear();
    known.set(s, v);
    return v;
  };
};
