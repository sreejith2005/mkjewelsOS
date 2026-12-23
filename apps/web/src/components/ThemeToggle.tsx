import { Moon, Sun } from "@/components/icons";
import { cn } from "@/lib/utils";

export type Theme = "light" | "dark";

export function ThemeToggle({ theme, onChange, className, variant = "button" }: { theme: Theme; onChange: (theme: Theme) => void; className?: string; /** "switch": the day and night switch of the Classic top bar. */ variant?: "button" | "switch" }) {
  const isDark = theme === "dark";
  if (variant === "switch") return <button aria-checked={isDark} aria-label="Dark mode" className={cn("grid h-11 w-[3.75rem] shrink-0 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold", className)} onClick={() => onChange(isDark ? "light" : "dark")} role="switch" title={isDark ? "Switch to light mode" : "Switch to dark mode"} type="button">
    <span className="relative flex h-8 w-14 items-center justify-between rounded-full bg-task-muted px-2 text-task-text-muted ring-1 ring-inset ring-task-border">
      <Sun aria-hidden size={14} /><Moon aria-hidden size={14} />
      <span className={cn("absolute left-1 top-1 grid size-6 place-items-center rounded-full bg-gold text-on-gold shadow-card transition-transform duration-150 motion-reduce:transition-none", isDark && "translate-x-6")}>{isDark ? <Moon aria-hidden size={14} weight="fill" /> : <Sun aria-hidden size={14} weight="fill" />}</span>
    </span>
  </button>;
  return <button aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={isDark} className={cn("inline-flex size-10 items-center justify-center rounded-lg border border-gold/25 bg-charcoal text-gold-secondary transition hover:bg-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold", className)} onClick={() => onChange(isDark ? "light" : "dark")} type="button">{isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}<span className="sr-only">{isDark ? "Light mode" : "Dark mode"}</span></button>;
}
