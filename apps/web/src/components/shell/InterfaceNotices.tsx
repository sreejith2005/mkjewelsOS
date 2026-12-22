import { Eye, RefreshCw, TriangleAlert } from "@/components/icons";
import { COMPANY_INTERFACE_LABELS } from "@jewelos/core";
import { useInterface } from "@/theme/InterfaceContext";

/**
 * Short, unobtrusive notices about the company interface, shown in both
 * presentations (they live in the startup shell, so they work even when Focus
 * code cannot load):
 * - a preview on this device, clearly marked, with Exit preview;
 * - a company change that waits until the person finishes what they are doing;
 * - Focus failing to load here, with the way back for the Super Admin.
 */
export function InterfaceNotices({ onOpenSettings }: Readonly<{ onOpenSettings?: (() => void) | undefined }>) {
  const ui = useInterface();
  if (ui.previewing) {
    return <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-gold/40 bg-task-accent-soft px-4 py-1.5 text-sm text-task-text" role="status">
      <span className="inline-flex items-center gap-1.5 font-semibold"><Eye aria-hidden className="size-4" />Preview: {COMPANY_INTERFACE_LABELS[ui.applied]} on this device only</span>
      <button className="min-h-11 rounded-md px-2 font-semibold text-gold-secondary underline underline-offset-2" onClick={ui.exitPreview} type="button">Exit preview</button>
    </div>;
  }
  if (ui.switchPending) {
    return <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-task-border bg-task-muted px-4 py-1.5 text-sm text-task-text" role="status">
      <span className="inline-flex items-center gap-1.5"><RefreshCw aria-hidden className="size-4" />The screen changes to {COMPANY_INTERFACE_LABELS[ui.target]} when you finish.</span>
      <button className="min-h-11 rounded-md px-2 font-semibold text-gold-secondary underline underline-offset-2" onClick={ui.applyNow} type="button">Change now</button>
    </div>;
  }
  if (ui.recovered && ui.canManage) {
    return <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-danger/40 bg-danger/10 px-4 py-1.5 text-sm text-task-text" role="alert">
      <span className="inline-flex items-center gap-1.5"><TriangleAlert aria-hidden className="size-4 text-danger" />Focus could not load on this device. Showing Classic.</span>
      {onOpenSettings ? <button className="min-h-11 rounded-md px-2 font-semibold text-gold-secondary underline underline-offset-2" onClick={onOpenSettings} type="button">Company interface</button> : null}
    </div>;
  }
  return null;
}
