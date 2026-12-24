import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check } from "@/components/icons";
import { Button } from "@/components/ui";
import { useBackLayer } from "@/lib/backStack";
import { useIsMobile } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import type { TrainingLessonId } from "@jewelos/core/training";
import { videoPicture } from "./videoFiles";

export type JourneySlide = Readonly<{
  key: string;
  picture: TrainingLessonId | "sign_in" | "welcome";
  title: string;
  text: string;
  points?: readonly string[];
  /** Offered beside Next, for example "Watch video". */
  action?: ReactNode;
}>;

/**
 * The first-run journey: a picture, a few words, and Skip, Back and Next. It covers the screen on a phone and is a
 * dialog on a computer. Skip, Escape and the phone's Back button all close it for good.
 */
export function Journey({ label, lastLabel, onClose, slides }: Readonly<{ label: string; lastLabel: string; onClose: () => void; slides: readonly JourneySlide[] }>) {
  const [index, setIndex] = useState(0);
  const shape = useIsMobile() ? "phone" : "computer";
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useBackLayer(onClose);
  const last = index >= slides.length - 1;
  const slide = slides[Math.min(index, slides.length - 1)];

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; before?.focus(); };
  }, []);
  // Each step is read out from its title.
  useEffect(() => { heading.current?.focus(); }, [index]);
  // The next picture is ready before it is asked for.
  const next = slides[index + 1]?.picture;
  useEffect(() => { if (next) new Image().src = videoPicture(next, shape); }, [next, shape]);

  if (!slide) return null;
  const go = (step: number) => setIndex((value) => Math.min(Math.max(value + step, 0), slides.length - 1));
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key === "ArrowRight" && !last) { go(1); return; }
    if (event.key === "ArrowLeft") { go(-1); return; }
    if (event.key !== "Tab") return;
    const buttons = [...panel.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []];
    const [first, end] = [buttons[0], buttons.at(-1)];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); end?.focus(); }
    else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); first?.focus(); }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-stretch justify-center bg-hero/60 md:items-center md:p-6">
      <section aria-labelledby={titleId} aria-modal="true" className="flex w-full flex-col overflow-hidden bg-task-bg text-task-text duration-200 animate-in fade-in motion-reduce:animate-none md:max-h-[calc(100dvh-3rem)] md:max-w-3xl md:rounded-3xl md:shadow-lift" onKeyDown={onKeyDown} ref={panel} role="dialog">
        <header className="flex shrink-0 items-center justify-between gap-3 px-5 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <p className="text-sm font-semibold text-task-text-muted">{label}</p>
          {last ? <span className="h-11" /> : <Button className="-mr-3" onClick={onClose} type="button" variant="ghost">Skip</Button>}
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5">
          <div className="relative min-h-[13rem] flex-1 overflow-hidden rounded-3xl border border-task-border bg-task-muted md:aspect-[2/1] md:flex-none">
            <img alt="" className="absolute inset-x-0 top-0 mx-auto h-full w-full object-cover object-top" key={slide.picture + shape} src={videoPicture(slide.picture, shape)} />
          </div>
          <div aria-live="polite" className="shrink-0 pb-2 pt-5 md:min-h-[11rem]">
            <h2 className="text-2xl font-extrabold tracking-[-0.02em] outline-none" id={titleId} ref={heading} tabIndex={-1}>{slide.title}</h2>
            <p className="mt-1 text-[15px] text-task-text-muted">{slide.text}</p>
            {slide.points?.length ? <ul className="mt-3 space-y-1.5">{slide.points.map((point) => <li className="flex items-start gap-2.5 text-[15px]" key={point}><span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-tint-gold text-tint-gold-ink"><Check size={13} /></span>{point}</li>)}</ul> : null}
          </div>
        </div>
        <footer className="shrink-0 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <div aria-label={`Step ${index + 1} of ${slides.length}`} className="mb-3 flex items-center justify-center gap-1.5" role="img">{slides.map((item, position) => <span className={cn("h-1.5 rounded-full transition-[width] motion-reduce:transition-none", position === index ? "w-6 bg-gold" : "w-1.5 bg-task-border")} key={item.key} />)}</div>
          <div className="flex items-center gap-2">
            {index > 0 ? <Button onClick={() => go(-1)} type="button" variant="ghost">Back</Button> : null}
            <span className="flex-1" />
            {slide.action}
            <Button className="min-w-24 sm:min-w-28" onClick={last ? onClose : () => go(1)} type="button">{last ? lastLabel : "Next"}</Button>
          </div>
        </footer>
      </section>
    </div>
  );
}
