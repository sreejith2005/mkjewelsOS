import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Theme } from "@/components/ThemeToggle";
import { LogOut, Moon, Settings, Sun } from "@/components/icons";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ProfilePhotoButtons } from "@/features/profile/ProfilePhotoButtons";
import { roleTitle } from "@/lib/format";
import type { UserProfile } from "@/types";
import { useBackLayer } from "@/lib/backStack";

export function AccountMenu({ profile, branchName, roleLabel, settingsPath, navigate, onLogout, developerMode, theme, onThemeChange }: {
  developerMode?: ReactNode;
  theme?: Theme;
  onThemeChange?: (theme: Theme) => void;
  profile: UserProfile;
  /** Shown instead of the stored role (a Director is stored as Admin). */
  roleLabel?: string | undefined;
  branchName: string;
  settingsPath: string | undefined;
  navigate: (path: string) => void;
  onLogout: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // Back (browser, phone) folds the open menu (lib/backStack).
  useBackLayer(() => setOpen(false), open);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setError(null);
    try {
      await onLogout();
      setOpen(false);
    } catch {
      setError("Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  };

  return <div className="relative" ref={root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button aria-label="Account menu" aria-expanded={open} aria-controls={open ? panelId : undefined} className="flex min-h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold" onClick={() => setOpen(!open)} ref={trigger} type="button">
      <PersonAvatar className="bg-gold-sheen tracking-wide text-on-gold shadow-gold ring-2 ring-task-bg" id={profile.id} name={profile.employee_name} size={40} tone="gold" />
    </button>
    {open ? <section aria-label="Your account" className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden ds-card text-task-text shadow-lift" id={panelId}>
      <div className="border-b border-task-border p-4">
        <PersonAvatar className="mb-3" id={profile.id} name={profile.employee_name} size={64} tone="gold" />
        <p className="break-words font-semibold">{profile.employee_name}</p>
        <p className="mt-1 text-xs text-task-text-muted">{roleLabel ?? roleTitle(profile.user_role)} · {branchName}</p>
        <p className="mt-1 break-words text-xs text-task-text-muted">{profile.email}</p>
        <ProfilePhotoButtons className="mt-1" profileId={profile.id} />
      </div>
      {settingsPath ? <button className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-task-muted" onClick={() => { setOpen(false); navigate(settingsPath); trigger.current?.focus(); }} type="button"><Settings aria-hidden className="size-4"/>Settings</button> : null}
      {theme && onThemeChange ? <button className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-task-muted" onClick={() => onThemeChange(theme === "dark" ? "light" : "dark")} type="button">{theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}{theme === "dark" ? "Light mode" : "Dark mode"}</button> : null}
      {developerMode ? <div className="px-4 py-2">{developerMode}</div> : null}
      <button className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm text-task-overdue hover:bg-task-muted disabled:opacity-50" disabled={signingOut} onClick={() => void signOut()} type="button"><LogOut aria-hidden className="size-4"/>{signingOut ? "Signing out…" : "Sign out"}</button>
      {error ? <p className="px-4 pb-3 text-sm text-task-overdue" role="alert">{error}</p> : null}
    </section> : null}
  </div>;
}
