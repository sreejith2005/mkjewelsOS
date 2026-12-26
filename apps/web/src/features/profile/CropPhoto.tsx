import { useEffect, useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import { saveProfilePhoto } from "@jewelos/data/profile/photos";
import { Minus, Plus, RotateCw } from "@/components/icons";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { MAX_ZOOM, photoOf, place, scaleOf, start, turn, zoomAt, type Placement } from "./crop";
import { setPhoto } from "./photoStore";

const FRAME = 288;
type Point = Readonly<{ x: number; y: number }>;

/** Choosing what stays in the round photo: drag, pinch or zoom, and turn (owner 2026-12-25). */
export function CropPhoto({ file, profileId, onClose }: Readonly<{ file: File; profileId: string; onClose: () => void }>) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [at, setAt] = useState<Placement>({ x: 0, y: 0, zoom: 1, turns: 0 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, Point>());
  useEffect(() => {
    const url = URL.createObjectURL(file); let live = true;
    const next = new Image(); next.src = url;
    next.decode().then(() => {
      if (!live) return;
      if (Math.min(next.naturalWidth, next.naturalHeight) < 64) { setError("This picture is too small. Choose a larger one."); return; }
      setImage(next); setAt(start({ width: next.naturalWidth, height: next.naturalHeight }, FRAME));
    }, () => { if (live) setError("This picture cannot be read. Choose a JPG or PNG photo."); });
    return () => { live = false; URL.revokeObjectURL(url); };
  }, [file]);
  const picture = image ? { width: image.naturalWidth, height: image.naturalHeight } : null;
  const point = (event: Readonly<{ clientX: number; clientY: number }>): Point => {
    const box = frame.current!.getBoundingClientRect();
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const before = fingers.current.get(event.pointerId);
    if (!before || !picture) return;
    const now = point(event); const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    fingers.current.set(event.pointerId, now);
    if (!other) { setAt((current) => place(picture, FRAME, { ...current, x: current.x + now.x - before.x, y: current.y + now.y - before.y })); return; }
    const gap = (a: Point) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
    const middle = (a: Point): Point => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 });
    setAt((current) => {
      const zoomed = zoomAt(picture, FRAME, current, current.zoom * (gap(now) / gap(before)), middle(before));
      return place(picture, FRAME, { ...zoomed, x: zoomed.x + middle(now).x - middle(before).x, y: zoomed.y + middle(now).y - middle(before).y });
    });
  };
  const release = (event: PointerEvent<HTMLDivElement>) => { fingers.current.delete(event.pointerId); };
  // The wheel zooms the picture, not the page behind it; React's own wheel listener cannot stop the page.
  useEffect(() => {
    const node = frame.current;
    if (!node || !image) return;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    const wheel = (event: WheelEvent) => { event.preventDefault(); const middle = point(event); setAt((current) => zoomAt(size, FRAME, current, current.zoom * Math.exp(-event.deltaY / 400), middle)); };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [image]);
  const step = (by: Point) => { if (picture) setAt((current) => place(picture, FRAME, { ...current, x: current.x + by.x, y: current.y + by.y })); };
  const save = async () => {
    if (!image || !picture) return;
    setBusy(true); setError(null);
    try { const photo = photoOf(image, picture, FRAME, at); await saveProfilePhoto(photo); setPhoto(profileId, `data:image/jpeg;base64,${photo.small}`); toast.success("Photo saved"); onClose(); }
    catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  };
  const scale = picture ? scaleOf(picture, FRAME, at.zoom) : 1;
  return <Modal onClose={onClose} title="Set profile photo" tone="light">
    <div className="flex flex-col items-center gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div aria-label="Your photo. Drag to move it, or use the arrow keys" className="relative touch-none select-none overflow-hidden rounded-3xl bg-hero outline-none focus-visible:ring-2 focus-visible:ring-gold" onKeyDown={(event) => {
        const by = ({ ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 }, ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } } as Readonly<Record<string, Point>>)[event.key];
        if (by) { event.preventDefault(); step(by); }
      }} onLostPointerCapture={release} onPointerCancel={release} onPointerDown={(event) => { event.currentTarget.setPointerCapture?.(event.pointerId); fingers.current.set(event.pointerId, point(event)); }} onPointerMove={move} onPointerUp={release}
        ref={frame} role="group" style={{ width: FRAME, height: FRAME, cursor: image ? "grab" : undefined }} tabIndex={0}>
        {image && picture ? <img alt="" className="pointer-events-none absolute left-1/2 top-1/2 max-w-none" draggable={false} src={image.src} style={{ width: picture.width, height: picture.height, transform: `translate(-50%,-50%) translate(${at.x}px,${at.y}px) rotate(${at.turns * 90}deg) scale(${scale})` }} /> : error ? null : <div className="skeleton size-full" />}
        {/* Outside the circle is what colleagues do not see beside the name. */}
        <span aria-hidden className="pointer-events-none absolute inset-1 rounded-full shadow-[0_0_0_999px] shadow-hero/60 ring-2 ring-task-bg" />
      </div>
      <div className="flex w-full max-w-xs items-center gap-2">
        <Button aria-label="Zoom out" className="size-11 shrink-0 p-0" disabled={!picture || at.zoom <= 1} onClick={() => picture && setAt(zoomAt(picture, FRAME, at, at.zoom - 0.25))} type="button" variant="ghost"><Minus className="size-4" /></Button>
        <input aria-label="Zoom" className="min-w-0 flex-1 accent-gold" disabled={!picture} max={MAX_ZOOM} min={1} onChange={(event) => picture && setAt(zoomAt(picture, FRAME, at, Number(event.target.value)))} step={0.01} type="range" value={at.zoom} />
        <Button aria-label="Zoom in" className="size-11 shrink-0 p-0" disabled={!picture || at.zoom >= MAX_ZOOM} onClick={() => picture && setAt(zoomAt(picture, FRAME, at, at.zoom + 0.25))} type="button" variant="ghost"><Plus className="size-4" /></Button>
        <Button aria-label="Turn the photo" className="size-11 shrink-0 p-0" disabled={!picture} onClick={() => picture && setAt(turn(picture, FRAME, at))} type="button" variant="secondary"><RotateCw className="size-4" /></Button>
      </div>
      <div className="flex w-full justify-end gap-2"><Button disabled={busy} onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={busy || !picture} onClick={() => void save()} type="button">{busy ? "Saving…" : "Save photo"}</Button></div>
    </div>
  </Modal>;
}
