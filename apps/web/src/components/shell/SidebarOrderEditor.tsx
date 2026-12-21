import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { orderSidebarItems, sidebarItemKey } from "@jewelos/core";
import type { ShellNavItem } from "./ApplicationShell";
import type { SidebarOrder } from "./useSidebarOrder";

const dragType = "application/x-jewelos-sidebar";
const moveButton = "grid size-10 shrink-0 place-items-center rounded-md text-task-text-muted hover:bg-task-bg hover:text-task-text focus-visible:outline focus-visible:outline-gold aria-disabled:opacity-30";

export function SidebarOrderEditor({ items, preference, onClose, drawerModal }: {
  items: readonly ShellNavItem[];
  drawerModal: boolean;
  preference: SidebarOrder;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [position, setPosition] = useState<number>();
  const rows = orderSidebarItems(items, draft ?? preference.order ?? []);

  function move(from: number, to: number, returnFocus?: HTMLButtonElement) {
    if (saving || from < 0 || to < 0 || to >= rows.length || from === to) return;
    const keys = rows.map(sidebarItemKey);
    const moved = keys.splice(from, 1);
    keys.splice(to, 0, ...moved);
    setDraft(keys);
    if (returnFocus) requestAnimationFrame(() => returnFocus.focus());
    setPosition(to + 1);
  }

  async function save() {
    if (draft === null || saving) return;
    setSaving(true);
    setSaveFailed(false);
    // Keep sections temporarily unavailable to the user in their saved slots.
    const visible = new Set(items.map(sidebarItemKey));
    const remaining = rows.map(sidebarItemKey);
    const next = draft.length === 0 ? [] : [
      ...(preference.order ?? []).flatMap((key) => visible.has(key) ? remaining.splice(0, 1) : [key]),
      ...remaining,
    ];
    try {
      await preference.save(next);
      onClose();
    } catch {
      setSaveFailed(true);
      setSaving(false);
    }
  }

  return (
    <Modal title="Customize sidebar" onClose={() => { if (!saving) onClose(); }} tone="light" mobileFullscreen overNavigationDrawer={drawerModal}>
      {preference.order === null ? (
        <div>
          <p role="alert">Couldn’t load your sidebar order.</p>
          <Button className="mt-3" onClick={preference.retry} type="button" variant="secondary">Try again</Button>
        </div>
      ) : preference.order === undefined ? (
        <p role="status">Loading sidebar order…</p>
      ) : (
        <>
          <ol aria-label="Sidebar sections" className="space-y-1">
            {rows.map((item, index) => {
              const key = sidebarItemKey(item);
              return (
                <li className="flex min-h-11 items-center gap-1 rounded-lg border border-task-border bg-task-muted px-2" key={key}
                  onDragOver={(event) => { if (event.dataTransfer.types.includes(dragType)) event.preventDefault(); }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const key = event.dataTransfer.getData(dragType);
                    move(rows.findIndex((row) => sidebarItemKey(row) === key), index);
                  }}>
                  <span aria-hidden className="hidden cursor-grab px-1 text-task-text-muted sm:block"
                    draggable={!saving} onDragStart={(event) => event.dataTransfer.setData(dragType, key)}>
                    <GripVertical className="size-4" />
                  </span>
                  <item.Icon className="mx-1 size-4 shrink-0 text-task-text-muted" />
                  <span className="min-w-0 flex-1 break-words text-sm font-medium">{item.label}</span>
                  <button aria-label={`Move ${item.label} up`} aria-disabled={saving || index === 0}
                    className={moveButton} onClick={(event) => move(index, index - 1, event.currentTarget)} type="button"><ArrowUp aria-hidden className="size-4" /></button>
                  <button aria-label={`Move ${item.label} down`} aria-disabled={saving || index === rows.length - 1}
                    className={moveButton} onClick={(event) => move(index, index + 1, event.currentTarget)} type="button"><ArrowDown aria-hidden className="size-4" /></button>
                </li>
              );
            })}
          </ol>
          <p aria-live="polite" className="sr-only">{position ? "Moved to position " + position : null}</p>
          {saveFailed ? <p className="mt-3 text-task-overdue" role="alert">Couldn’t save your sidebar order. Try again.</p> : null}
          <div className="sticky bottom-0 mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-task-border bg-task-bg py-2">
            <Button disabled={saving} onClick={() => setDraft([])} type="button" variant="ghost">Reset to default</Button>
            <Button disabled={saving || draft === null} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save"}</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
