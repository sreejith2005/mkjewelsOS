import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Search, ShieldCheck, Wrench } from "@/components/icons";
import {
  ALL_MENU_ITEMS, FEATURE_REGISTRY, featureAncestors, featureChildren, featureNode, getLauncherMenuForRole, isFeatureSwitchedOn, isSectionDestination,
  NAVIGATION_GROUPS, PERMISSION_CATALOG, type FeatureNode, type PageId, type SectionControls,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { PageHeader } from "@/components/ds";
import { cn } from "@/lib/utils";

/** Sections that are switched with another one (Tasks, FMS, Task Control) or only exist as menu identifiers. */
const ROLE_NAMES: Readonly<Record<string, string>> = { super_admin: "Super Admin", admin: "Admin", manager: "Manager", hr: "HR", crm: "CRM department", staff: "Staff", doer: "Doer", housekeeping: "Housekeeping" };

function Toggle({ on, label, onChange, disabled, large }: Readonly<{ on: boolean; label: string; onChange: () => void; disabled?: boolean; large?: boolean }>) {
  return (
    <button aria-checked={on} aria-label={label} className={cn("relative shrink-0 rounded-full transition", large ? "h-7 w-12" : "h-5 w-9", on ? "bg-success" : "bg-task-overdue/70")} disabled={disabled} onClick={(event) => { event.stopPropagation(); onChange(); }} role="switch" type="button">
      <span className={cn("absolute rounded-full bg-task-bg transition", large ? "top-1 size-5" : "top-0.5 size-4", on ? (large ? "left-6" : "left-4") : (large ? "left-1" : "left-0.5"))} />
    </button>
  );
}

/** Every part below a section or part, in registry order. */
function descendants(parent: string): FeatureNode[] {
  return featureChildren(parent).flatMap((child) => [child, ...descendants(child.id)]);
}

const matches = (label: string, query: string) => label.toLowerCase().includes(query);

/**
 * Developer Mode as its own page (owner 2026-12-19): every section on the left with its switch; the chosen section's
 * parts (its tabs, pages and, for CRM, each CRM: 0608), then its features (its permissions in the catalog) and who may
 * use them by default, on the right. A section or part switched off is hidden from everyone except Super Admins, in the
 * app and, for server-checked parts, on the server; switching a section or part off keeps the choices below it for
 * when it comes back. Each save is audited by save_section_controls_with_audit. The switches never change permissions.
 */
export function DeveloperModePage({ controls, saving, onSave, onBack, onOpenPermissions }: Readonly<{
  controls: SectionControls; saving: boolean; onSave: (next: SectionControls) => Promise<void> | void; onBack: () => void;
  /** Goes to an address in Permission management (App's navigate). */
  onOpenPermissions: (path: string) => void;
}>) {
  const sections = useMemo(() => {
    const described = new Map(getLauncherMenuForRole("super_admin").map((item) => [item.id, item.description]));
    const order = NAVIGATION_GROUPS.flatMap((group) => group.pages.map((page) => ({ page, group: group.label })));
    const listed = new Set(order.map((item) => item.page));
    const extra = ALL_MENU_ITEMS.filter((item) => !listed.has(item.id)).map((item) => ({ page: item.id, group: "Other" }));
    return [...order, ...extra]
      // The same sections as the menu: a section merged into another (SECTION_PARENT) is switched with it.
      .filter((item) => isSectionDestination(item.page))
      .map((item) => ({ ...item, label: ALL_MENU_ITEMS.find((menu) => menu.id === item.page)?.label ?? item.page, description: described.get(item.page) ?? null }));
  }, []);
  const [selected, setSelected] = useState<PageId>(sections[0]?.page ?? "home");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  // A search finds sections by their name or by the name of any part inside them.
  const shown = sections.filter((item) => !needle || matches(item.label, needle) || descendants(item.page).some((part) => matches(part.label, needle)));
  const current = (needle ? shown : sections).find((item) => item.page === selected) ?? shown[0] ?? sections[0];
  const offSections = sections.filter((item) => controls.section_availability[item.page] === false).length;
  const offParts = FEATURE_REGISTRY.filter((part) => !isFeatureSwitchedOn(controls, part.id)).length;
  const offCount = offSections + offParts;
  const partsOff = (page: PageId) => descendants(page).filter((part) => !isFeatureSwitchedOn(controls, part.id)).length;

  const flip = (page: PageId) => {
    const next = !controls.section_availability[page];
    const label = sections.find((item) => item.page === page)?.label ?? page;
    if (!next && !window.confirm(`Switch off ${label}? It disappears for everyone except Super Admins until you switch it on again.`)) return;
    void onSave({ ...controls, section_availability: { ...controls.section_availability, [page]: next } });
  };

  const flipPart = (part: FeatureNode) => {
    const next = !isFeatureSwitchedOn(controls, part.id);
    const where = featureAncestors(part.id).map((id) => featureNode(id)?.label ?? sections.find((item) => item.page === id)?.label ?? id).reverse().join(" › ");
    if (!next && !window.confirm(`Switch off ${part.label} (${where})? It disappears for everyone except Super Admins until you switch it on again.`)) return;
    void onSave({ ...controls, feature_availability: { ...controls.feature_availability, [part.id]: next } });
  };

  if (!current) return null;
  const module = PERMISSION_CATALOG.find((item) => item.kind === "module" && item.pageId === current.page);
  const permissions = module ? PERMISSION_CATALOG.filter((item) => item.category === module.category) : [];
  const on = controls.section_availability[current.page] !== false;

  return (
    <div className="w-full">
      <PageHeader
        actions={<Button onClick={onBack} variant="secondary"><ArrowLeft className="size-4" />Settings</Button>}
        eyebrow={offCount ? [offSections ? `${offSections} section${offSections === 1 ? "" : "s"} off` : "", offParts ? `${offParts} part${offParts === 1 ? "" : "s"} off` : ""].filter(Boolean).join(" · ") : "Everything is on"}
        icon={Wrench}
        title="Developer Mode"
      />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <nav aria-label="Sections" className="self-start rounded-[1.375rem] border border-task-border bg-task-bg p-2 lg:sticky lg:top-20">
          <label className="relative mb-2 block"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a section or part" className="field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a section, tab or page" value={query} /></label>
          {needle && !shown.length ? <p className="px-3 py-2 text-sm text-task-text-muted">Nothing matches “{query.trim()}”.</p> : null}
          <ul className="max-h-[70vh] space-y-0.5 overflow-y-auto">
            {shown.map((item, index) => (
              <li key={item.page}>
                {index === 0 || shown[index - 1]?.group !== item.group ? <p className="px-3 pb-1 pt-3 text-xs font-semibold text-task-text-muted">{item.group}</p> : null}
                <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2", item.page === current.page ? "bg-gold/15" : "hover:bg-task-muted/60")}>
                  <button aria-current={item.page === current.page ? "page" : undefined} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-task-text" onClick={() => setSelected(item.page)} type="button">{item.label}{partsOff(item.page) ? <span className="ml-1.5 text-xs font-semibold text-task-overdue">· {partsOff(item.page)} off</span> : null}</button>
                  <Toggle disabled={saving} label={`${item.label} on or off`} on={controls.section_availability[item.page] !== false} onChange={() => flip(item.page)} />
                </div>
              </li>
            ))}
          </ul>
        </nav>

        <section className="min-w-0 space-y-4">
          <div className="ds-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-task-text-muted">{current.group}</p>
                <h2 className="text-xl font-extrabold tracking-[-0.02em] text-task-text">{current.label}</h2>
                {current.description ? <p className="mt-1 text-sm text-task-text-muted">{current.description}</p> : null}
              </div>
              <div className="flex items-center gap-3">
                <span className={cn("text-sm font-semibold", on ? "text-success" : "text-task-overdue")}>{on ? "On for everyone" : "Off (Super Admins only)"}</span>
                <Toggle disabled={saving} label={`${current.label} on or off`} large on={on} onChange={() => flip(current.page)} />
              </div>
            </div>
            {!on ? <div className="mt-3"><Notice tone="danger">People who open {current.label} see that it is unavailable, and the server refuses its data. Super Admins still see it.</Notice></div> : null}
          </div>

          <PartsCard controls={controls} needle={needle} onFlip={flipPart} saving={saving} section={current.page} sectionLabel={current.label} sectionOn={on} />

          {permissions.length ? (
            <div className="ds-card p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="flex-1 text-base font-extrabold tracking-[-0.02em] text-task-text">Features and who can use them</h3>
                <Button onClick={() => onOpenPermissions("/settings/permissions")} variant="secondary"><ShieldCheck className="size-4" />Change in Permission management</Button>
              </div>
              <ul className="divide-y divide-task-border rounded-xl border border-task-border">
                {permissions.map((permission) => (
                  <li className="px-3 py-2.5" key={permission.key}>
                    <p className="text-sm font-medium text-task-text">{permission.label}{permission.kind === "module" ? <span className="ml-2 rounded-full bg-task-muted px-2 py-0.5 text-xs font-semibold text-task-text-muted">Opens the section</span> : null}</p>
                    <p className="text-xs text-task-text-muted">{permission.description}</p>
                    <p className="mt-1 text-xs text-task-text-muted">By default: {permission.defaultRoles.length ? permission.defaultRoles.map((role) => ROLE_NAMES[role] ?? role).join(", ") : "nobody (given person by person)"}</p>
                    <button className="mt-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onOpenPermissions(`/settings/permissions?key=${permission.key}`)} type="button">Who has access</button>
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

/**
 * The parts of one section as a tree: each with its own switch, how many are on, and "Closed by …" when its own switch
 * is on but a section or part above it is off. Switching a parent off keeps the children's own choices.
 */
function PartsCard({ controls, needle, onFlip, saving, section, sectionLabel, sectionOn }: Readonly<{
  controls: SectionControls; needle: string; onFlip: (part: FeatureNode) => void; saving: boolean; section: PageId; sectionLabel: string; sectionOn: boolean;
}>) {
  const all = descendants(section);
  if (!all.length) return null;
  const onCount = all.filter((part) => isFeatureSwitchedOn(controls, part.id)).length;
  const closedBy = (part: FeatureNode): string | null => {
    for (const id of featureAncestors(part.id)) {
      if (id === section) return sectionOn ? null : sectionLabel;
      if (!isFeatureSwitchedOn(controls, id)) return featureNode(id)?.label ?? id;
    }
    return null;
  };
  const rows = (parent: string, depth: number): ReactNode[] => featureChildren(parent).map((part) => {
    const own = isFeatureSwitchedOn(controls, part.id);
    const blocked = own ? closedBy(part) : null;
    const hit = needle !== "" && matches(part.label, needle);
    const children = featureChildren(part.id);
    return (
      <Fragment key={part.id}>
        <li className={cn("flex items-center gap-3 py-2.5 pr-3", hit && "bg-gold/10")} style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
          <div className="min-w-0 flex-1">
            <p className={cn("text-sm font-medium", own && !blocked ? "text-task-text" : "text-task-text-muted")}>{part.label}</p>
            <p className="text-xs text-task-text-muted">
              {!own ? "Off" : blocked ? `Closed by ${blocked}` : "On"}
              {children.length ? ` · ${descendants(part.id).filter((child) => isFeatureSwitchedOn(controls, child.id)).length} of ${descendants(part.id).length} inside on` : ""}
            </p>
          </div>
          <Toggle disabled={saving} label={`${part.label} in ${featureNode(part.parent)?.label ?? sectionLabel} on or off`} on={own} onChange={() => onFlip(part)} />
        </li>
        {rows(part.id, depth + 1)}
      </Fragment>
    );
  });
  return (
    <div className="ds-card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h3 className="flex-1 text-base font-extrabold tracking-[-0.02em] text-task-text">Tabs and pages</h3>
        <span className="text-sm text-task-text-muted">{onCount} of {all.length} on</span>
      </div>
      <ul aria-label={`${sectionLabel} tabs and pages`} className="divide-y divide-task-border rounded-xl border border-task-border">{rows(section, 0)}</ul>
      <p className="mt-2 text-xs text-task-text-muted">A part switched off is hidden from everyone except Super Admins. Permissions do not change.</p>
    </div>
  );
}
