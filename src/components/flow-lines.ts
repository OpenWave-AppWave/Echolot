// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
/** What FlowMap draws and marks, without React or the DOM. All positions are in px from the map's own top left corner. */
export type Point = [x: number, y: number];
export type FlowBox = { left: number; right: number; top: number; bottom: number };
/** Where things stand: `y` is the middle of a row's first line, `left` and `right` the edges of the row. */
export type FlowPlaces = {
  wide: boolean;
  card: FlowBox;
  sources: { id: string; right: number; y: number }[];
  steps: { box: FlowBox; y: number }[];
  results: { id: string; left: number; y: number }[];
};
/** `steps[i]` joins step i with step i + 1. */
export type FlowLines = { sources: Record<string, Point[]>; steps: Point[][]; results: Record<string, Point[]> };

/** The x of the one line below 48rem; the map keeps 24 px free for it. */
const EDGE = 6;

/** A line never makes a step smaller than 16 px: it meets the card level with the nearest row instead. */
function level(y: number, rows: { y: number }[]) {
  const nearest = rows.reduce((best, row) => (Math.abs(row.y - y) < Math.abs(best - y) ? row.y : best), Infinity);
  return Math.abs(nearest - y) < 16 ? nearest : y;
}

/** Right angles only, and no crossings: every line of a side shares one upright in the middle of its gap. */
export function flowLines({ wide, card, sources, steps, results }: FlowPlaces): FlowLines {
  if (!steps.length) return { sources: {}, steps: [], results: {} };
  const into = wide ? level(steps[0].y, sources) : steps[0].y;
  const out = wide ? level(steps[steps.length - 1].y, results) : steps[steps.length - 1].y;
  const way = (points: Point[]) => points.filter(([x, y], i) => !i || x !== points[i - 1][0] || y !== points[i - 1][1]);
  return {
    sources: Object.fromEntries(
      sources.map(({ id, right, y }) => {
        const upright = wide ? (right + card.left) / 2 : EDGE;
        return [id, way([[wide ? right + 4 : EDGE, y], [upright, y], [upright, into], [card.left, into]])];
      }),
    ),
    steps: steps.slice(1).map(({ box }, i) => {
      const x = (box.left + box.right) / 2;
      return [[x, steps[i].box.bottom + 3], [x, box.top - 2]];
    }),
    results: Object.fromEntries(
      results.map(({ id, left, y }) => {
        const upright = wide ? (card.right + left) / 2 : EDGE;
        return [id, way([[wide ? card.right : card.left, out], [upright, out], [upright, y], [left + 4, y]])];
      }),
    ),
  };
}

/** The frames of a square that travels a line at an even pace: `offset` is the share of the way behind it. */
export function travel(points: Point[]) {
  const lengths = points.map(([x, y], i) => (i ? Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) : 0));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let behind = 0;
  return points.map(([x, y], i) => ({ transform: `translate(${x}px, ${y}px)`, offset: total ? Math.min(1, (behind += lengths[i]) / total) : i / Math.max(1, points.length - 1) }));
}

/** The other end of a row's way: the results a source feeds, or the sources a result rests on; none for a step. */
export function flowEnds(id: string, sources: { id: string; feeds: string[] }[]): string[] {
  const source = sources.find((row) => row.id === id);
  return source ? source.feeds : sources.filter((row) => row.feeds.includes(id)).map((row) => row.id);
}
