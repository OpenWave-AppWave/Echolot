/**
 * Keeps what was put together from stored rows, in this process, until those rows change. `version`: read before the work,
 * so a write during it makes the next caller do it again. One result per key, those of the `most` last used keys; one that
 * failed is not kept. Whoever gets it shares it with others and must not change it.
 */
export function kept<T>(most: number) {
  const last = new Map<string, { version: string; result: Promise<T> }>();
  return (key: string, version: string, work: () => Promise<T>): Promise<T> => {
    const known = last.get(key);
    last.delete(key);
    const one = known?.version === version ? known : { version, result: work() };
    last.set(key, one);
    if (last.size > most) last.delete(last.keys().next().value!);
    if (one !== known) one.result.catch(() => last.get(key) === one && last.delete(key));
    return one.result;
  };
}

/** Asks once for everybody who came in the same turn. The question is put after the last of them, so nobody gets an older answer than their own. */
export function together<T>(ask: (key: string) => Promise<T>) {
  const waiting = new Map<string, Promise<T>>();
  return (key: string): Promise<T> => {
    const known = waiting.get(key);
    if (known) return known;
    const asked = new Promise<void>((resolve) => setImmediate(resolve)).then(() => {
      waiting.delete(key);
      return ask(key);
    });
    waiting.set(key, asked);
    return asked;
  };
}
