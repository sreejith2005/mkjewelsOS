/** Placing a picture in a square frame: moved, zoomed and turned, never leaving a gap at an edge. */
export type Placement = Readonly<{ x: number; y: number; zoom: number; turns: number }>;
export type Size = Readonly<{ width: number; height: number }>;
export const MAX_ZOOM = 5;

const turned = (picture: Size, turns: number): Size => (turns % 2 ? { width: picture.height, height: picture.width } : picture);
/** Screen pixels per picture pixel: at zoom 1 the shorter side fills the frame. */
export const scaleOf = (picture: Size, frame: number, zoom: number) => (frame / Math.min(picture.width, picture.height)) * zoom;

export function place(picture: Size, frame: number, next: Placement): Placement {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, next.zoom));
  const shown = turned(picture, next.turns); const scale = scaleOf(picture, frame, zoom);
  const room = (side: number) => Math.max(0, (side * scale - frame) / 2);
  const keep = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value)) || 0;
  return { x: keep(next.x, room(shown.width)), y: keep(next.y, room(shown.height)), zoom, turns: ((next.turns % 4) + 4) % 4 };
}
/** Where a picture starts: whole width or height, a little above the middle of a tall one, where the face is. */
export const start = (picture: Size, frame: number): Placement => place(picture, frame, { x: 0, y: (picture.height * scaleOf(picture, frame, 1) - frame) / 6, zoom: 1, turns: 0 });
/** Zooms around a point of the frame (measured from its middle), so what is under the fingers stays there. */
export function zoomAt(picture: Size, frame: number, from: Placement, zoom: number, point: Readonly<{ x: number; y: number }> = { x: 0, y: 0 }): Placement {
  const to = Math.min(MAX_ZOOM, Math.max(1, zoom)); const by = to / from.zoom;
  return place(picture, frame, { ...from, zoom: to, x: point.x - (point.x - from.x) * by, y: point.y - (point.y - from.y) * by });
}
export const turn = (picture: Size, frame: number, from: Placement): Placement => place(picture, frame, { ...from, x: -from.y, y: from.x, turns: from.turns + 1 });

/** The framed part as a JPEG in base64, without the camera's hidden data (place, phone). */
export function cut(image: CanvasImageSource, picture: Size, frame: number, at: Placement, side: number, quality = 0.88): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This phone cannot prepare the picture. Try another one.");
  pen.fillStyle = "white"; pen.fillRect(0, 0, side, side); // a transparent PNG
  pen.imageSmoothingQuality = "high";
  const k = side / frame; const scale = scaleOf(picture, frame, at.zoom) * k;
  pen.translate(side / 2 + at.x * k, side / 2 + at.y * k); pen.rotate((at.turns * Math.PI) / 2); pen.scale(scale, scale);
  pen.drawImage(image, -picture.width / 2, -picture.height / 2);
  return canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
}
/** Both sizes of a profile photo: 192 px beside names, and up to 720 px (never larger than the picture itself has). */
export function photoOf(image: CanvasImageSource, picture: Size, frame: number, at: Placement): Readonly<{ small: string; full: string }> {
  const own = Math.round(frame / scaleOf(picture, frame, at.zoom));
  const side = Math.min(720, Math.max(192, own));
  let full = cut(image, picture, frame, at, side);
  // The database takes 600,000 characters; only a very busy picture needs this.
  for (const quality of [0.75, 0.6]) if (full.length > 580_000) full = cut(image, picture, frame, at, side, quality);
  return { small: cut(image, picture, frame, at, 192, 0.85), full };
}
