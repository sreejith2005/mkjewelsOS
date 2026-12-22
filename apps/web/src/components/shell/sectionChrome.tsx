import { createContext, useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { IconType } from "@/components/icons";

/** One page of a section, shown in the phone's bottom bar and as a pill in the computer's top bar. */
export type SectionTab = Readonly<{ key: string; label: string; Icon: IconType; selected: boolean; onSelect: () => void; badge?: number | undefined; /** For the phone's bottom bar. */ short?: string; phoneOrder?: number }>;

type Chrome = Readonly<{ title: string; /** The name of the tab open now: a page need not repeat it. */ current?: string | undefined; setTabs: (tabs: readonly SectionTab[] | null) => void }>;
const SectionChromeContext = createContext<Chrome | null>(null);
export const SectionChromeProvider = SectionChromeContext.Provider;

/**
 * Hands the section's own pages to the shell. Returns true when the shell draws them; false when there is no shell bar
 * (the Focus presentation), and the page then draws its own tabs. Which tabs a person gets is decided by the caller.
 */
export function useSectionTabs(tabs: readonly SectionTab[]): boolean {
  const chrome = useContext(SectionChromeContext);
  const latest = useRef(tabs);
  latest.current = tabs;
  const signature = tabs.map((tab) => `${tab.key}|${tab.label}|${tab.badge ?? ""}|${tab.selected}`).join("\n");
  const setTabs = chrome?.setTabs;
  useEffect(() => {
    if (!setTabs) return;
    // onSelect always runs the page's newest handler, though the bar is redrawn only when something visible changed.
    setTabs(latest.current.map((tab) => ({ ...tab, onSelect: () => latest.current.find((item) => item.key === tab.key)?.onSelect() })));
  }, [setTabs, signature]);
  useEffect(() => () => setTabs?.(null), [setTabs]);
  return chrome !== null;
}

/** True inside Classic's frame; false in Focus and in a component shown on its own. */
export function useClassicFrame(): boolean {
  return useContext(SectionChromeContext) !== null;
}

/** The tabs a page gave the frame. */
export function useSectionChromeState() {
  const [tabs, setTabs] = useState<readonly SectionTab[] | null>(null);
  return { tabs, setTabs };
}

/** Whether the top bar already shows these words. */
export function useTitleShown(title: ReactNode): boolean {
  return useContext(SectionChromeContext)?.title === title && typeof title === "string";
}

/** A page's heading. When the top bar already shows the same words, it stays for screen readers only. */
export function PageTitle({ children, className, ...props }: HTMLAttributes<HTMLHeadingElement> & Readonly<{ children: ReactNode }>) {
  const chrome = useContext(SectionChromeContext);
  const same = (words: string | undefined) => typeof children === "string" && words?.toLowerCase() === children.toLowerCase();
  const repeated = same(chrome?.title) || same(chrome?.current);
  return <h1 className={repeated ? "page-title-hidden sr-only" : cn("page-title", className)} {...props}>{children}</h1>;
}
