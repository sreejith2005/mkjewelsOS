import { useEffect, useSyncExternalStore } from "react";
import { loadProfilePhotos } from "@jewelos/data/profile/photos";

// Each person's photo once per visit: undefined not asked yet, null without one. People on one screen are asked for together.
const photos = new Map<string, string | null>();
const listeners = new Set<() => void>();
const wanted = new Set<string>();
let timer: number | null = null;

const tell = () => listeners.forEach((listener) => listener());
async function ask() {
  timer = null;
  const people = [...wanted].slice(0, 200);
  people.forEach((id) => wanted.delete(id));
  if (wanted.size) timer = window.setTimeout(() => void ask(), 0);
  // Initials stay when photos cannot be read; the next screen asks again.
  let found: Readonly<Record<string, string>>;
  try { found = await loadProfilePhotos(people) ?? {}; } catch { return; }
  people.forEach((id) => photos.set(id, found[id] ?? null));
  tell();
}
export function usePhoto(id: string | null | undefined): string | null {
  const photo = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => (id ? photos.get(id) : null) ?? null);
  useEffect(() => {
    if (!id || photos.has(id)) return;
    wanted.add(id);
    timer ??= window.setTimeout(() => void ask(), 30);
  }, [id]);
  return photo;
}
export function setPhoto(id: string, photo: string | null) { photos.set(id, photo); tell(); }
export function clearPhotos() { photos.clear(); wanted.clear(); }

/** A chosen picture as a small square JPEG, without the camera's hidden data (place, phone). */
export async function squarePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("This picture cannot be read. Choose a JPG or PNG photo."); });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (side < 64) throw new Error("This picture is too small. Choose a larger one.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("This phone cannot prepare the picture. Try another one.");
    pen.fillStyle = "white"; pen.fillRect(0, 0, 192, 192); // a transparent PNG
    // Faces are in the upper part of a tall picture.
    pen.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 3, side, side, 0, 0, 192, 192);
    return canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "";
  } finally { URL.revokeObjectURL(url); }
}
