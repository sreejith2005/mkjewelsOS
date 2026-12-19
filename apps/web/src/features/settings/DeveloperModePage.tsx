import { useMemo, useState } from "react";
import { ArrowLeft, Search, ShieldCheck, Wrench } from "lucide-react";
import {
  ALL_MENU_ITEMS, getLauncherMenuForRole, isImplementedPage, NAVIGATION_GROUPS, PERMISSION_CATALOG, type PageId, type SectionControls,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { PageHeader } from "@/components/ds";
import { cn } from "@/lib/utils";

/** Sections that are switched with another one (Tasks, FMS, Task Control) or only exist as menu identifiers. */
const HIDDEN: ReadonlySet<PageId> = new Set(["meeting_ai", "delegation_tasks", "recurring_todo", "fms_tasks", "task_evidence"]);
const ROLE_NAMES: Readonly<Record<string, string>> = { super_admin: "Super Admin", admin: "Admin", manager: "Manager", hr: "HR", crm: "CRM department", staff: "Staff", doer: "Doer", housekeeping: "Housekeeping" };

function Toggle({ on, label, onChange, disabled, large }: Readonly<{ on: boolean; label: string; onChange: () => void; disabled?: boolean; large?: boolean }>) {
  return (
    <button aria-checked={on} aria-label={label} className={cn("relative shrink-0 rounded-full transition", large ? "h-7 w-12" : "h-5 w-9", on ? "bg-success" : "bg-task-overdue/70")} disabled={disabled} onClick={(event) => { event.stopPropagation(); onChange(); }} role="switch" type="button">
      <span className={cn("absolute rounded-full bg-task-bg transition", large ? "top-1 size-5" : "top-0.5 size-4", on ? (large ? "left-6" : "left-4") : (large ? "left-1" : "left-0.5"))} />
    </button>
  );
}

/**
 * Developer Mode as its own page (owner 2026-12-19): every section on the left with its switch; the chosen section's
 * features (its permissions in the catalog) and who may use them by default on the right. A section switched off is hidden from everyone except Super Admins,
 * in the app and on the server (module_enabled); each save is audited by save_section_availability_with_audit.
 */
export function DeveloperModePage({ controls, saving, onSave, onBack, onOpenPermissions }: Readonly<{
  controls: SectionControls; saving: boolean; onSave: (next: SectionControls) => Promise<void> | void; onBack: () => void; onOpenPermissions: () => void;
}>) {
  const sections = useMemo(() => {
    const described = new Map(getLauncherMenuForRole("super_admin").map((item) => [item.id, item.description]));
    const order = NAVIGATION_GROUPS.flatMap((group) => group.pages.map((page) => ({ page, group: group.label })));
    const listed = new Set(order.map((item) => item.page));
    const extra = ALL_MENU_ITEMS.filter((item) => !listed.has(item.id)).map((item) => ({ page: item.id, group: "Other" }));
    return [...order, ...extra]
      .filter((item) => isImplementedPage(item.page) && !HIDDEN.has(item.page))
      .map((item) => ({ ...item, label: ALL_MENU_ITEMS.find((menu) => menu.id === item.page)?.label ?? item.page, description: described.get(item.page) ?? null }));
  }, []);
  const [selected, setSelected] = useState<PageId>(sections[0]?.page ?? "home");
  const [query, setQuery] = useState("");
  const shown = sections.filter((item) => !query.trim() || item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const current = sections.find((item) => item.page === selected) ?? sections[0];
  const offCount = sections.filter((item) => controls.section_availability[item.page] === false).length;

  const flip = (page: PageId) => {
    const next = !controls.section_availability[page];
    const label = sections.find((item) => item.page === page)?.label ?? page;
    if (!next && !window.confirm(`Switch off ${label}? It disappears for everyone except Super Admins until you switch it on again.`)) return;
    void onSave({ ...controls, section_availability: { ...controls.section_availability, [page]: next } });
  };

  if (!current) return null;
  const module = PERMISSION_CATALOG.find((item) => item.kind === "module" && item.pageId === current.page);
  const permissions = module ? PERMISSION_CATALOG.filter((item) => item.category === module.category) : [];
  const on = controls.section_availability[current.page] !== false;

  return (
    <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
      <PageHeader
        actions={<Button onClick={onBack} variant="secondary"><ArrowLeft className="size-4" />Settings</Button>}
        eyebrow={offCount ? `${offCount} section${offCount === 1 ? "" : "s"} off` : "Every section is on"}
        icon={Wrench}
        title="Developer Mode"
      />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <nav aria-label="Sections" className="self-start rounded-[1.375rem] border border-task-border bg-task-bg p-2 lg:sticky lg:top-20">
          <label className="relative mb-2 block"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a section" className="field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a section" value={query} /></label>
          <ul className="max-h-[70vh] space-y-0.5 overflow-y-auto">
            {shown.map((item, index) => (
              <li key={item.page}>
                {index === 0 || shown[index - 1]?.group !== item.group ? <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">{item.group}</p> : null}
                <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2", item.page === current.page ? "bg-gold/15" : "hover:bg-task-muted/60")}>
                  <button aria-current={item.page === current.page ? "page" : undefined} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-task-text" onClick={() => setSelected(item.page)} type="button">{item.label}</button>
                  <Toggle disabled={saving} label={`${item.label} on or off`} on={controls.section_availability[item.page] !== false} onChange={() => flip(item.page)} />
                </div>
              </li>
            ))}
          </ul>
        </nav>

        <section className="min-w-0 space-y-4">
          <div className="rounded-[1.375rem] border border-task-border bg-task-bg p-4 sm:p-5">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-task-text-muted">{current.group}</p>
                <h2 className="text-xl font-semibold text-task-text">{current.label}</h2>
                {current.description ? <p className="mt-1 text-sm text-task-text-muted">{current.description}</p> : null}
              </div>
              <div className="flex items-center gap-3">
                <span className={cn("text-sm font-semibold", on ? "text-success" : "text-task-overdue")}>{on ? "On for everyone" : "Off (Super Admins only)"}</span>
                <Toggle disabled={saving} label={`${current.label} on or off`} large on={on} onChange={() => flip(current.page)} />
              </div>
            </div>
            {!on ? <div className="mt-3"><Notice tone="danger">People who open {current.label} see that it is unavailable, and the server refuses its data. Super Admins still see it.</Notice></div> : null}
          </div>

          {permissions.length ? (
            <div className="rounded-[1.375rem] border border-task-border bg-task-bg p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="flex-1 text-base font-semibold text-task-text">Features and who can use them</h3>
                <Button onClick={onOpenPermissions} variant="secondary"><ShieldCheck className="size-4" />Change in Permission management</Button>
              </div>
              <ul className="divide-y divide-task-border rounded-xl border border-task-border">
                {permissions.map((permission) => (
                  <li className="px-3 py-2.5" key={permission.key}>
                    <p className="text-sm font-medium text-task-text">{permission.label}{permission.kind === "module" ? <span className="ml-2 rounded-full bg-task-muted px-2 py-0.5 text-[11px] font-semibold text-task-text-muted">Opens the section</span> : null}</p>
                    <p className="text-xs text-task-text-muted">{permission.description}</p>
                    <p className="mt-1 text-xs text-task-text-muted">By default: {permission.defaultRoles.length ? permission.defaultRoles.map((role) => ROLE_NAMES[role] ?? role).join(", ") : "nobody (given person by person)"}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-task-text-muted">Defaults can be changed per role, department, designation or person in Permission management.</p>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
