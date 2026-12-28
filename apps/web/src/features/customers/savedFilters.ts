import { useCallback, useEffect, useRef, useState } from "react";
import { customerListFilterPayload, type CustomerListFilters } from "@jewelos/core";
import { customerListFiltersFromRequest } from "@jewelos/core/customerRequest";
import type { CustomerKeptOutMatch, CustomerSavedFilter, CustomerSavedFilters } from "@jewelos/core/customerSavedFilters";
import { loadCustomerKeptOutMatches, loadCustomerSavedFilters } from "./api";

/** The saved filters a person may use, read once the list is there. Absent (null) on a database without them. */
export function useSavedFilters(enabled: boolean): { saved: CustomerSavedFilters | null; reload: () => Promise<void> } {
  const [saved, setSaved] = useState<CustomerSavedFilters | null>(null);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++request.current;
    try { const value = await loadCustomerSavedFilters(); if (mine === request.current) setSaved(value); } catch { /* the list works without them; the panel says so when it is opened */ }
  }, []);
  useEffect(() => { if (enabled) void reload(); }, [enabled, reload]);
  // While one is counted the list is asked again, so the change is seen when it is done.
  const counting = saved?.filters.some((filter) => filter.counting) ?? false;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => void reload(), 20_000);
    return () => window.clearInterval(timer);
  }, [counting, reload]);
  return { saved, reload };
}

/** The one saved filter in use, when it is one. */
export function savedInUse(filters: CustomerListFilters, saved: CustomerSavedFilters | null): CustomerSavedFilter | null {
  return filters.saved?.length === 1 ? saved?.filters.find((filter) => filter.id === filters.saved![0]) ?? null : null;
}
/** The search a saved filter was made of, so the list can show where each client was found. */
export function savedTerms(filter: CustomerSavedFilter | null) {
  return filter?.rule ? customerListFiltersFromRequest(filter.rule).dataTerms ?? [] : [];
}

/** Matches of this search among the clients All clients leaves out. A failed read says nothing: the line above still tells that some are left out. */
export function useKeptOutMatches(filters: CustomerListFilters, enabled: boolean): readonly CustomerKeptOutMatch[] {
  const { sort: _sort, ...question } = customerListFilterPayload(filters);
  const key = JSON.stringify(question);
  const [found, setFound] = useState<{ key: string; matches: readonly CustomerKeptOutMatch[] }>({ key: "", matches: [] });
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    Promise.resolve().then(() => loadCustomerKeptOutMatches(filters)).then((matches) => { if (current) setFound({ key, matches }); }).catch(() => undefined);
    return () => { current = false; };
    // The filters' content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return enabled && found.key === key ? found.matches : [];
}
