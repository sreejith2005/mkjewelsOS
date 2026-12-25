import { describe, expect, it } from "vitest";
import { MAX_ZOOM, place, scaleOf, start, turn, zoomAt } from "./crop";

const tall = { width: 600, height: 1200 }; const frame = 300;
describe("placing a profile photo", () => {
  it("starts with the whole width, a little above the middle", () => {
    const at = start(tall, frame);
    expect(scaleOf(tall, frame, at.zoom)).toBe(0.5); expect(at.x).toBe(0); expect(at.y).toBe(50);
  });
  it("never leaves a gap at an edge", () => {
    expect(place(tall, frame, { x: 80, y: 999, zoom: 1, turns: 0 })).toEqual({ x: 0, y: 150, zoom: 1, turns: 0 });
    expect(place(tall, frame, { x: -999, y: -999, zoom: 2, turns: 0 })).toEqual({ x: -150, y: -450, zoom: 2, turns: 0 });
  });
  it("zooms around the fingers and within limits", () => {
    const at = zoomAt(tall, frame, { x: 0, y: 0, zoom: 1, turns: 0 }, 2, { x: 100, y: 0 });
    expect(at).toEqual({ x: -100, y: 0, zoom: 2, turns: 0 });
    expect(zoomAt(tall, frame, at, 99).zoom).toBe(MAX_ZOOM); expect(zoomAt(tall, frame, at, 0.1).zoom).toBe(1);
  });
  it("turns the picture with what is framed, and four turns are none", () => {
    let at = start(tall, frame); at = turn(tall, frame, at);
    expect(at).toEqual({ x: -50, y: 0, zoom: 1, turns: 1 });
    for (let i = 0; i < 3; i++) at = turn(tall, frame, at);
    expect(at).toEqual(start(tall, frame));
  });
});
