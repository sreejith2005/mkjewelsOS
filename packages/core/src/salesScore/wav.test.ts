import { describe, expect, it } from "vitest";
import { joinWav, readWav, skipWav, wavMs, type WavClip } from "./wav";

const clip = (ms: number, value: number): WavClip => ({ channels: 1, rate: 1000, bits: 16, data: new Uint8Array(ms * 2).fill(value) });
describe("joining playback windows", () => {
  it("writes one file that reads back with every sample in order", () => {
    const joined = readWav(joinWav([clip(40, 1), clip(20, 2)]).buffer);
    expect(wavMs(joined)).toBe(60);
    expect([joined.data[0], joined.data[79], joined.data[80], joined.data.length]).toEqual([1, 1, 2, 120]);
  });
  it("drops the part a window repeats", () => {
    expect(wavMs(skipWav(clip(40, 1), 15))).toBe(25);
    expect(wavMs(skipWav(clip(40, 1), 90))).toBe(0);
  });
  it("refuses anything that is not a matching WAV", () => {
    expect(() => readWav(new ArrayBuffer(50))).toThrow();
    expect(() => joinWav([clip(10, 1), { ...clip(10, 1), rate: 8000 }])).toThrow();
    expect(() => joinWav([])).toThrow();
  });
});
