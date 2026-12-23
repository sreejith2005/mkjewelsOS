import { useState } from "react";
import { ArrowDown, ArrowUp, Menu } from "@/components/icons";
import { Button, Modal } from "@/components/ui";
import { orderSidebarItems, sidebarItemKey } from "@jewelos/core";
import type { ShellNavItem } from "./ApplicationShell";
import type { SidebarOrder } from "./useSidebarOrder";

const dragType = "application/x-jewelos-sidebar";
const moveDirections = [
  { label: "up", step: -1, Icon: ArrowUp },
  { label: "down", step: 1, Icon: ArrowDown },
] as const;
const moveButton = "grid size-10 shrink-0 place-items-center rounded-md text-task-text-muted hover:bg-task-bg hover:text-task-text focus-visible:outline focus-visible:outline-gold aria-disabled:opacity-30";

export function SidebarOrderEditor({ items, preference, saveOrder, onClose, drawerModal }: {
  items: readonly ShellNavItem[];
  drawerModal: boolean;
  preference: SidebarOrder;
  saveOrder: NonNullable<SidebarOrder["save"]>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<{ keys: string[]; base: readonly string[] }>();
  const [saveState, setSaveState] = useState<"saving" | "error">();
  const saving = saveState === "saving";
  const [position, setPosition] = useState<number>();
  const rows = orderSidebarItems(items, draft?.keys ?? preference.order ?? []);

  function changeOrder(keys: string[]) {
    setDraft({ keys, base: draft?.base ?? preference.order ?? [] });
  }

  function move(from: number, to: number, returnFocus?: HTMLButtonElement) {
    if (saving || from < 0 || to < 0 || to >= rows.length || from === to) return;
    const keys = rows.map(sidebarItemKey);
    const moved = keys.splice(from, 1);
    keys.splice(to, 0, ...moved);
    changeOrder(keys);
    if (returnFocus) requestAnimationFrame(() => returnFocus.focus());
    setPosition(to + 1);
  }

  async function save() {
    if (!draft || saving) return;
    setSaveState("saving");
    // Keep sections temporarily unavailable to the user in their saved slots.
    const visible = new Set(items.map(sidebarItemKey));
    const remaining = rows.map(sidebarItemKey);
    const next = draft.keys.length === 0 ? [] : [
      ...draft.base.flatMap((key) => visible.has(key) ? remaining.splice(0, 1) : [key]),
      ...remaining,
    ];
    try {
      await saveOrder(next, draft.base);
      onClose();
    } catch {
      setSaveState("error");
    }
  }

  return (
    <Modal title="Customize sidebar" onClose={() => { if (!saving) onClose(); }} tone="light" mobileFullscreen overNavigationDrawer={drawerModal}>
      {preference.order === null ? (
        <div>
          <p role="alert">Couldn’t load the company sidebar order.</p>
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
                  <span className="flex min-w-0 flex-1 items-center gap-2 break-words text-sm font-medium sm:cursor-grab"
                    draggable={!saving} onDragStart={(event) => event.dataTransfer.setData(dragType, key)}>
                    <Menu aria-hidden className="hidden size-4 shrink-0 text-task-text-muted sm:block" />
                    {item.label}
                  </span>
                  {moveDirections.map(({ label, step, Icon }) => {
                    const target = index + step;
                    return <button aria-label={"Move " + item.label + " " + label} aria-disabled={saving || target < 0 || target >= rows.length}
                      className={moveButton} key={label} onClick={(event) => move(index, target, event.currentTarget)} type="button"><Icon aria-hidden className="size-4" /></button>;
                  })}
                </li>
              );
            })}
          </ol>
          <p aria-live="polite" className="sr-only">{position ? "Moved to position " + position : null}</p>
          {saveState === "error" ? <p className="mt-3 text-task-overdue" role="alert">Couldn’t save. Reopen Customize sidebar to try again.</p> : null}
          <div className="sticky bottom-0 mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-task-border bg-task-bg py-2">
            <Button disabled={saving} onClick={() => changeOrder([])} type="button" variant="ghost">Reset to default</Button>
            <Button disabled={saving || !draft} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save for everyone"}</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
