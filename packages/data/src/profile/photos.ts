import { getSupabase as db } from "@jewelos/api-client/client";

/** Profile photos (migration 0620): a person's own picture, shown to colleagues. As data URLs, by person. */
export async function loadProfilePhotos(users: readonly string[]): Promise<Readonly<Record<string, string>>> {
  const { data, error } = await db().rpc("profile_photos", { p_users: [...users] });
  if (error) throw error;
  // Built by the function as { person: base64 }.
  return Object.fromEntries(Object.entries((data ?? {}) as Record<string, string>).map(([id, photo]) => [id, `data:image/jpeg;base64,${photo}`]));
}
/** Saves the person's own photo: the small one beside names, and the same picture larger. Null removes both. */
export async function saveProfilePhoto(photo: Readonly<{ small: string; full: string }> | null): Promise<void> {
  const { error } = await db().rpc("save_profile_photo", { p_photo: photo?.small ?? null, p_full: photo?.full ?? null });
  if (error) throw error;
}
/** One person's photo as large as it was saved (0631). The database answers Super Admins only. */
export async function loadFullPhoto(user: string): Promise<string | null> {
  const { data, error } = await db().rpc("profile_photo_full", { p_user: user });
  if (error) throw error;
  return data ? `data:image/jpeg;base64,${data}` : null;
}
