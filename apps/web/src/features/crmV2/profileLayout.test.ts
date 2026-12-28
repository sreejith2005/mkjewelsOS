import { describe, expect, it } from "vitest";
import { balanceLanes } from "./profileLayout";

const ends = (start: number[], items: { key: string; height: number }[], plan: ReadonlyMap<string, number>) => { const out = [...start]; for (const item of items) out[plan.get(item.key)!]! += item.height; return out; };
const cards = (...heights: number[]) => heights.map((height, index) => ({ key: String(index), height }));

describe("the columns of the client profile", () => {
  it("fills the short columns first: the client whose page had holes", () => {
    // Head and contact, summary with tiles and tabs over two columns, likes to recent visit; then the groups of details.
    const start = [870, 660, 660, 990], items = cards(230, 200, 300, 170, 280, 440, 230, 230, 190, 160, 450);
    const out = ends(start, items, balanceLanes(start, items));
    expect(Math.max(...out) - Math.min(...out)).toBeLessThan(60);
  });
  it("puts everything beside a long column rather than under it", () => {
    const items = cards(200, 200, 200);
    expect(ends([2000, 300, 300], items, balanceLanes([2000, 300, 300], items))[0]).toBe(2000);
  });
  it("keeps the cards where they are for a small gain, and moves them for a large one", () => {
    const items = cards(100, 120);
    const before = new Map([["0", 0], ["1", 1]]);
    expect([...balanceLanes([20, 0], items, before)]).toEqual([...before]);
    expect(balanceLanes([0, 500], items, new Map([["0", 1], ["1", 1]])).get("0")).toBe(0);
  });
  it("knows that a card is taller in a narrow column", () => {
    const items = [{ key: "a", height: 100, heights: [300, 100] }, { key: "b", height: 120, heights: [120, 120] }];
    expect(balanceLanes([0, 0], items).get("a")).toBe(1);
  });
  it("places every card, also empty ones", () => expect(balanceLanes([0, 0], cards(0, 0, 50)).size).toBe(3));
});
