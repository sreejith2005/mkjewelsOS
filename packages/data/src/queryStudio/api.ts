import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import { customerTableRequest, querySpecTableState, type QuerySpec } from "@jewelos/core";

/** One page of a Query Studio result: the customer table's own shape (migration 0454). */
export type QueryStudioPage = Readonly<{
  total: number; offset: number; limit: number;
  rows: readonly Readonly<{ client_code: string; values: Readonly<Record<string, unknown>> }>[];
}>;

export type SavedQuery = Readonly<{
  id: string; name: string; description: string | null; prompt: string | null; spec: QuerySpec; favorite: boolean;
  created_at: string; updated_at: string; last_run_at: string | null; last_run_rows: number | null;
}>;

export const QUERY_STUDIO_PAGE_SIZE = 50;

/**
 * Runs a query through public.query_studio_run (migration 0586): the server checks query_studio.run, then reads
 * the customer table as the signed-in person, with their scope, masking and limits. A spec LIMIT caps the pages.
 */
export async function runQueryStudio(spec: QuerySpec, page: number, queryId: string | null = null): Promise<QueryStudioPage> {
  const offset = page * QUERY_STUDIO_PAGE_SIZE;
  const pageSize = spec.limit === null ? QUERY_STUDIO_PAGE_SIZE : Math.max(0, Math.min(QUERY_STUDIO_PAGE_SIZE, spec.limit - offset));
  if (pageSize === 0) return { total: spec.limit ?? 0, offset, limit: 0, rows: [] };
  const request = { ...customerTableRequest(querySpecTableState(spec), 0, pageSize), offset };
  const { data, error } = await db().rpc("query_studio_run", queryId ? { p_request: request as unknown as Json, p_query: queryId } : { p_request: request as unknown as Json });
  if (error) throw error;
  // Shape fixed by migration 0454 (customer_table), returned unchanged by query_studio_run.
  const result = data as unknown as QueryStudioPage;
  return spec.limit === null ? result : { ...result, total: Math.min(result.total, spec.limit) };
}

export async function listSavedQueries(): Promise<SavedQuery[]> {
  const { data, error } = await db().from("query_studio_queries").select("id,name,description,prompt,spec,favorite,created_at,updated_at,last_run_at,last_run_rows").order("favorite", { ascending: false }).order("updated_at", { ascending: false }).limit(200);
  if (error) throw error;
  // Rows checked by the table's constraints (migration 0586); the spec is validated again before each use.
  return (data ?? []) as unknown as SavedQuery[];
}

export async function saveQuery(input: Readonly<{ id: string | null; name: string; description: string; prompt: string; spec: QuerySpec; favorite: boolean }>): Promise<SavedQuery> {
  const { data, error } = await db().rpc("query_studio_save_with_audit", {
    p_id: input.id, p_name: input.name, p_description: input.description, p_prompt: input.prompt, p_spec: input.spec as unknown as Json, p_favorite: input.favorite,
  });
  if (error) throw error;
  return data as unknown as SavedQuery;
}

export async function deleteSavedQuery(id: string): Promise<void> {
  const { error } = await db().rpc("query_studio_delete_with_audit", { p_id: id });
  if (error) throw error;
}
