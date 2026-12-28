import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { balanceLanes, FILL } from "./profileLayout";

/** A card of the page. `at` is its column, or its first and last, for each number of columns; without it the card goes where there is room. */
export type LaneCard = Readonly<{ key: string; node: ReactNode; at?: Readonly<Partial<Record<2 | 3 | 4, number | readonly [number, number]>>> }>;
type Place = Readonly<{ from: number; to: number; top: number; height: number; fill: number }>;
const GAP = 16;

const useLanes = (): Readonly<{ count: 1 | 2 | 3 | 4; columns: string; small: boolean }> => {
  const four = useMediaQuery("(min-width: 1536px)"), three = useMediaQuery("(min-width: 1280px)"), two = useMediaQuery("(min-width: 1024px)"), pair = useMediaQuery("(min-width: 700px)");
  return four ? { count: 4, columns: "20rem minmax(0,1fr) minmax(0,1fr) 21rem", small: false }
    : three ? { count: 3, columns: "18.5rem minmax(0,1fr) 19rem", small: false }
    : two ? { count: 2, columns: "19rem minmax(0,1fr)", small: false }
    : pair ? { count: 2, columns: "minmax(0,1fr) minmax(0,1fr)", small: true } : { count: 1, columns: "", small: true };
};

/**
 * The client profile's cards in columns without holes (owner, 2026-12-28). Every client has different cards, so their heights
 * are measured: the main ones keep their column, the others go where the page is shortest, and the bottoms are lined up.
 * The cards stay in one order in the page, which is also the order on a phone. `moment` says when they may be placed anew;
 * after the person pressed something they stay in their column and only move up or down.
 */
export function ProfileLanes({ cards, moment }: { cards: readonly LaneCard[]; moment: string }) {
  const { count, columns, small } = useLanes();
  const box = useRef<HTMLDivElement>(null);
  const [places, setPlaces] = useState<Readonly<Record<string, Place>>>({});
  const shown = useRef(places); shown.current = places;
  const kept = useRef({ key: "", lanes: new Map<string, number>(), known: new Map<string, number[]>(), touched: false, rounds: 0 });
  const id = `${count}|${small}|${moment}`;
  const fixed = (card: LaneCard) => {
    const at = small && count === 2 ? (["head", "summary", "views"].includes(card.key) ? [0, 1] as const : undefined) : count === 1 ? undefined : card.at?.[count];
    return at === undefined ? null : typeof at === "number" ? [at, at] as const : at;
  };

  const place = useRef(() => {});
  place.current = () => {
    const node = box.current;
    if (!node || count === 1) { if (Object.keys(shown.current).length) setPlaces({}); return; }
    const heights = new Map<string, number>(), grows = new Set<string>();
    for (const child of node.children) {
      const key = (child as HTMLElement).dataset.card!;
      // What was added under a card is read from the card, so its real height is known at any moment.
      const card = child.firstElementChild!.lastElementChild;
      const added = card?.matches(".ds-card") ? Math.max(0, parseFloat(getComputedStyle(card).paddingBottom) - parseFloat(getComputedStyle(card).paddingTop)) : 0;
      if (card?.matches(".ds-card")) grows.add(key);
      heights.set(key, Math.ceil((child.firstElementChild as HTMLElement).getBoundingClientRect().height) - Math.round(added));
    }
    // Nothing is measured where nothing is drawn (tests, a hidden tab): the cards then simply follow each other.
    if (![...heights.values()].some((height) => height > 0)) return;
    const state = kept.current;
    if (state.key !== id) kept.current = { key: id, lanes: new Map(), known: new Map(), touched: false, rounds: 0 };
    const ends = Array.from({ length: count }, () => 0);
    const next: Record<string, Place> = {};
    const put = (key: string, from: number, to: number) => {
      const height = Math.max(0, heights.get(key) ?? 0);
      const top = Math.max(...ends.slice(from, to + 1));
      next[key] = { from, to, top, height, fill: 0 };
      if (height) for (let lane = from; lane <= to; lane += 1) ends[lane] = top + height + GAP;
    };
    const free: LaneCard[] = [];
    for (const card of cards) { const at = fixed(card); if (at) put(card.key, at[0], at[1]); else free.push(card); }
    const { lanes, known } = kept.current;
    // A card is taller in a narrow column: what was seen there is remembered until its content changes.
    const twins = count === 4 ? [[0], [1, 2], [1, 2], [3]] : Array.from({ length: count }, (_lane, lane) => [lane]);
    for (const card of free) {
      const lane = shown.current[card.key]?.from, height = (heights.get(card.key) ?? 0) && heights.get(card.key)! + GAP;
      if (lane === undefined || lane >= count) continue;
      const seen = known.get(card.key) ?? [];
      if (seen[lane] !== undefined && Math.abs(seen[lane]! - height) > 3) seen.length = 0;
      for (const twin of twins[lane]!) seen[twin] = height;
      known.set(card.key, seen);
    }
    if (!kept.current.touched && kept.current.rounds < 40) {
      kept.current.rounds += 1;
      const found = balanceLanes(ends, free.map((card) => ({ key: card.key, height: heights.get(card.key) ? heights.get(card.key)! + GAP : 0, heights: known.get(card.key) ?? [] })), lanes);
      lanes.clear(); for (const [key, lane] of found) lanes.set(key, lane);
    }
    // One card alone under the tabs takes both columns.
    const middle = free.filter((card) => heights.get(card.key) && [1, 2].includes(lanes.get(card.key) ?? -1));
    if (count === 4 && middle.length === 1) { put(middle[0]!.key, 1, 2); free.splice(free.indexOf(middle[0]!), 1); }
    for (const card of free) put(card.key, ...(() => { const lane = Math.min(count - 1, lanes.get(card.key) ?? ends.indexOf(Math.min(...ends))); lanes.set(card.key, lane); return [lane, lane] as const; })());
    // The last few lines of difference go into the cards themselves, a little in each.
    const bottom = Math.max(...ends);
    for (let lane = 0; lane < count; lane += 1) {
      const column = Object.entries(next).filter(([key, item]) => item.height && grows.has(key) && item.from === lane && item.to === lane).sort((a, b) => a[1].top - b[1].top);
      const each = column.length ? Math.min(FILL, Math.floor((bottom - ends[lane]!) / column.length)) : 0;
      for (const [key, item] of column) {
        next[key] = { ...item, top: item.top + column.filter(([, other]) => other.top < item.top).length * each, fill: each };
      }
      // One that does not grow moves down with those above it.
      for (const [key, item] of Object.entries(next)) if (!grows.has(key) && item.from === lane && item.to === lane) next[key] = { ...item, top: item.top + column.filter(([, other]) => other.top < item.top).length * each };
    }
    // The tabs' card over two columns takes what is left in both, unless a great deal is.
    const left = Math.min(...[1, 2].map((lane) => bottom - Math.max(0, ...Object.values(next).filter((item) => item.height && item.from <= lane && item.to >= lane).map((item) => item.top + item.height + item.fill + GAP))));
    if (count === 4 && grows.has("views") && left > 0 && left <= 160) {
      const views = next.views!;
      for (const [key, item] of Object.entries(next)) if (item.top > views.top && (item.from === 1 || item.from === 2)) next[key] = { ...item, top: item.top + left };
      next.views = { ...views, fill: left };
    }
    if (JSON.stringify(next) !== JSON.stringify(shown.current)) setPlaces(next);
  };
  useLayoutEffect(() => place.current());
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => place.current());
    for (const child of node.children) observer.observe(child.firstElementChild!);
    return () => observer.disconnect();
  }, [id, cards.map((card) => card.key).join()]);

  const touched = () => { kept.current.touched = true; };
  const style = (card: LaneCard): CSSProperties | undefined => {
    if (count === 1) return undefined;
    const at = places[card.key], first = fixed(card);
    if (!at) return { gridColumn: first ? `${first[0] + 1} / ${first[1] + 2}` : undefined };
    return { gridColumn: `${at.from + 1} / ${at.to + 2}`, gridRow: `${at.top + 1} / span ${Math.max(1, at.height + at.fill)}`, ["--fill" as string]: `${at.fill}px` };
  };
  const placed = count > 1 && Object.keys(places).length > 0;
  return (
    <div className={count === 1 ? "space-y-4" : "grid items-start gap-x-4"} onKeyDownCapture={touched} onPointerDownCapture={touched} ref={box}
      style={count === 1 ? undefined : { gridTemplateColumns: columns, ...(placed ? { gridAutoRows: "1px" } : { rowGap: GAP }) }}>
      {cards.map((card) => <div className="lane-card min-w-0 empty:hidden" data-card={card.key} key={card.key} style={style(card)}><div className="flow-root">{card.node}</div></div>)}
    </div>
  );
}
