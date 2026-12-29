import { createContext, useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PagesButton } from "./SectionPages";
import type { IconType } from "@/components/icons";

/** One page of a section, shown in the phone's bottom bar and as a pill in the computer's top bar. */
export type SectionTab = Readonly<{ key: string; label: string; Icon: IconType; selected: boolean; onSelect: () => void; badge?: number | undefined; /** For the phone's bottom bar. */ short?: string; phoneOrder?: number;
  /** Pages of the tab's own (Clients of CRM V1): with more than one, the tab is a button that opens them. */ pages?: readonly SectionPage[] | undefined; /** The button's tooltip. */ pagesHint?: string | undefined; /** Told when the pages are opened. */ onPagesOpen?: (() => void) | undefined }>;
/** A page inside a tab: a name and one line of plain words. `badge` is the work waiting there. */
export type SectionPage = Omit<SectionTab, "pages" | "pagesHint" | "onPagesOpen"> & Readonly<{ hint: string; path: string }>;
export const hasPages = (tab: SectionTab | undefined): tab is SectionTab & Readonly<{ pages: readonly SectionPage[] }> => (tab?.pages?.length ?? 0) > 1;

type Chrome = Readonly<{ title: string; /** The name of the tab open now: a page need not repeat it. */ current?: string | undefined; setTabs: (tabs: readonly SectionTab[] | null) => void }>;
const SectionChromeContext = createContext<Chrome | null>(null);
export const SectionChromeProvider = SectionChromeContext.Provider;

/** The tab on screen whose pages open from a button, in Classic and in Focus. */
export const SectionPagesContext = createContext<SectionTab | null>(null);

/**
 * Hands the section's own pages to the shell. Returns true when the shell draws them; false when there is no shell bar
 * (the Focus presentation), and the page then draws its own tabs. Which tabs a person gets is decided by the caller.
 */
export function useSectionTabs(tabs: readonly SectionTab[]): boolean {
  const chrome = useContext(SectionChromeContext);
  const latest = useRef(tabs);
  latest.current = tabs;
  const signature = tabs.map((tab) => `${tab.key}|${tab.label}|${tab.badge ?? ""}|${tab.selected}|${tab.pages?.map((page) => `${page.key}${page.badge ?? ""}${page.selected}`).join() ?? ""}`).join("\n");
  const setTabs = chrome?.setTabs;
  useEffect(() => {
    if (!setTabs) return;
    // onSelect always runs the page's newest handler, though the bar is redrawn only when something visible changed.
    setTabs(latest.current.map((tab) => ({ ...tab, onSelect: () => latest.current.find((item) => item.key === tab.key)?.onSelect(),
      pages: tab.pages?.map((page) => ({ ...page, onSelect: () => latest.current.find((item) => item.key === tab.key)?.pages?.find((item) => item.key === page.key)?.onSelect() })) })));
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

/** A page's heading. On a phone the heading of a page inside a tab is the button that opens the others. When the top bar already shows the same words, it stays for screen readers only. */
export function PageTitle({ children, className, ...props }: HTMLAttributes<HTMLHeadingElement> & Readonly<{ children: ReactNode }>) {
  const chrome = useContext(SectionChromeContext);
  const pagesTab = useContext(SectionPagesContext);
  if (hasPages(pagesTab ?? undefined) && pagesTab!.pages!.some((page) => page.selected && page.label === children))
    return <h1 className={cn("page-title", className)} {...props}><span className="max-md:hidden">{children}</span><PagesButton className="md:hidden" name={children as string} tab={pagesTab!} /></h1>;
  const same = (words: string | undefined) => typeof children === "string" && words?.toLowerCase() === children.toLowerCase();
  const repeated = same(chrome?.title) || same(chrome?.current);
  return <h1 className={repeated ? "page-title-hidden sr-only" : cn("page-title", className)} {...props}>{children}</h1>;
}
