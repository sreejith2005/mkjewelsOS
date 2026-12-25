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

// One thing at a time over the app: setting the own photo, or looking at somebody's (PhotoHost).
export type PhotoTask = Readonly<{ kind: "crop"; file: File; profileId: string }> | Readonly<{ kind: "view"; person: Readonly<{ id: string; name: string }> }>;
let task: PhotoTask | null = null;
let viewing = false;
const watchers = new Set<() => void>();
const change = (next: PhotoTask | null) => { task = next; watchers.forEach((watcher) => watcher()); };
export const photoTask = () => task;
export const watchPhotoTask = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
export const cropPhoto = (file: File, profileId: string) => change({ kind: "crop", file, profileId });
export const openPhoto = (person: Readonly<{ id: string; name: string }>) => change({ kind: "view", person });
export const closePhotoTask = () => change(null);
/** Super Admins only; the database refuses anyone else (profile_photo_full). */
export function allowPhotoViewing(allowed: boolean) { viewing = allowed; watchers.forEach((watcher) => watcher()); }
export const useCanViewPhotos = () => useSyncExternalStore(watchPhotoTask, () => viewing);
