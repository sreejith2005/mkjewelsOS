import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Panel } from "@/features/analytics/components";
import { cn } from "@/lib/utils";
import { useInterface } from "@/theme/InterfaceContext";
import { FOCUS_ACCENTS, updateFocusAppearance, useFocusAppearance, type FocusSidebarMode } from "@/theme/focusAppearance";

/**
 * Settings > Appearance (Focus only): each person's accent colour, how frosted
 * the panels are, reduced motion and the docked menu's form. Saved on this
 * device only and applied at once; the company look (Classic or Focus) is still
 * the Super Admin's choice.
 */
export function FocusAppearanceCard() {
  const ui = useInterface();
  const appearance = useFocusAppearance();
  if (ui.applied !== "focus") return null;
  return <Panel id="settings-appearance" title="Appearance">
      <Row hint="Buttons, highlights and the hero" label="Accent colour">
        <div aria-label="Accent colour" className="flex flex-wrap gap-2" role="radiogroup">
          {FOCUS_ACCENTS.map((accent) => {
            const chosen = appearance.accent === accent.id;
            return <button aria-checked={chosen} aria-label={accent.label} className={cn("flex size-11 items-center justify-center rounded-full ring-offset-2 ring-offset-task-bg transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-task-text", chosen && "ring-2 ring-task-text")} key={accent.id} onClick={() => updateFocusAppearance({ accent: accent.id })} role="radio" style={{ backgroundColor: accent.swatch }} title={accent.label} type="button">
              {chosen ? <Check aria-hidden className="size-5 focus-swatch-check" /> : null}
            </button>;
          })}
        </div>
      </Row>
      <Row hint={`How much the background blurs behind panels: ${appearance.frost}%`} label="Glass frost" stacked>
        <input aria-label="Glass frost" className="focus-range w-full" max={100} min={0} onChange={(event) => updateFocusAppearance({ frost: Number(event.target.value) })} step={5} type="range" value={appearance.frost} />
      </Row>
      <Row hint="Your device's own setting is respected too" label="Reduce motion">
        <button aria-checked={appearance.reduceMotion} aria-label="Reduce motion" className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", appearance.reduceMotion ? "bg-task-accent" : "bg-task-border")} onClick={() => updateFocusAppearance({ reduceMotion: !appearance.reduceMotion })} role="switch" type="button">
          <span aria-hidden className={cn("absolute top-1 size-5 rounded-full bg-task-bg shadow-sm transition-[left]", appearance.reduceMotion ? "left-6" : "left-1")} />
        </button>
      </Row>
      <Row hint="On a computer: names beside the icons, or icons only. Shortcut: [" label="Sidebar">
        <div aria-label="Sidebar" className="flex shrink-0 gap-1 rounded-full bg-task-muted p-1" role="group">
          {(["open", "dock"] as FocusSidebarMode[]).map((mode) => <button aria-pressed={appearance.sidebar === mode} className="min-h-10 rounded-full px-4 text-sm font-semibold text-task-text-muted" key={mode} onClick={() => updateFocusAppearance({ sidebar: mode })} type="button">{mode === "open" ? "Open" : "Dock"}</button>)}
        </div>
      </Row>
  </Panel>;
}

function Row({ children, hint, label, stacked = false }: Readonly<{ children: ReactNode; hint: string; label: string; stacked?: boolean }>) {
  return <div className={cn("border-t border-task-border py-4 first:border-t-0 first:pt-0", stacked ? "space-y-3" : "flex flex-wrap items-center justify-between gap-3")}>
    <div className="min-w-0">
      <p className="text-sm font-semibold text-task-text">{label}</p>
      <p className="text-sm text-task-text-muted">{hint}</p>
    </div>
    {children}
  </div>;
}
