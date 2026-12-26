/** One playback window as the recorder service sends it: 16-bit PCM in a WAV file. */
export type WavClip = Readonly<{ channels: number; rate: number; bits: number; data: Uint8Array }>;
const tag = (view: DataView, at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

export function readWav(buffer: ArrayBuffer): WavClip {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") throw new Error("invalid_wav");
  let format: Omit<WavClip, "data"> | null = null;
  for (let at = 12; at + 8 <= buffer.byteLength;) {
    const name = tag(view, at); const size = view.getUint32(at + 4, true);
    if (name === "fmt ") format = { channels: view.getUint16(at + 10, true), rate: view.getUint32(at + 12, true), bits: view.getUint16(at + 22, true) };
    if (name === "data" && format) return { ...format, data: new Uint8Array(buffer, at + 8, Math.min(size, buffer.byteLength - at - 8)) };
    at += 8 + size + (size % 2);
  }
  throw new Error("invalid_wav");
}
export const wavMs = (clip: WavClip) => (clip.data.byteLength / (clip.rate * clip.channels * (clip.bits / 8))) * 1000;
/** Leaves out the first `ms`, on a whole sample. */
export function skipWav(clip: WavClip, ms: number): WavClip {
  const frame = clip.channels * (clip.bits / 8);
  return { ...clip, data: clip.data.subarray(Math.min(clip.data.byteLength, Math.round((ms / 1000) * clip.rate) * frame)) };
}
/** One WAV file from windows of the same recording, in order. */
export function joinWav(clips: readonly WavClip[]): Uint8Array<ArrayBuffer> {
  const [first] = clips;
  if (!first || clips.some((clip) => clip.rate !== first.rate || clip.channels !== first.channels || clip.bits !== first.bits)) throw new Error("invalid_wav");
  const size = clips.reduce((sum, clip) => sum + clip.data.byteLength, 0); const frame = first.channels * (first.bits / 8);
  const out = new Uint8Array(44 + size); const view = new DataView(out.buffer);
  const write = (at: number, text: string) => [...text].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  write(0, "RIFF"); view.setUint32(4, 36 + size, true); write(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, first.channels, true);
  view.setUint32(24, first.rate, true); view.setUint32(28, first.rate * frame, true); view.setUint16(32, frame, true); view.setUint16(34, first.bits, true); write(36, "data"); view.setUint32(40, size, true);
  let at = 44; for (const clip of clips) { out.set(clip.data, at); at += clip.data.byteLength; }
  return out;
}
