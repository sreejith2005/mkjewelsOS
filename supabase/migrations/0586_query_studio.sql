-- 0586: Query Studio (owner brief 2026-12-19): saved queries over the client database, run through the existing
-- customer table contract. docs/QUERY_STUDIO.md describes the feature.
--
-- Nothing here executes text as SQL. The browser parses plain language, the builder and the SQL subset into a typed
-- request for public.customer_table (0454/0480), the same contract the Client Database page uses. query_studio_run
-- checks query_studio.run and then calls customer_table as the signed-in person (security invoker), so every existing
-- rule still applies: CRM V1 (main book) only, the person's scope, phone masking (0557), access limits and security
-- events (0558), and the server-side check of every field and operator. Exports keep using the customer export path
-- and need customers.export. Saved queries store the definition only, never result rows.

-- 1. Permissions: Super Admin only at launch; delegated later in Permission Management. ------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('query_studio.run', 'action', null, '{super_admin}', 1600),
('query_studio.save', 'action', null, '{super_admin}', 1610);
-- permission-catalog:end

-- 2. Saved queries ------------------------------------------------------------------------------------------------------
create table public.query_studio_queries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  owner_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 500),
  prompt text check (prompt is null or length(prompt) <= 300),
  spec jsonb not null check (jsonb_typeof(spec) = 'object' and spec->>'dataset' = 'customers' and (spec->>'version')::int = 1 and pg_column_size(spec) <= 20000),
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_run_rows integer
);
create index query_studio_queries_owner on public.query_studio_queries (tenant_id, owner_profile_id, updated_at desc);
alter table public.query_studio_queries enable row level security;
revoke all on public.query_studio_queries from public, anon, authenticated;
grant select on public.query_studio_queries to authenticated;
-- Each person reads only their own saved queries, and only while they may save queries.
create policy query_studio_queries_own on public.query_studio_queries for select to authenticated
  using (tenant_id = (public.current_profile()).tenant_id and owner_profile_id = (public.current_profile()).id and public.has_permission('query_studio.save'));

-- 3. Run log: who ran what, how many rows, how long; the request's hash only (no values, no rows). ------------------------
create table public.query_studio_runs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_profile_id uuid references public.user_profiles(id) on delete set null,
  query_id uuid references public.query_studio_queries(id) on delete set null,
  request_hash text not null,
  rows_matched integer,
  duration_ms integer,
  outcome text not null check (outcome in ('ok', 'refused', 'error')),
  ran_at timestamptz not null default now()
);
create index query_studio_runs_tenant on public.query_studio_runs (tenant_id, ran_at desc);
create policy module_accessible on public.query_studio_queries as restrictive for select to authenticated using (public.module_accessible('reports'));

alter table public.query_studio_runs enable row level security;
revoke all on public.query_studio_runs from public, anon, authenticated;

create function public.query_studio_actor() returns public.user_profiles
language plpgsql stable security definer set search_path = public as $$
declare v_actor user_profiles;
begin
  v_actor := current_profile();
  if v_actor.id is null or v_actor.account_status <> 'active' then raise exception 'Sign in again' using errcode = '42501'; end if;
  return v_actor;
end $$;
revoke all on function public.query_studio_actor() from public, anon;

create function public.query_studio_log(p_query uuid, p_hash text, p_rows integer, p_ms integer, p_outcome text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_actor user_profiles := current_profile();
begin
  if v_actor.id is null then return; end if;
  insert into query_studio_runs (tenant_id, actor_profile_id, query_id, request_hash, rows_matched, duration_ms, outcome)
  values (v_actor.tenant_id, v_actor.id,
          (select q.id from query_studio_queries q where q.id = p_query and q.owner_profile_id = v_actor.id),
          left(coalesce(p_hash, ''), 64), p_rows, p_ms, p_outcome);
  if p_query is not null and p_outcome = 'ok' then
    update query_studio_queries set last_run_at = now(), last_run_rows = p_rows where id = p_query and owner_profile_id = v_actor.id;
  end if;
end $$;
revoke all on function public.query_studio_log(uuid, text, integer, integer, text) from public, anon, authenticated;

-- 4. Run: permission first, then the customer table as the person (it applies scope, masking, limits and field checks).
create function public.query_studio_run(p_request jsonb, p_query uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path = public as $$
declare v_started timestamptz := clock_timestamp(); v_result jsonb; v_hash text := md5(coalesce(p_request::text, ''));
begin
  perform query_studio_actor();
  if not has_permission('query_studio.run') then
    -- Answered as a refusal (0558 convention) so the logged attempt is kept; the app's fetch turns it back into the error.
    perform query_studio_log(p_query, v_hash, null, null, 'refused');
    return jsonb_build_object('jewelos_refused', true, 'code', '42501', 'message', 'Query Studio is not available to you', 'details', null, 'hint', null);
  end if;
  perform assert_module_enabled('reports');
  if p_request is null or jsonb_typeof(p_request) <> 'object' or pg_column_size(p_request) > 20000 then
    raise exception 'The query is not readable' using errcode = '22023';
  end if;
  if coalesce((p_request->>'limit')::int, 50) > 100 then
    raise exception 'At most 100 rows per page' using errcode = '22023';
  end if;
  v_result := customer_table(p_request);
  perform query_studio_log(p_query, v_hash, coalesce((v_result->>'total')::int, 0), (extract(epoch from clock_timestamp() - v_started) * 1000)::int, 'ok');
  return v_result;
end $$;
revoke all on function public.query_studio_run(jsonb, uuid) from public, anon;
grant execute on function public.query_studio_run(jsonb, uuid) to authenticated;
-- query_studio_log is called from query_studio_run as the person, so they need execute on it (it records only their own runs).
grant execute on function public.query_studio_log(uuid, text, integer, integer, text) to authenticated;
grant execute on function public.query_studio_actor() to authenticated;

-- 5. Save, list and delete saved queries (owner only, audited). ----------------------------------------------------------
create function public.query_studio_save_with_audit(p_id uuid, p_name text, p_description text, p_prompt text, p_spec jsonb, p_favorite boolean)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_actor user_profiles := query_studio_actor(); v_row query_studio_queries;
begin
  if not has_permission('query_studio.save') then raise exception 'You may not save queries' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then raise exception 'Give the query a name (up to 120 characters)' using errcode = '22023'; end if;
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' or p_spec->>'dataset' is distinct from 'customers' or p_spec->>'version' is distinct from '1' then
    raise exception 'This query cannot be saved' using errcode = '22023';
  end if;
  if (select count(*) from query_studio_queries where owner_profile_id = v_actor.id) >= 200 and p_id is null then
    raise exception 'You have 200 saved queries; delete some first' using errcode = '22023';
  end if;
  if p_id is null then
    insert into query_studio_queries (tenant_id, owner_profile_id, name, description, prompt, spec, favorite)
    values (v_actor.tenant_id, v_actor.id, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), nullif(btrim(coalesce(p_prompt, '')), ''), p_spec, coalesce(p_favorite, false))
    returning * into v_row;
  else
    update query_studio_queries set name = btrim(p_name), description = nullif(btrim(coalesce(p_description, '')), ''),
      prompt = nullif(btrim(coalesce(p_prompt, '')), ''), spec = p_spec, favorite = coalesce(p_favorite, false), updated_at = now()
    where id = p_id and owner_profile_id = v_actor.id and tenant_id = v_actor.tenant_id returning * into v_row;
    if v_row.id is null then raise exception 'That saved query is not yours or no longer exists' using errcode = 'P0002'; end if;
  end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_actor.tenant_id, v_actor.id, case when p_id is null then 'query_studio_saved' else 'query_studio_updated' end, 'reports', v_row.id,
          jsonb_build_object('name', v_row.name, 'dataset', v_row.spec->>'dataset', 'favorite', v_row.favorite));
  return to_jsonb(v_row);
end $$;
revoke all on function public.query_studio_save_with_audit(uuid, text, text, text, jsonb, boolean) from public, anon;
grant execute on function public.query_studio_save_with_audit(uuid, text, text, text, jsonb, boolean) to authenticated;

create function public.query_studio_delete_with_audit(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_actor user_profiles := query_studio_actor(); v_name text;
begin
  if not has_permission('query_studio.save') then raise exception 'You may not delete saved queries' using errcode = '42501'; end if;
  delete from query_studio_queries where id = p_id and owner_profile_id = v_actor.id and tenant_id = v_actor.tenant_id returning name into v_name;
  if v_name is null then raise exception 'That saved query is not yours or no longer exists' using errcode = 'P0002'; end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_actor.tenant_id, v_actor.id, 'query_studio_deleted', 'reports', p_id, jsonb_build_object('name', v_name));
end $$;
revoke all on function public.query_studio_delete_with_audit(uuid) from public, anon;
grant execute on function public.query_studio_delete_with_audit(uuid) to authenticated;
