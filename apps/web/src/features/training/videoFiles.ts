import type { TrainingLessonId } from "@jewelos/core/training";

/** A recorded shape: the phone's screens (tall) or the computer's (wide). */
export type VideoShape = "phone" | "computer";

/**
 * The recordings are static files in public/assets, which the web host keeps for a year, so a new recording goes in a
 * new folder (docs/TRAINING_VIDEOS.md). They show sample data only: anyone with the address could open them.
 */
const FOLDER = "/assets/training-2026-12";

export const videoSource = (id: TrainingLessonId, shape: VideoShape) => `${FOLDER}/${id}-${shape}.mp4`;
export const videoCaptions = (id: TrainingLessonId, shape: VideoShape) => `${FOLDER}/${id}-${shape}.vtt`;
export const videoPicture = (id: TrainingLessonId | "sign_in" | "welcome", shape: VideoShape) => `${FOLDER}/${id}-${shape}.jpg`;

/** Length in seconds, [phone, computer]. */
export const VIDEO_SECONDS: Readonly<Record<TrainingLessonId, readonly [phone: number, computer: number]>> = {
  start: [31, 32], home: [24, 24], tasks: [40, 40], attendance: [33, 33], team_attendance: [26, 26], calls: [27, 27], crm: [40, 40], forms: [21, 21], fms: [25, 25], notifications: [19, 19],
  reports: [20, 20], task_control: [30, 30], users: [18, 18], marketing: [21, 21], store_intelligence: [23, 23], ask_kiara: [21, 21], dropdowns: [17, 17], access: [23, 23], settings: [21, 21],
};

export function videoLength(id: TrainingLessonId, shape: VideoShape): string {
  const seconds = Math.round(VIDEO_SECONDS[id][shape === "phone" ? 0 : 1]);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
