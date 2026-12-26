import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { allowPhotoViewing, closePhotoTask, photoTask, watchPhotoTask } from "./photoStore";

const CropPhoto = lazy(() => import("./CropPhoto").then((module) => ({ default: module.CropPhoto })));
const PhotoViewer = lazy(() => import("./PhotoViewer").then((module) => ({ default: module.PhotoViewer })));

/** Shows the crop dialog and the full photo for the whole app: the menu or list they were opened from may close meanwhile. */
export function PhotoHost({ canView }: Readonly<{ canView: boolean }>) {
  const task = useSyncExternalStore(watchPhotoTask, photoTask);
  useEffect(() => { allowPhotoViewing(canView); return () => allowPhotoViewing(false); }, [canView]);
  if (!task) return null;
  return <Suspense fallback={null}>{task.kind === "crop" ? <CropPhoto file={task.file} onClose={closePhotoTask} profileId={task.profileId} /> : <PhotoViewer onClose={closePhotoTask} person={task.person} />}</Suspense>;
}
