import { useRef, useState } from "react";
import { saveProfilePhoto } from "@jewelos/data/profile/photos";
import { toast } from "sonner";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { setPhoto, squarePhoto, usePhoto } from "./photoStore";

const LINK = "min-h-9 text-sm font-semibold text-task-text underline decoration-task-border underline-offset-4 hover:decoration-task-text disabled:opacity-50";

/** Add, change or remove the signed-in person's own photo. */
export function ProfilePhotoButtons({ className, profileId }: Readonly<{ className?: string; profileId: string }>) {
  const photo = usePhoto(profileId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const save = async (work: () => Promise<string | null>) => {
    setBusy(true);
    try { const next = await work(); await saveProfilePhoto(next); setPhoto(profileId, next ? `data:image/jpeg;base64,${next}` : null); toast.success(next ? "Photo saved" : "Photo removed"); }
    catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <div className={cn("flex flex-wrap gap-x-4", className)}>
    <input accept="image/*" aria-label="Choose your photo" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void save(() => squarePhoto(file)); }} ref={input} type="file" />
    <button className={LINK} disabled={busy} onClick={() => input.current?.click()} type="button">{busy ? "Saving…" : photo ? "Change photo" : "Add photo"}</button>
    {photo && !busy ? <button className={LINK} onClick={() => void save(async () => null)} type="button">Remove photo</button> : null}
  </div>;
}
