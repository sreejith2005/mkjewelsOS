import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Building2, Briefcase, Lock, Plus, Search, User, X } from "@/components/icons";
import {
  AUDIENCE_ROLES, PERMISSION_CATALOG, PERMISSION_CATEGORIES, audienceChangeCount, audienceChanges, audienceDifference, audienceEditable,
  audienceMode, customRoleAllows, explainAudience, getPermissionDefinition, isPersonOnly, isStaleSaveError, rulesOf,
  withCustomRole, withEffect, withMode, withRole,
  type OfficePhoneMissing, type AudiencePerson, type AudienceRules, type AudienceTarget, type PermissionAudience, type PermissionEffect, type PermissionExplanation, type PermissionKey,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { Chip, Pills, Progress, Segmented } from "@/components/kit";
import { EmptyMessage, ErrorPanel, LoadingPanels, Panel } from "@/features/analytics/components";
import { roleTitle } from "@/lib/format";
import { revealPageDetail } from "@/lib/revealPageDetail";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { permissionCategoryTitle } from "./AccessSections";
import { fetchPermissionAccessOverview, fetchPermissionAudience, savePermissionAudience, type PermissionAccessOverview } from "./api";
import { loadOfficePhoneMissing } from "@jewelos/data/customers/calling";

/** Phones are read only for people with an office phone in Users (migrations 0616, 0628); the others are marked. */
const OFFICE_PHONE_PERMISSION: PermissionKey = "calls.phone_history";
const OFFICE_PHONE_NOTE = { none: "No office phone number: not read", same_as_personal: "Official number is the same as the personal one: not read", shared: "Shares an official number: choose Used now by in Users > Official numbers" } as const;

/**
 * Who has access (owner 2026-12-24, migration 0614): every permission with how many people have it; one permission at
 * a time with its rules and every person's result and reason; and its rules edited as "Everyone, except…" or "Only…".
 * The rules are the same ones the Give access page sets (the same audited savers write
 * them), so every tab shows the same thing. Nothing is saved until Save, and the change shows who gains and who loses
 * access first. The database decides access again on save.
 */
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : typeof cause === "object" && cause && "message" in cause && typeof cause.message === "string" ? cause.message : "The request failed.");
const GROUPS = PERMISSION_CATEGORIES.map((category) => ({ category, items: PERMISSION_CATALOG.filter((item) => item.category === category) })).filter((group) => group.items.length);

export function AccessAudienceTab({ selfId, initialKey, onSaved }: Readonly<{ selfId: string | undefined; initialKey: PermissionKey | null; onSaved: () => Promise<void> }>) {
  const [overview, setOverview] = useState<PermissionAccessOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PermissionKey | null>(initialKey);
  const [query, setQuery] = useState("");
  const desktop = useMediaQuery("(min-width: 1024px)");
  const detailRef = useRef<HTMLDivElement>(null);
  const overviewEpoch = useRef(0);

  const loadOverview = useCallback(async () => {
    const request = ++overviewEpoch.current;
    try { const next = await fetchPermissionAccessOverview(); if (request === overviewEpoch.current) { setOverview(next); setOverviewError(null); } }
    catch (cause) { if (request === overviewEpoch.current) setOverviewError(errorText(cause)); }
  }, []);
  useEffect(() => { void loadOverview(); return () => { overviewEpoch.current++; }; }, [loadOverview]);

  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !needle || `${item.label} ${item.description} ${group.category}`.toLowerCase().includes(needle)),
  })).filter((group) => group.items.length), [needle]);

  const choose = (key: PermissionKey) => { setSelected(key); revealPageDetail(detailRef.current); };
  // On a computer the first permission is open, so the page is never half empty.
  const shownKey = selected ?? (desktop ? GROUPS[0]?.items[0]?.key ?? null : null);
  const list = (
    <Panel title="Permissions" description={overview ? `${overview.people} people` : undefined}>
      <label className="relative mb-3 block"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-task-text-muted" />
        <input aria-label="Find a permission" className="task-field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Section or permission" value={query} /></label>
      {overviewError ? <div className="mb-3"><Notice tone="danger">{overviewError}</Notice></div> : null}
      {!groups.length ? <EmptyMessage>Nothing matches “{query.trim()}”.</EmptyMessage> : null}
      <div className="-mx-4 -mb-3">{groups.map((group) => <div key={group.category}>
        <p className="bg-task-muted px-4 py-1.5 text-xs font-semibold text-task-text-muted">{permissionCategoryTitle(group.category)}</p>
        <ul className="divide-y divide-task-border">{group.items.map((item) => {
          const count = overview?.allowed[item.key];
          return <li key={item.key}><button aria-current={item.key === shownKey} className={`flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-task-muted ${item.key === shownKey ? "bg-tint-gold" : ""}`} onClick={() => choose(item.key)} type="button">
            <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-sm font-medium">{audienceEditable(item.key) ? null : <Lock aria-label="Fixed" className="size-3.5 shrink-0 text-task-text-muted" />}<span className="truncate">{item.label}</span></span>
              {overview && count !== undefined ? <Progress className="mt-1.5" done={count} height={4} total={overview.people} /> : null}</span>
            <span className="shrink-0 text-xs tabular-nums text-task-text-muted">{overview && count !== undefined ? `${count}/${overview.people}` : "…"}</span>
          </button></li>;
        })}</ul>
      </div>)}</div>
    </Panel>
  );
  const detail = shownKey
    ? <AudienceDetail key={shownKey} onBack={desktop ? null : () => setSelected(null)} onSaved={async () => { await Promise.all([loadOverview(), onSaved()]); }} permission={shownKey} selfId={selfId} />
    : <Notice>Choose a permission to see who has it and why, and to change who gets it.</Notice>;
  if (!desktop) return selected ? <div ref={detailRef}>{detail}</div> : list;
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]">{list}<div className="min-w-0 scroll-mt-32" ref={detailRef}>{detail}</div></div>;
}

type Filter = "with" | "without" | "changing";

function AudienceDetail({ permission, selfId, onBack, onSaved }: Readonly<{ permission: PermissionKey; selfId: string | undefined; onBack: (() => void) | null; onSaved: () => Promise<void> }>) {
  const definition = getPermissionDefinition(permission);
  const [audience, setAudience] = useState<PermissionAudience | null>(null);
  const [rules, setRules] = useState<AudienceRules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<Filter>("with");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<PermissionEffect | null>(null);
  const epoch = useRef(0);

  const load = useCallback(async () => {
    const request = ++epoch.current;
    try { const next = await fetchPermissionAudience(permission); if (request === epoch.current) { setAudience(next); setRules(rulesOf(next)); setError(null); } }
    catch (cause) { if (request === epoch.current) setError(errorText(cause)); }
  }, [permission]);
  useEffect(() => { void load(); return () => { epoch.current++; }; }, [load]);
  const [officeMissing, setOfficeMissing] = useState<ReadonlyMap<string, OfficePhoneMissing>>(new Map());
  useEffect(() => {
    setOfficeMissing(new Map());
    if (permission !== OFFICE_PHONE_PERMISSION) return;
    let active = true;
    // Only a note beside names: if it cannot be read the list still works.
    loadOfficePhoneMissing().then((next) => { if (active) setOfficeMissing(next); }, () => undefined);
    return () => { active = false; };
  }, [permission]);

  const saved = useMemo(() => (audience ? rulesOf(audience) : null), [audience]);
  const changes = useMemo(() => (saved && rules ? audienceChanges(saved, rules) : null), [rules, saved]);
  const changeCount = changes ? audienceChangeCount(changes) : 0;
  const difference = useMemo(() => (audience && rules && changeCount ? audienceDifference(audience, rules) : { gain: [], lose: [] }), [audience, changeCount, rules]);
  const explained = useMemo(() => new Map((audience?.people ?? []).map((person) => [person.id, rules && audience ? explainAudience(permission, person, rules, audience.scopeEnforced) : null])), [audience, permission, rules]);
  const departmentNames = useMemo(() => new Map((audience?.departments ?? []).map((item) => [item.id, item.name])), [audience]);
  const designationNames = useMemo(() => new Map((audience?.designations ?? []).map((item) => [item.id, item.name])), [audience]);

  if (error && !audience) return <ErrorPanel message={error} onRetry={() => void load()} />;
  if (!audience || !rules || !saved || !changes || !definition) return <LoadingPanels count={2} />;

  const editable = audienceEditable(permission);
  const personOnly = isPersonOnly(permission);
  const groupsAllowed = editable && !personOnly;
  const mode = audienceMode(permission, rules, audience.customRoles);
  const crmDepartments = audience.departments.filter((item) => item.isCrm).map((item) => item.id);
  // With no change pending the database's own answer is shown; with changes, the preview by the same rules.
  const allowedNow = (person: AudiencePerson) => (changeCount ? explained.get(person.id)?.effective ?? person.allowed : person.allowed);
  const withAccess = audience.people.filter(allowedNow);
  const changing = new Set([...difference.gain, ...difference.lose].map((person) => person.id));
  const needle = search.trim().toLowerCase();
  const people = audience.people.filter((person) => (filter === "with" ? allowedNow(person) : filter === "without" ? !allowedNow(person) : changing.has(person.id))
    && (!needle || `${person.name} ${person.code ?? ""}`.toLowerCase().includes(needle)));

  const set = (target: AudienceTarget, id: string, effect: PermissionEffect | null) => { setFeedback(null); setRules((current) => (current ? withEffect(current, target, id, effect) : current)); };
  const why = (explanation: PermissionExplanation | null | undefined, person: AudiencePerson): string => {
    if (!explanation) return "";
    switch (explanation.decidedBy) {
      case "user": return explanation.user === "grant" ? "Allowed by name" : "Not allowed by name";
      case "designation": return `Designation ${designationNames.get(person.designationId ?? "") ?? ""}: ${explanation.designation === "grant" ? "allowed" : "not allowed"}`;
      case "department": return `Department ${departmentNames.get(person.departmentId ?? "") ?? ""}: ${explanation.department === "grant" ? "allowed" : "not allowed"}`;
      case "authority": return explanation.effectiveRole === "super_admin" ? "Super Admin: everything" : "Follows dashboard authority";
      case "protected": return "Super Admin only";
      case "scope": return "Store or franchise manager";
      default: { const own = audience.customRoles?.find((role) => role.id === person.customRoleId && typeof rules.customRoles?.[role.id] === "boolean");
        return own ? `Role ${own.name}: ${explanation.roleDefault ? "allowed" : "not allowed"}` : `Role ${roleTitle(explanation.effectiveRole)}${explanation.roleConfigured ? "" : " (default)"}: ${explanation.roleDefault ? "allowed" : "not allowed"}`; }
    }
  };
  const save = async () => {
    setSaving(true); setFeedback(null);
    try {
      const next = await savePermissionAudience(permission, audience.revision, changes);
      setAudience(next); setRules(rulesOf(next));
      await onSaved();
      setFeedback({ tone: "success", text: `Saved. ${next.people.filter((person) => person.allowed).length} of ${next.people.length} people have ${definition.label} now.` });
    } catch (cause) {
      if (isStaleSaveError(cause)) { await load(); setFeedback({ tone: "danger", text: "Someone changed this permission meanwhile. It has been reloaded; make your change again." }); }
      else setFeedback({ tone: "danger", text: errorText(cause) });
    } finally { setSaving(false); }
  };

  const entries = (effect: PermissionEffect) => [
    ...audience.departments.filter((item) => rules.departments[item.id] === effect).map((item) => ({ target: "departments" as const, id: item.id, name: item.name, note: `${item.members} ${item.members === 1 ? "person" : "people"}`, Icon: Building2 })),
    ...audience.designations.filter((item) => rules.designations[item.id] === effect).map((item) => ({ target: "designations" as const, id: item.id, name: item.name, note: `${item.members} ${item.members === 1 ? "person" : "people"}`, Icon: Briefcase })),
    ...audience.people.filter((item) => rules.people[item.id] === effect).map((item) => ({ target: "people" as const, id: item.id, name: item.name, note: item.code ?? "", Icon: User })),
  ];
  const listOf = (effect: PermissionEffect, title: string) => {
    const shown = entries(effect);
    return <div className="rounded-xl border border-task-border p-3" key={effect}>
      <div className="mb-2 flex items-center justify-between gap-2"><p className="text-sm font-semibold">{title} <span className="font-normal tabular-nums text-task-text-muted">({shown.length})</span></p>
        {editable ? <Button aria-expanded={adding === effect} disabled={saving} onClick={() => setAdding(adding === effect ? null : effect)} type="button" variant="secondary"><Plus />Add</Button> : null}</div>
      {shown.length ? <ul className="flex flex-wrap gap-2">{shown.map((entry) => <li className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-task-border bg-task-bg py-1 pl-3 pr-1 text-sm" key={`${entry.target}:${entry.id}`}>
        <entry.Icon aria-hidden className="size-3.5 shrink-0 text-task-text-muted" /><span className="truncate">{entry.name}</span>{entry.note ? <span className="shrink-0 text-xs text-task-text-muted">{entry.note}</span> : null}
        {editable && !(entry.target === "people" && entry.id === selfId) ? <button aria-label={`Remove ${entry.name} from ${title.toLowerCase()}`} className="rounded-full p-1 text-task-text-muted hover:bg-task-muted" disabled={saving} onClick={() => set(entry.target, entry.id, null)} type="button"><X className="size-3.5" /></button> : null}
      </li>)}</ul> : <p className="text-sm text-task-text-muted">Nobody.</p>}
      {adding === effect ? <AddPicker audience={audience} effect={effect} groups={groupsAllowed} onAdd={(target, id) => set(target, id, effect)} rules={rules} selfId={selfId} /> : null}
    </div>;
  };

  return <div className="flex flex-col gap-4">
    {onBack ? <button className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-gold-secondary" onClick={onBack} type="button"><ArrowLeft className="size-4" />Permissions</button> : null}
    <Panel title={definition.label} description={definition.description}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="green">{`${withAccess.length} of ${audience.people.length} have it`}</Chip>
        {personOnly ? <Chip>Given person by person</Chip> : null}
        {officeMissing.size ? <Chip tone="amber">{`${withAccess.filter((person) => officeMissing.has(person.id)).length} with it have no office phone to read`}</Chip> : null}
        {!editable ? <Chip icon={Lock}>{definition.kind === "protected" ? "Super Admin only" : "Follows dashboard authority"}</Chip> : null}
      </div>
      {audience.sectionEnabled === false ? <div className="mt-3"><Notice tone="danger">This section is switched off in Developer Mode: only Super Admins see it, whatever is set here.</Notice></div> : null}
    </Panel>

    {editable ? <Panel title="Who gets it">
      <div className="flex flex-col gap-4">
        {groupsAllowed ? <>
          <Segmented<"everyone" | "only" | "by_role"> label="Who gets it" onChange={(next) => { if (next !== "by_role") { setFeedback(null); setRules(withMode(permission, rules, next, crmDepartments)); } }}
            options={[{ id: "everyone", label: "Everyone, except…" }, { id: "only", label: "Only…" }, ...(mode === "by_role" ? [{ id: "by_role" as const, label: "By role" }] : [])]} value={mode} />
          <div>
            <p className="mb-2 text-xs font-medium text-task-text-muted">Roles that have it unless a rule below says otherwise</p>
            <div className="flex flex-wrap gap-2">{AUDIENCE_ROLES.map((role) => {
              const on = rules.roles[role] ?? (definition.defaultRoles.includes(role));
              return <button aria-pressed={on} className={`min-h-10 rounded-full px-3.5 text-sm font-semibold ring-1 ring-inset ${on ? "bg-tint-green text-tint-green-ink" : "bg-task-bg text-task-text-muted"} ring-task-border`} disabled={saving} key={role}
                onClick={() => { setFeedback(null); setRules(withRole(rules, permission, role, !on)); }} type="button">{roleTitle(role)}</button>;
            })}{(audience.customRoles ?? []).map((role) => {
              const on = customRoleAllows(permission, role, rules);
              return <button aria-pressed={on} className={`min-h-10 rounded-full px-3.5 text-sm font-semibold ring-1 ring-inset ${on ? "bg-tint-green text-tint-green-ink" : "bg-task-bg text-task-text-muted"} ring-task-border`} disabled={saving} key={role.id}
                onClick={() => { setFeedback(null); setRules(withCustomRole(rules, role.id, !on)); }} type="button">{role.name}</button>;
            })}<span className="inline-flex min-h-10 items-center rounded-full px-3.5 text-sm text-task-text-muted ring-1 ring-inset ring-task-border" title="CRM staff follow their CRM department, set below">CRM department: by department</span></div>
          </div>
        </> : null}
        <div className="grid gap-3 xl:grid-cols-2">
          {mode === "only" || personOnly ? [listOf("grant", "Allowed"), ...(personOnly ? [] : [listOf("deny", "Not allowed")])] : [listOf("deny", "Not allowed"), listOf("grant", "Allowed")]}
        </div>
        <p className="text-xs text-task-text-muted">A person's own setting comes first, then their designation, then their department, then their role.</p>
      </div>
    </Panel> : null}

    {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}

    <Panel title="People" description={`${withAccess.length} with access · ${audience.people.length - withAccess.length} without`}>
      <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center">
        <Pills<Filter> label="Show" onChange={setFilter} options={[
          { value: "with", label: "With access", count: withAccess.length },
          { value: "without", label: "Without access", count: audience.people.length - withAccess.length },
          ...(changeCount ? [{ value: "changing" as const, label: "Changing", count: changing.size }] : []),
        ]} value={filter === "changing" && !changeCount ? "with" : filter} />
        <label className="relative block md:ml-auto md:w-60"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-task-text-muted" />
          <input aria-label="Search people" className="task-field pl-9" onChange={(event) => setSearch(event.target.value)} placeholder="Name or code" value={search} /></label>
      </div>
      {!people.length ? <EmptyMessage>Nobody here.</EmptyMessage> : <ul className="-mx-4 -mb-3 divide-y divide-task-border">{people.map((person) => {
        const explanation = explained.get(person.id);
        const allowed = allowedNow(person);
        const place = [departmentNames.get(person.departmentId ?? ""), designationNames.get(person.designationId ?? "")].filter(Boolean).join(" · ");
        const own = rules.people[person.id] ?? null;
        const lockedRow = !editable || person.id === selfId || (explanation?.effectiveRole === "super_admin" && !personOnly);
        return <li className={`flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center ${changing.has(person.id) ? "bg-gold/10" : ""}`} key={person.id}>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{person.name}{person.code ? <span className="ml-1.5 text-xs text-task-text-muted">{person.code}</span> : null}</p>
            <p className="truncate text-xs text-task-text-muted">{place || roleTitle(person.authority ?? person.role)} · {why(explanation, person)}</p>
            {officeMissing.has(person.id) ? <p className="break-words text-xs font-medium text-task-overdue">{OFFICE_PHONE_NOTE[officeMissing.get(person.id) ?? "none"]}</p> : null}</div>
          <div className="flex shrink-0 items-center gap-2">
            {changing.has(person.id) ? <span className="text-xs font-semibold text-gold-secondary">{allowed ? "Gets access" : "Loses access"}</span> : null}
            <span className={allowed ? "text-xs font-semibold text-success" : "text-xs font-semibold text-task-overdue"}>{allowed ? "Allowed" : "Not allowed"}</span>
            {lockedRow ? <span className="w-28 text-right text-xs text-task-text-muted">{person.id === selfId ? "You" : ""}</span> : <select aria-label={`${definition.label} for ${person.name}`} className="task-field w-28 py-1 text-xs" disabled={saving}
              onChange={(event) => set("people", person.id, event.target.value === "grant" || event.target.value === "deny" ? event.target.value : null)} value={own ?? "rules"}>
              <option value="rules">By the rules</option>{personOnly ? null : <option value="deny">Not allowed</option>}<option value="grant">Allowed</option></select>}
          </div>
        </li>;
      })}</ul>}
    </Panel>

    {changeCount ? <div className="sticky bottom-0 z-40 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-task-border bg-task-bg px-4 py-3 shadow-lg sm:-mx-6 sm:px-6 sm:pr-24">
      <span className="text-sm font-medium tabular-nums">{`${difference.gain.length} get access · ${difference.lose.length} lose access`}</span>
      <div className="flex gap-2">
        <Button disabled={saving} onClick={() => { setRules(saved); setFeedback(null); }} type="button" variant="secondary">Discard</Button>
        <Button disabled={saving} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save"}</Button>
      </div>
    </div> : null}
  </div>;
}

/** Departments, designations or people to add to "Allowed" or "Not allowed". */
function AddPicker({ audience, rules, effect, groups, selfId, onAdd }: Readonly<{
  audience: PermissionAudience; rules: AudienceRules; effect: PermissionEffect; groups: boolean; selfId: string | undefined; onAdd: (target: AudienceTarget, id: string) => void;
}>) {
  const [target, setTarget] = useState<AudienceTarget>(groups ? "departments" : "people");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const options = (target === "departments" ? audience.departments.map((item) => ({ id: item.id, name: item.name, note: `${item.members} ${item.members === 1 ? "person" : "people"}${item.isCrm ? " · every CRM department together" : ""}` }))
    : target === "designations" ? audience.designations.map((item) => ({ id: item.id, name: item.name, note: `${item.members} ${item.members === 1 ? "person" : "people"}` }))
    : audience.people.filter((item) => item.id !== selfId).map((item) => ({ id: item.id, name: item.name, note: item.code ?? "" })))
    .filter((item) => rules[target][item.id] !== effect && (!needle || `${item.name} ${item.note}`.toLowerCase().includes(needle)));
  return <div className="mt-3 rounded-lg bg-task-muted/60 p-3">
    {groups ? <Pills<AudienceTarget> className="mb-2" label="Add from" onChange={setTarget} options={[{ value: "departments", label: "Departments" }, { value: "designations", label: "Designations" }, { value: "people", label: "People" }]} value={target} /> : null}
    <label className="relative mb-2 block"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-task-text-muted" />
      <input aria-label={`Find ${target}`} className="task-field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Search" value={query} /></label>
    {options.length ? <ul className="max-h-64 divide-y divide-task-border overflow-y-auto rounded-lg border border-task-border bg-task-bg">{options.slice(0, 80).map((item) => <li key={item.id}>
      <button className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-task-muted" onClick={() => onAdd(target, item.id)} type="button"><span className="truncate">{item.name}</span><span className="shrink-0 text-xs text-task-text-muted">{item.note}</span></button>
    </li>)}</ul> : <p className="text-sm text-task-text-muted">Nothing left to add.</p>}
  </div>;
}
