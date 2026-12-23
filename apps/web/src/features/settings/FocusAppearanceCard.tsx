import { useState, type ReactNode } from "react";
import { Check, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { cn } from "@/lib/utils";
import { useInterface } from "@/theme/InterfaceContext";
import { contrast, deriveAccentPalette, parseHex, toHex } from "@/theme/customAccent";
import { FOCUS_ACCENTS, MAX_SAVED_COLORS, updateFocusAppearance, useFocusAppearance, type FocusSidebarMode } from "@/theme/focusAppearance";

/**
 * Appearance for Focus (shown inside Settings > Company interface while Focus is live or previewed).
 * Each person's own look on this device: any accent colour (presets, saved colours or a new one,
 * made readable automatically), panel frost, reduced motion and the menu's form, with a live preview.
 * It never changes the company's Classic/Focus choice, which stays the Super Admin's.
 */
export function FocusAppearanceCard() {
  const ui = useInterface();
  const appearance = useFocusAppearance();
  const [draft, setDraft] = useState(appearance.customColor);
  if (ui.applied !== "focus") return null;
  const draftRgb = parseHex(draft);
  const adjusted = draftRgb ? toHex(deriveAccentPalette(draftRgb, "light").accent) !== toHex(draftRgb) : false;
  const saveColour = () => {
    if (!draftRgb) return;
    const hex = toHex(draftRgb);
    updateFocusAppearance({ accent: "custom", customColor: hex, savedColors: [hex, ...appearance.savedColors.filter((item) => item !== hex)].slice(0, MAX_SAVED_COLORS) });
  };
  return <Panel id="settings-appearance" title="Appearance">
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0">
        <Row hint="Buttons, highlights, the Today card and the menu" label="Accent colour" stacked>
          <div aria-label="Accent colour" className="flex flex-wrap gap-2" role="radiogroup">
            {FOCUS_ACCENTS.map((accent) => <Swatch chosen={appearance.accent === accent.id} colour={accent.swatch} key={accent.id} label={accent.label} onChoose={() => updateFocusAppearance({ accent: accent.id })} />)}
            {appearance.savedColors.map((hex) => <Swatch chosen={appearance.accent === "custom" && appearance.customColor === hex} colour={hex} key={hex} label={`Your colour ${hex}`} onChoose={() => updateFocusAppearance({ accent: "custom", customColor: hex })} />)}
          </div>
        </Row>
        <Row hint="Pick any colour or type its code. Colours too light or too dark to read on are adjusted automatically." label="Your own colour" stacked>
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label="Choose a colour" className="h-11 w-14 cursor-pointer rounded-lg border border-task-border bg-task-bg p-1" onChange={(event) => setDraft(event.target.value.toUpperCase())} type="color" value={draftRgb ? toHex(draftRgb) : "#7D1940"} />
            <input aria-invalid={!draftRgb} aria-label="Colour code" className="task-field w-32 font-mono uppercase" maxLength={7} onChange={(event) => setDraft(event.target.value)} placeholder="#7D1940" value={draft} />
            <Button disabled={!draftRgb} onClick={saveColour} type="button"><Plus />Use and save</Button>
            {appearance.accent === "custom" && appearance.savedColors.includes(appearance.customColor) ? <Button onClick={() => updateFocusAppearance({ accent: "berry", savedColors: appearance.savedColors.filter((item) => item !== appearance.customColor) })} type="button" variant="secondary"><Trash2 />Remove this colour</Button> : null}
          </div>
          {!draftRgb ? <p className="mt-2 text-sm text-task-overdue">Type a colour code like #7D1940.</p>
            : adjusted ? <p className="mt-2 text-sm text-task-text-muted">This colour is made a little darker for text and buttons so everything stays readable.</p> : null}
        </Row>
        <Row hint={`How much the background shows through panels: ${appearance.frost}%`} label="Glass frost" stacked>
          <input aria-label="Glass frost" className="focus-range w-full" max={100} min={0} onChange={(event) => updateFocusAppearance({ frost: Number(event.target.value) })} step={5} type="range" value={appearance.frost} />
        </Row>
        <Row hint="Your device's own setting is respected too" label="Reduce motion">
          <button aria-checked={appearance.reduceMotion} aria-label="Reduce motion" className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", appearance.reduceMotion ? "bg-task-accent" : "bg-task-border")} onClick={() => updateFocusAppearance({ reduceMotion: !appearance.reduceMotion })} role="switch" type="button">
            <span aria-hidden className={cn("absolute top-1 size-5 rounded-full bg-task-bg shadow-sm transition-[left]", appearance.reduceMotion ? "left-6" : "left-1")} />
          </button>
        </Row>
        <Row hint="On a computer: names beside the icons, or icons only. Shortcut: [" label="Menu">
          <div aria-label="Menu" className="flex shrink-0 gap-1 rounded-full bg-task-muted p-1" role="group">
            {(["open", "dock"] as FocusSidebarMode[]).map((mode) => <button aria-pressed={appearance.sidebar === mode} className="min-h-10 rounded-full px-4 text-sm font-semibold text-task-text-muted" key={mode} onClick={() => updateFocusAppearance({ sidebar: mode })} type="button">{mode === "open" ? "Open" : "Icons only"}</button>)}
          </div>
        </Row>
        <div className="border-t border-task-border pt-4">
          <Button onClick={() => updateFocusAppearance({ accent: "berry", frost: 40, reduceMotion: false, sidebar: "open" })} type="button" variant="secondary">Reset to the company default</Button>
        </div>
      </div>
      <Preview />
    </div>
  </Panel>;
}

/** A small live sample of what the choices change, drawn with the same tokens the app uses. */
function Preview() {
  return <figure aria-label="Preview" className="self-start overflow-hidden rounded-2xl border border-task-border bg-obsidian">
    <div className="flex">
      <div aria-hidden className="w-12 shrink-0 space-y-2 p-2" data-focus-sidebar="">
        {[0, 1, 2, 3].map((item) => <span className={cn("block h-6 rounded-lg", item === 0 ? "bg-task-bg" : "focus-hero-chip")} key={item} />)}
      </div>
      <div className="min-w-0 flex-1 space-y-2 p-3">
        <div className="focus-hero rounded-xl p-3"><p className="text-xs focus-hero-muted">Today</p><p className="text-lg font-bold">3 tasks left</p></div>
        <div className="flex gap-2"><span className="focus-ink rounded-full px-3 py-1 text-xs font-semibold">Primary</span><span className="rounded-full bg-gold px-3 py-1 text-xs font-semibold text-on-gold hover:brightness-105">Accent</span></div>
        <div className="rounded-xl border border-task-border bg-task-bg p-2 text-xs">
          <div className="flex justify-between"><span className="text-task-text">Overdue</span><span className="font-semibold text-task-overdue">2</span></div>
          <div className="mt-1 flex justify-between"><span className="text-task-text">Done</span><span className="font-semibold text-gold-secondary">5</span></div>
        </div>
      </div>
    </div>
    <figcaption className="border-t border-task-border bg-task-bg px-3 py-2 text-xs text-task-text-muted">Preview · changes apply at once</figcaption>
  </figure>;
}

function Swatch({ chosen, colour, label, onChoose }: Readonly<{ chosen: boolean; colour: string; label: string; onChoose: () => void }>) {
  const rgb = parseHex(colour);
  const tick = rgb && contrast(rgb, [255, 255, 255]) >= 3 ? "focus-swatch-check" : "text-task-text";
  return <button aria-checked={chosen} aria-label={label} className={cn("flex size-11 items-center justify-center rounded-full ring-offset-2 ring-offset-task-bg transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-task-text", chosen && "ring-2 ring-task-text")} onClick={onChoose} role="radio" style={{ backgroundColor: colour }} title={label} type="button">
    {chosen ? <Check aria-hidden className={cn("size-5", tick)} /> : null}
  </button>;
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
