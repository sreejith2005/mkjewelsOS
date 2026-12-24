import { useEffect, useMemo, useRef, useState } from "react";
import { hasPermission, resolvePageAccess, type AccessContext, type SectionControls } from "@jewelos/core";
import { searchTrainingLessons, trainingLessonsFor, type TrainingLessonId } from "@jewelos/core/training";
import { Play, PlayCircle, Search } from "@/components/icons";
import { Card, Pills } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { replaceUrl } from "@/lib/backStack";
import { useIsMobile } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { videoCaptions, videoLength, videoPicture, videoSource, type VideoShape } from "./videoFiles";

const videoPath = (id: string) => `/training?video=${id}`;

/**
 * Training Videos (migration 0617, docs/TRAINING_VIDEOS.md): the lessons of the sections this person can open. "Play
 * all" runs them one after another, which is the full video of the person's role.
 */
export function TrainingPage({ access, controls, navigate, onShowTour, search }: Readonly<{ access: AccessContext; controls: SectionControls; navigate: (path: string) => void; onShowTour: () => void; search: string }>) {
  const phone = useIsMobile();
  const [chosenShape, setShape] = useState<VideoShape | null>(null);
  const shape = chosenShape ?? (phone ? "phone" : "computer");
  const [query, setQuery] = useState("");
  const [playAll, setPlayAll] = useState(false);
  const [failed, setFailed] = useState(false);
  const lessons = useMemo(() => trainingLessonsFor((page) => resolvePageAccess(access, controls, page) === "allowed", (key) => hasPermission(access, key)), [access, controls]);
  const asked = new URLSearchParams(search).get("video");
  // A link to a lesson of a section the person cannot open shows their first lesson instead.
  const current = lessons.find((lesson) => lesson.id === asked) ?? lessons[0];
  const found = searchTrainingLessons(lessons, query);
  const player = useRef<HTMLVideoElement>(null);
  // Set by a press (a lesson, Play all) or by the video before it; never when the page opens by itself.
  const startNext = useRef(false);
  const currentId = current?.id;

  useEffect(() => {
    setFailed(false);
    if (!startNext.current) return;
    startNext.current = false;
    // A phone may refuse to start by itself; the play button is then on the picture.
    void player.current?.play()?.catch(() => undefined);
  }, [currentId, shape]);

  if (!current) return <div className="p-4"><Notice>No videos are available to your account.</Notice></div>;
  const open = (id: TrainingLessonId, step: "press" | "next") => {
    startNext.current = true;
    if (id === current.id) { startNext.current = false; if (player.current) player.current.currentTime = 0; void player.current?.play()?.catch(() => undefined); }
    else {
      if (step === "next") replaceUrl(videoPath(id));
      navigate(videoPath(id));
    }
    if (step === "press") player.current?.scrollIntoView?.({ block: "start" });
  };
  const index = lessons.findIndex((lesson) => lesson.id === current.id);
  const following = lessons[index + 1];

  return (
    <section className="space-y-4">
      <PageTitle>Training Videos</PageTitle>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pills label="Screen shown" onChange={(value) => { startNext.current = !!player.current && !player.current.paused; setShape(value); }} options={[{ value: "phone", label: "Phone" }, { value: "computer", label: "Computer" }]} value={shape} />
            <div className="flex flex-wrap gap-2">
              <Button onClick={onShowTour} type="button" variant="secondary">Show the tour</Button>
              <Button onClick={() => { const first = lessons[0]; if (first) { setPlayAll(true); open(first.id, "press"); } }} type="button"><Play size={18} />Play all</Button>
            </div>
          </div>
          <div className={cn("overflow-hidden rounded-3xl bg-hero", shape === "phone" && "flex justify-center")}>
            <video aria-label={current.title} className={cn("block scroll-mt-20 bg-hero", shape === "phone" ? "aspect-[9/16] max-h-[72dvh] max-w-full" : "aspect-video w-full")} controls controlsList="nodownload" key={current.id + shape}
              onEnded={() => { if (playAll && following) open(following.id, "next"); else setPlayAll(false); }} onError={() => setFailed(true)} playsInline poster={videoPicture(current.id, shape)} preload="none" ref={player} src={videoSource(current.id, shape)}>
              <track kind="captions" label="English" src={videoCaptions(current.id, shape)} srcLang="en" />
            </video>
          </div>
          {failed ? <Notice tone="danger">This video could not be loaded. Check your connection and press the lesson again.</Notice> : null}
          <Card title={current.title}>
            <p className="-mt-2 text-sm text-task-text-muted">{current.summary}</p>
            <ol className="mt-3 space-y-2">{current.steps.map((step, position) => <li className="flex items-start gap-3 text-[15px] text-task-text" key={step}><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-tint-gold text-[13px] font-bold tabular-nums text-tint-gold-ink">{position + 1}</span><span className="pt-px">{step}</span></li>)}</ol>
          </Card>
        </div>
        <Card className="lg:sticky lg:top-20" flush title="Your videos">
          <label className="mx-4 mb-2 flex h-11 items-center gap-2.5 rounded-full bg-task-muted px-4 focus-within:ring-2 focus-within:ring-gold sm:mx-5"><Search className="shrink-0 text-task-text-muted" size={18} /><input aria-label="Search videos" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-base text-task-text outline-none placeholder:text-task-text-muted focus-visible:ring-0 focus-visible:ring-offset-0 md:text-sm" onChange={(event) => setQuery(event.target.value)} placeholder="Search videos" type="search" value={query} /></label>
          {found.length ? <ul className="px-2">{found.map((lesson) => {
            const selected = lesson.id === current.id;
            return <li key={lesson.id}><button aria-current={selected ? "true" : undefined} className={cn("flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left", selected ? "bg-tint-gold text-tint-gold-ink" : "text-task-text hover:bg-task-muted")} onClick={() => { setPlayAll(false); open(lesson.id, "press"); }} type="button">
              <PlayCircle className="shrink-0" size={24} /><span className="min-w-0 flex-1"><span className="block text-[15px] font-bold leading-5">{lesson.title}</span><span className={cn("block text-[13px] leading-[1.125rem]", !selected && "text-task-text-muted")}>{lesson.summary}</span></span><span className="text-[13px] tabular-nums">{videoLength(lesson.id, shape)}</span>
            </button></li>;
          })}</ul> : <p className="px-5 py-6 text-center text-sm text-task-text-muted" role="status">No video matches this. Try another word.</p>}
        </Card>
      </div>
    </section>
  );
}
