import type { ComponentProps } from "react";
import { Avatar } from "@/components/kit";
import { openPhoto, useCanViewPhotos, usePhoto } from "./photoStore";

/**
 * A person's photo, or their initials while they have none. `viewable`: a Super Admin opens the photo in full with a tap.
 * Not inside another button or link.
 */
export function PersonAvatar({ id, viewable = false, ...props }: Omit<ComponentProps<typeof Avatar>, "src"> & Readonly<{ id: string | null | undefined; viewable?: boolean }>) {
  const src = usePhoto(id);
  const canView = useCanViewPhotos();
  const avatar = <Avatar {...props} src={src} />;
  if (!viewable || !canView || !src || !id) return avatar;
  const name = props.name ?? "";
  return <button aria-label={`Open photo of ${name}`} className="shrink-0 cursor-zoom-in rounded-full" onClick={(event) => { event.stopPropagation(); openPhoto({ id, name }); }} type="button">{avatar}</button>;
}
