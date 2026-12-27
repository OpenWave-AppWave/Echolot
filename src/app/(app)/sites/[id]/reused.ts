/** Keeps the last result per key in this process. It is given again within `ms` only when the caller allows it; a failed one is dropped. */
export function reused<T>(ms: number) {
  const last = new Map<string, { at: number; result: Promise<T> }>();
  return (key: string, work: () => Promise<T>, allowed: boolean, now = Date.now()) => {
    const known = last.get(key);
    if (allowed && known && now - known.at < ms) return known.result;
    // Nothing outlives its time: a new measurement brings a new key.
    for (const [old, { at }] of last) if (now - at >= ms) last.delete(old);
    const result = work();
    last.set(key, { at: now, result });
    result.catch(() => last.get(key)?.result === result && last.delete(key));
    return result;
  };
}
