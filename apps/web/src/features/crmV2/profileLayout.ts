/** The most a card grows to line up the bottoms, in pixels: more would look like a hole inside it. */
export const FILL = 40;
/** A card and how tall it is; `heights` where it is known for a column of its own width. */
type Item = Readonly<{ key: string; height: number; heights?: readonly (number | undefined)[] }>;

/**
 * Which column each card goes to, so that the columns end as evenly as they can: the tallest first into the shortest column,
 * then single moves and swaps while they help. `before` keeps the present arrangement unless the new one is clearly better.
 */
export function balanceLanes(start: readonly number[], items: readonly Item[], before: ReadonlyMap<string, number> = new Map()): ReadonlyMap<string, number> {
  const tall = (item: Item, lane: number) => item.heights?.[lane] ?? item.height;
  const ends = (plan: ReadonlyMap<string, number>) => { const out = [...start]; for (const item of items) out[plan.get(item.key)!]! += tall(item, plan.get(item.key)!); return out; };
  const score = (plan: ReadonlyMap<string, number>) => ends(plan).reduce((sum, end) => sum + end * end, 0);
  const spread = (plan: ReadonlyMap<string, number>) => { const out = ends(plan); return Math.max(...out) - Math.min(...out); };
  const plan = new Map<string, number>(); const now = [...start];
  for (const item of [...items].sort((a, b) => b.height - a.height)) { const lane = now.indexOf(Math.min(...now)); plan.set(item.key, lane); now[lane]! += tall(item, lane); }
  for (let round = 0; round < 40; round += 1) {
    let best = score(plan), change: (() => void) | null = null;
    const attempt = (moves: readonly (readonly [string, number])[]) => {
      const old = moves.map(([key]) => [key, plan.get(key)!] as const);
      for (const [key, lane] of moves) plan.set(key, lane);
      const value = score(plan);
      for (const [key, lane] of old) plan.set(key, lane);
      if (value < best - 1) { best = value; change = () => { for (const [key, lane] of moves) plan.set(key, lane); }; }
    };
    items.forEach((item, index) => {
      start.forEach((_end, lane) => { if (lane !== plan.get(item.key)) attempt([[item.key, lane]]); });
      for (const other of items.slice(index + 1)) if (plan.get(other.key) !== plan.get(item.key)) attempt([[item.key, plan.get(other.key)!], [other.key, plan.get(item.key)!]]);
    });
    if (!change) break;
    (change as () => void)();
  }
  if (items.every((item) => before.has(item.key)) && spread(before) - spread(plan) < 24) return new Map(items.map((item) => [item.key, before.get(item.key)!]));
  return plan;
}
