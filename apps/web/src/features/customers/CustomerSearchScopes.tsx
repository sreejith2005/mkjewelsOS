import { useEffect, useRef, useState } from "react";
import {
  CUSTOMER_SEARCH_SCOPES, CUSTOMER_SEARCH_SCOPE_LABELS, customerSearchDomainLabel, customerSearchIndexBuilding, customerSearchLine, isCustomerLookup,
  type CustomerSearchScope, type CustomerSearchSuggest, type CustomerSearchWhy,
} from "@jewelos/core";
import { cn } from "@/lib/utils";
import { loadCustomerSearchSuggest, loadCustomerSearchWhy } from "./api";

const n = (value: number | undefined) => (value ?? 0).toLocaleString("en-IN");

/**
 * Under the search box, for typed words (not codes or numbers): where the words were found,
 * with exact customer counts, and whether close spellings should count (migration 0541).
 */
export function CustomerSearchScopes({ query, franchise, scope, possible, onChange }: {
  query: string; franchise: string; scope: CustomerSearchScope | ""; possible: boolean;
  onChange: (patch: { searchScope?: CustomerSearchScope | ""; searchPossible?: boolean }) => void;
}) {
  const [suggest, setSuggest] = useState<CustomerSearchSuggest | null>(null);
  const request = useRef(0);
  const text = query.trim();
  const words = text !== "" && !isCustomerLookup(text);

  useEffect(() => {
    if (!words) { setSuggest(null); return; }
    const mine = ++request.current;
    // Optional detail: the list already shows the results; a failure here only hides the counts.
    loadCustomerSearchSuggest(text, franchise).then((value) => { if (mine === request.current) setSuggest(value); }).catch(() => { if (mine === request.current) setSuggest(null); });
  }, [text, franchise, words]);

  if (!words) return null;
  const counts = suggest?.by_scope;
  const options: { value: CustomerSearchScope | ""; label: string; count: number | undefined }[] = [
    { value: "", label: "Everywhere", count: suggest?.total },
    ...CUSTOMER_SEARCH_SCOPES.map((key) => ({ value: key, label: CUSTOMER_SEARCH_SCOPE_LABELS[key], count: counts?.[key] })),
  ];
  const values = suggest?.values ?? [];
  return (
    <div className="mb-2 rounded-lg border border-task-border bg-task-muted/40 p-2" data-testid="search-scopes">
      <div aria-label="Where the words were found" className="flex flex-wrap items-center gap-1.5" role="group">
        <span className="mr-1 text-xs font-semibold text-task-text-muted">Found in</span>
        {options.map((option) => {
          const active = scope === option.value;
          const empty = option.value !== "" && counts !== undefined && !option.count;
          return (
            <button aria-pressed={active} className={cn("inline-flex min-h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium",
              active ? "border-gold bg-gold/15 text-task-text" : "border-task-border bg-task-bg text-task-text hover:border-gold/60", empty && !active && "opacity-50")}
              disabled={empty && !active} key={option.value || "any"} onClick={() => onChange({ searchScope: option.value })} type="button">
              {option.label}{option.count !== undefined ? <span className="tabular-nums text-task-text-muted">{n(option.count)}</span> : null}
            </button>
          );
        })}
        {suggest?.possible ? (
          <label className="ml-1 inline-flex min-h-8 items-center gap-1.5 text-xs text-task-text">
            <input checked={possible} className="h-4 w-4" onChange={(event) => onChange({ searchPossible: event.target.checked })} type="checkbox" />
            Include close spellings (+{n(suggest.possible)})
          </label>
        ) : null}
      </div>
      {values.length ? (
        <p className="mt-1 text-xs text-task-text-muted">
          Also matches the cleaned {values.length === 1 ? "value" : "values"} {values.slice(0, 4).map((value) => `${value.label} (${customerSearchDomainLabel(value.domain)})`).join(", ")},
          {" "}with every spelling and the places under it.
        </p>
      ) : null}
      {customerSearchIndexBuilding(suggest?.index) ? (
        <p className="mt-1 text-xs text-task-text-muted">
          The search index is still being built ({n((suggest?.index?.total ?? 0) - (suggest?.index?.left ?? 0))} of {n(suggest?.index?.total ?? 0)} customers): results can be incomplete until it finishes.
        </p>
      ) : null}
    </div>
  );
}

/** Why each customer on the page matched the typed words (read for the shown rows only). */
export function useCustomerSearchWhy(query: string, codes: readonly string[], scope: CustomerSearchScope | "", possible: boolean): CustomerSearchWhy {
  const [why, setWhy] = useState<CustomerSearchWhy>({});
  const request = useRef(0);
  const text = query.trim();
  const key = codes.join(",");
  useEffect(() => {
    const mine = ++request.current;
    if (!text || isCustomerLookup(text) || !key) { setWhy({}); return; }
    loadCustomerSearchWhy(text, key.split(","), scope, possible)
      .then((value) => { if (mine === request.current) setWhy(value); })
      .catch(() => { if (mine === request.current) setWhy({}); });
  }, [text, key, scope, possible]);
  return why;
}

/** One short line under a customer: the first reason, with "+N more" in its title. */
export function CustomerSearchWhyLine({ why }: { why: CustomerSearchWhy[string] | undefined }) {
  if (!why?.lines.length) return null;
  const [first, ...rest] = why.lines;
  if (!first) return null;
  const all = why.lines.map(customerSearchLine).join("\n");
  return (
    <span className="block truncate text-xs text-task-text-muted" title={all}>
      {why.level === "possible" ? <span className="mr-1 rounded bg-task-muted px-1 font-semibold">Possible</span> : why.level === "related" ? <span className="mr-1 rounded bg-task-muted px-1 font-semibold">Related</span> : null}
      Matched: {customerSearchLine(first)}{rest.length ? ` · +${rest.length} more` : ""}
    </span>
  );
}
