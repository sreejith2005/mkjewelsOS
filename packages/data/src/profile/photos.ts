import { getSupabase as db } from "@jewelos/api-client/client";

/** Profile photos (migration 0620): a person's own picture, shown to colleagues. As data URLs, by person. */
export async function loadProfilePhotos(users: readonly string[]): Promise<Readonly<Record<string, string>>> {
  const { data, error } = await db().rpc("profile_photos", { p_users: [...users] });
  if (error) throw error;
  // Built by the function as { person: base64 }.
  return Object.fromEntries(Object.entries((data ?? {}) as Record<string, string>).map(([id, photo]) => [id, `data:image/jpeg;base64,${photo}`]));
}
export async function saveProfilePhoto(base64: string | null): Promise<void> {
  const { error } = await db().rpc("save_profile_photo", { p_photo: base64 });
  if (error) throw error;
}
