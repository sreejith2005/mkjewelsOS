import { useMemo } from "react";
import { hasPermission, resolvePageAccess, type AccessContext, type SectionControls } from "@jewelos/core";
import { trainingLessonsFor } from "@jewelos/core/training";
import { PlayCircle } from "@/components/icons";
import { Button } from "@/components/ui";
import { Journey, type JourneySlide } from "./Journey";
import { markTourSeen } from "./journeySeen";

/** After the first sign-in on a new installation: the main sections this person can open, and where help is later. */
export function FeatureTour({ access, controls, name, navigate, onDone }: Readonly<{ access: AccessContext; controls: SectionControls; name: string; navigate: (path: string) => void; onDone: () => void }>) {
  const slides = useMemo<readonly JourneySlide[]>(() => {
    const leave = (path: string) => { markTourSeen(access.profileId); onDone(); navigate(path); };
    const opens = (page: Parameters<typeof resolvePageAccess>[2]) => resolvePageAccess(access, controls, page) === "allowed";
    const lessons = trainingLessonsFor(opens, (key) => hasPermission(access, key)).filter((lesson) => lesson.journey);
    const first = name.trim().split(/\s+/)[0] ?? "";
    return [
      { key: "hello", picture: "welcome", title: first ? `Hello, ${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()}` : "Hello", text: "Here is what you can do in JewelOS." },
      ...lessons.map((lesson) => ({
        key: lesson.id, picture: lesson.id, title: lesson.title, text: lesson.summary, points: lesson.steps.slice(0, 3),
        action: <Button className="whitespace-nowrap" onClick={() => leave(`/training?video=${lesson.id}`)} type="button" variant="secondary"><PlayCircle size={18} />Watch video</Button>,
      })),
      {
        key: "ready", picture: "start", title: "You are ready", text: "Training Videos is always at the end of the menu.",
        ...(opens("settings") ? {
          points: ["Change the password you were given to your own"],
          action: <Button className="whitespace-nowrap px-3 sm:px-4" onClick={() => leave("/settings/security")} type="button" variant="secondary">Change password</Button>,
        } : {}),
      },
    ];
  }, [access, controls, name, navigate, onDone]);
  return <Journey label="Quick tour" lastLabel="Start" onClose={() => { markTourSeen(access.profileId); onDone(); }} slides={slides} />;
}
