import type { ComponentProps } from "react";
import { Avatar } from "@/components/kit";
import { usePhoto } from "./photoStore";

/** A person's photo, or their initials while they have none. */
export function PersonAvatar({ id, ...props }: Omit<ComponentProps<typeof Avatar>, "src"> & Readonly<{ id: string | null | undefined }>) {
  return <Avatar {...props} src={usePhoto(id)} />;
}
