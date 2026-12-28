import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const ReadingContext = createContext(false);

/**
 * Pages people read for long (the CRM): larger type, darker labels and comfortable press areas, set once by the
 * `reading` class in index.css. Dialogs and drawers opened from inside follow it although they are drawn elsewhere.
 */
export function Reading({ children, className }: { children: ReactNode; className?: string }) {
  return <ReadingContext.Provider value><div className={cn("reading min-w-0", className)}>{children}</div></ReadingContext.Provider>;
}
/** The class for a dialog that belongs to such a page. */
export function useReadingClass(): string | undefined { return useContext(ReadingContext) ? "reading" : undefined; }
