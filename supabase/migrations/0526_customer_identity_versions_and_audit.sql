-- 0526: Customer Master Database V2, phase 1 and 2 (owner brief 2026-12-10,
-- "Intelligent duplicate resolution, data verification, version control and
-- marketing data quality"): protect what exists, and learn the real data,
-- before any identity rule changes a customer.
--
-- Nothing here merges, separates or edits a customer.
--
-- A. Every identity change is recorded row by row and can be reversed.
--    customer.identity_changes holds one change (a merge, a separation, a name
--    split, a batch); customer.identity_change_rows holds the exact before and
--    after of every row it touched, in every customer table, caught by
--    triggers that only write while a change is open. A change, a batch or a
--    whole version can be reversed exactly (customer.reverse_identity_change),
--    leaving later business activity in place and reporting any row that
--    changed since. Until now a separation moved back only what came from the
--    removed record's sheet rows; answers and interactions made in the app
--    stayed with the kept customer.
-- B. Versions: customer.data_versions records a named point (Version 1 =
--    today's database) with its counts, the file of the full copy taken off
--    the server, and when that copy was proved by restoring it elsewhere.
--    Changes after a version are listed against it.
-- C. No automatic joins: two records with the same main name whose numbers
--    were together on two or more sheet rows were joined without approval
--    (0436/0437). They now become "Possibly same person" items with that
--    evidence; a person decides. Earlier joins stay as they are.
-- D. Read-only audit (customer.identity_audit()): counts and masked name
--    patterns of the duplicate backlog, the sources behind it, and which
--    identity evidence the same-name pairs actually hold. It returns no names,
--    numbers or customer codes.

-- ---------------------------------------------------------------------------
-- A. The identity change journal
-- ---------------------------------------------------------------------------
create table customer.identity_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete cascade,
  kind text not null,            -- merge, separate, split_name, reversal, batch ...
  rule text,                     -- the rule or decision that asked for it
  note text,
  version_id uuid,               -- the version this change belongs to, when one is open
  reverses uuid references customer.identity_changes(id),
  actor_user_id uuid,
  started_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversed_by_change uuid references customer.identity_changes(id)
);
comment on table customer.identity_changes is
  'Migration 0526: one identity change (merge, separation, name split, reversal, batch). Its rows are in identity_change_rows and it can be reversed exactly.';
create table customer.identity_change_rows (
  seq bigint generated always as identity primary key,
  change_id uuid not null references customer.identity_changes(id) on delete cascade,
  table_name text not null,
  op text not null check (op in ('INSERT', 'UPDATE', 'DELETE')),
  row_id uuid not null,
  old_row jsonb,
  new_row jsonb
);
create index identity_change_rows_change_idx on customer.identity_change_rows (change_id, seq);
comment on table customer.identity_change_rows is 'Migration 0526: the exact before (old_row) and after (new_row) of every customer row an identity change touched.';
alter table customer.identity_changes enable row level security;
alter table customer.identity_change_rows enable row level security;
revoke all on customer.identity_changes, customer.identity_change_rows from public, anon, authenticated;
grant all on customer.identity_changes, customer.identity_change_rows to service_role;

-- The open change of this transaction, or a new one.
create function customer.identity_change_begin(p_kind text, p_rule text default null, p_actor uuid default null, p_note text default null, p_tenant uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := nullif(current_setting('customer.identity_change', true), '')::uuid;
begin
  if v is not null then return v; end if;
  insert into customer.identity_changes (tenant_id, kind, rule, note, actor_user_id, version_id)
  values (p_tenant, p_kind, p_rule, p_note, p_actor,
          (select x.id from customer.data_versions x where x.kind = 'version' and x.closed_at is null order by x.created_at desc limit 1))
  returning id into v;
  perform set_config('customer.identity_change', v::text, true);
  return v;
end $$;

create function customer.identity_change_end() returns void language sql security definer set search_path = '' as $$
  select set_config('customer.identity_change', '', true);
$$;

create function customer.journal_identity_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into customer.identity_change_rows (change_id, table_name, op, row_id, old_row, new_row)
  values (current_setting('customer.identity_change', true)::uuid, tg_table_name, tg_op,
          case when tg_op = 'DELETE' then old.id else new.id end,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

-- B (needed by A). Versions.
create table customer.data_versions (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  kind text not null default 'version' check (kind in ('version')),
  note text,
  counts jsonb not null default '{}',
  backup_file text,              -- the full copy taken off the server (file name and where it is kept)
  backup_taken_at timestamptz,
  restore_verified_at timestamptz,
  restore_verified_note text,
  created_by text,
  created_at timestamptz not null default now(),
  closed_at timestamptz          -- when the next version started
);
comment on table customer.data_versions is
  'Migration 0526: named points of the Customer Master Database (Version 1 = before the V2 improvements). Identity changes made while a version is open belong to it and can be reversed together.';
alter table customer.data_versions enable row level security;
revoke all on customer.data_versions from public, anon, authenticated;
grant all on customer.data_versions to service_role;
alter table customer.identity_changes add constraint identity_changes_version_fk foreign key (version_id) references customer.data_versions(id);

do $$
declare t text;
begin
  foreach t in array array['clients', 'client_phones', 'client_names', 'client_identifiers', 'client_field_values', 'ingest_rows',
                           'interactions', 'interaction_products', 'follow_ups', 'appointments', 'enquiries', 'households',
                           'phone_name_routes', 'merge_records', 'identity_review'] loop
    -- The trigger only fires while an identity change is open; at any other time it costs nothing.
    execute format('create trigger journal_identity after insert or update or delete on customer.%I for each row'
                   || ' when (coalesce(current_setting(''customer.identity_change'', true), '''') <> '''')'
                   || ' execute function customer.journal_identity_row()', t);
  end loop;
end $$;

-- Every merge, separation and name split runs inside a recorded change.
do $$
declare f text; body text; v_kind text;
  v_marker text;
begin
  foreach f in array array['customer.merge_clients(uuid,uuid,text,uuid)', 'customer.separate_merge(uuid,uuid)', 'customer.split_shared_phone_name(uuid,text,uuid)'] loop
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    v_kind := case when f like '%merge_clients%' then 'merge' when f like '%separate_merge%' then 'separate' else 'split_name' end;
    v_marker := E'\nbegin\n';
    if position(v_marker in body) = 0 then raise exception '0526: % has changed', f; end if;
    body := overlay(body placing E'\nbegin\n  perform customer.identity_change_begin(' || quote_literal(v_kind) || ', '
      || case v_kind when 'merge' then 'p_reason, p_actor_user_id' when 'separate' then '''separate'', p_actor' else '''split_name'', p_actor' end
      || E');\n' from position(v_marker in body) for length(v_marker));
    execute body;
  end loop;
end $$;

-- Reverses one change exactly: newest row first; a row changed since is reported and left as it is.
create function customer.reverse_identity_change(p_change uuid, p_actor uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c customer.identity_changes; r customer.identity_change_rows; v_rev uuid; v_cur jsonb; v_cols text[]; v_done integer := 0;
  v_conflicts jsonb := '[]'; v_clients uuid[] := '{}'; v_client uuid; v_key text;
begin
  select * into c from customer.identity_changes where id = p_change for update;
  if c.id is null then raise exception 'Change not found' using errcode = 'P0002'; end if;
  if c.reversed_at is not null then return jsonb_build_object('reversed', false, 'reason', 'already_reversed'); end if;
  perform customer.identity_change_end();
  v_rev := customer.identity_change_begin('reversal', 'reverse ' || c.kind, p_actor, 'reverses ' || c.id::text, c.tenant_id);
  update customer.identity_changes set reverses = c.id where id = v_rev;

  for r in select * from customer.identity_change_rows where change_id = c.id order by seq desc loop
    execute format('select to_jsonb(t) from customer.%I t where t.id = $1', r.table_name) into v_cur using r.row_id;
    if r.op = 'INSERT' then
      if v_cur is null then continue; end if;
      if v_cur - 'updated_at' <> r.new_row - 'updated_at' then
        v_conflicts := v_conflicts || jsonb_build_object('table', r.table_name, 'row', r.row_id, 'op', 'kept_row_changed_since'); continue;
      end if;
      execute format('delete from customer.%I where id = $1', r.table_name) using r.row_id;
    elsif r.op = 'DELETE' then
      if v_cur is not null then continue; end if;
      execute format('insert into customer.%I select * from jsonb_populate_record(null::customer.%I, $1) on conflict do nothing', r.table_name, r.table_name)
        using r.old_row;
    else
      if v_cur is null then
        v_conflicts := v_conflicts || jsonb_build_object('table', r.table_name, 'row', r.row_id, 'op', 'row_deleted_since'); continue;
      end if;
      -- Only the columns this change set; each must still hold what the change wrote.
      select coalesce(array_agg(k), '{}') into v_cols from jsonb_object_keys(r.new_row) k
       where k <> 'updated_at' and (r.old_row -> k) is distinct from (r.new_row -> k);
      if cardinality(v_cols) = 0 then continue; end if;
      if exists (select 1 from unnest(v_cols) k where (v_cur -> k) is distinct from (r.new_row -> k)) then
        v_conflicts := v_conflicts || jsonb_build_object('table', r.table_name, 'row', r.row_id, 'op', 'changed_since', 'columns', to_jsonb(v_cols)); continue;
      end if;
      execute format('update customer.%I t set (%s) = (select %s from jsonb_populate_record(null::customer.%I, $1) x) where t.id = $2',
                     r.table_name, array_to_string(array(select quote_ident(k) from unnest(v_cols) k), ', '),
                     array_to_string(array(select 'x.' || quote_ident(k) from unnest(v_cols) k), ', '), r.table_name)
        using r.old_row, r.row_id;
    end if;
    v_done := v_done + 1;
    v_client := case when r.table_name = 'clients' then r.row_id
                     else coalesce((r.old_row ->> 'client_id')::uuid, (r.new_row ->> 'client_id')::uuid) end;
    if v_client is not null and not v_client = any (v_clients) then v_clients := v_clients || v_client; end if;
    if r.table_name <> 'clients' and (r.new_row ->> 'client_id') is not null and not ((r.new_row ->> 'client_id')::uuid = any (v_clients)) then
      v_clients := v_clients || (r.new_row ->> 'client_id')::uuid;
    end if;
  end loop;

  -- Each customer's profile is worked out again from what it now holds.
  foreach v_client in array v_clients loop
    continue when not exists (select 1 from customer.clients where id = v_client);
    for v_key in select field_key from customer.profile_fields loop
      if exists (select 1 from customer.client_field_values where client_id = v_client and field_key = v_key) then
        perform customer.recompute_profile_field(v_client, v_key);
      end if;
    end loop;
    perform customer.refresh_primary_name(v_client);
    perform customer.refresh_client_stats(v_client);
  end loop;

  update customer.identity_changes set reversed_at = now(), reversed_by_change = v_rev where id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (c.tenant_id, p_actor, 'customer_identity_change_reversed', 'customer', c.id,
          jsonb_build_object('kind', c.kind, 'rows', v_done, 'conflicts', jsonb_array_length(v_conflicts), 'reversal', v_rev));
  perform customer.identity_change_end();
  return jsonb_build_object('reversed', true, 'rows', v_done, 'customers', cardinality(v_clients), 'conflicts', v_conflicts, 'reversal', v_rev);
end $$;
revoke all on function customer.identity_change_begin(text, text, uuid, text, uuid), customer.identity_change_end(),
  customer.journal_identity_row(), customer.reverse_identity_change(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- B. Versions: record a point, list what changed after it
-- ---------------------------------------------------------------------------
-- The counts that describe the Customer Master Database (stored with a version; run again on a restored copy to compare).
create function customer.data_version_counts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'customers', (select count(*) from customer.clients where merged_into_client_id is null and archived_at is null),
    'customers_all_records', (select count(*) from customer.clients),
    'merged_records', (select count(*) from customer.clients where merged_into_client_id is not null),
    'phones', (select count(*) from customer.client_phones),
    'distinct_phones', (select count(distinct phone) from customer.client_phones),
    'names', (select count(*) from customer.client_names),
    'households', (select count(*) from customer.households),
    'answers', (select count(*) from customer.client_field_values),
    'interactions', (select count(*) from customer.interactions),
    'purchase_items', (select count(*) from customer.interaction_products),
    'sheet_rows', (select count(*) from customer.ingest_rows),
    'merge_records', (select count(*) from customer.merge_records),
    'open_review_items', (select count(*) from customer.identity_review where status = 'open'),
    'decided_review_items', (select count(*) from customer.identity_review where status <> 'open'),
    'cleanup_rules', (select count(*) from customer.std_rules where status = 'approved'),
    'phone_name_routes', (select count(*) from customer.phone_name_routes));
$$;

-- Records a version with its counts and closes the previous one. Run by the owner (SQL Editor).
create function customer.record_data_version(p_label text, p_note text default null, p_created_by text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; v_counts jsonb := customer.data_version_counts();
begin
  update customer.data_versions set closed_at = now() where closed_at is null;
  insert into customer.data_versions (label, note, counts, created_by) values (p_label, p_note, v_counts, p_created_by) returning id into v;
  return jsonb_build_object('version', v, 'counts', v_counts);
end $$;

-- Records where the full copy is kept, and later that it was restored and checked elsewhere.
create function customer.record_version_backup(p_version uuid, p_file text, p_taken_at timestamptz default now())
returns void language sql security definer set search_path = '' as $$
  update customer.data_versions set backup_file = p_file, backup_taken_at = p_taken_at where id = p_version;
$$;
create function customer.record_version_restore_check(p_version uuid, p_note text)
returns void language sql security definer set search_path = '' as $$
  update customer.data_versions set restore_verified_at = now(), restore_verified_note = p_note where id = p_version;
$$;
revoke all on function customer.data_version_counts(), customer.record_data_version(text, text, text), customer.record_version_backup(uuid, text, timestamptz),
  customer.record_version_restore_check(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- C. No automatic joins: the same main name on two or more rows becomes a proposal
-- ---------------------------------------------------------------------------
do $$
declare body text; v_start integer; v_end integer;
  v_from text := $o$  if v_same and cardinality(v_ev) >= 2$o$;
  v_to text := $o$    return 'joined';
  end if;
$o$;
begin
  body := replace(pg_get_functiondef('customer.reconcile_pair(uuid)'::regprocedure), E'\r', '');
  v_start := position(v_from in body);
  v_end := position(v_to in body);
  if v_start = 0 or v_end = 0 or v_end < v_start then raise exception '0526: reconcile_pair has changed'; end if;
  body := substr(body, 1, v_start - 1)
       || E'  -- 0526: never joined automatically; the same main name with its rows becomes a Possibly same person item below.\n'
       || substr(body, v_end + length(v_to));
  execute body;
end $$;

-- ---------------------------------------------------------------------------
-- D. The read-only audit
-- ---------------------------------------------------------------------------
-- The words of a name after the name clean-up (0484), lower case, letters and digits only.
create function customer.name_words(p_name text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_remove(string_to_array(regexp_replace(lower(coalesce(customer.name_tidy(p_name) ->> 'name', '')), '[^a-z0-9 ]', ' ', 'g'), ' '), ''), '{}');
$$;

-- Two words are the same word: equal, or one letter off (two for long words), never for short words.
create function customer.name_word_close(a text, b text) returns boolean
language sql immutable set search_path = '' as $$
  select a = b or (length(a) >= 4 and length(b) >= 4 and left(a, 1) = left(b, 1)
                   and extensions.levenshtein(a, b) <= case when least(length(a), length(b)) >= 8 then 2 else 1 end);
$$;

-- Is every word of the shorter name in the longer one, in the same order (words close, or an initial)?
create function customer.name_words_inside(p_short text[], p_long text[]) returns boolean
language plpgsql immutable set search_path = '' as $$
declare i integer := 1; j integer := 1;
begin
  if cardinality(p_short) = 0 then return false; end if;
  while i <= cardinality(p_short) and j <= cardinality(p_long) loop
    if customer.name_word_close(p_short[i], p_long[j]) or (length(p_short[i]) = 1 and left(p_long[j], 1) = p_short[i]) then i := i + 1; end if;
    j := j + 1;
  end loop;
  return i > cardinality(p_short);
end $$;

-- How two written names of one number relate (main name a, other name b). Deterministic; used by the audit, later by the rules.
create function customer.name_relation(p_a text, p_b text) returns text
language plpgsql immutable set search_path = '' as $$
declare a text[] := customer.name_words(p_a); b text[] := customer.name_words(p_b); v_review text := customer.name_tidy(p_b) ->> 'review';
  s text[]; l text[]; k integer; v_all boolean;
begin
  if cardinality(b) = 0 or array_to_string(b, '') !~ '[a-z]' then return 'other_not_a_name'; end if;
  if v_review = 'address_or_shop' then return 'other_address_or_shop'; end if;
  if v_review = 'two_people' then return 'other_two_people'; end if;
  if cardinality(a) = 0 then return 'main_not_a_name'; end if;
  if a = b then return 'same_after_cleanup'; end if;
  if array_to_string(a, '') = array_to_string(b, '') then return 'spacing'; end if;
  if (select array_agg(x order by x) from unnest(a) x) = (select array_agg(x order by x) from unnest(b) x) then return 'word_order'; end if;
  if cardinality(a) = cardinality(b) then
    v_all := true;
    for k in 1 .. cardinality(a) loop
      if not (customer.name_word_close(a[k], b[k]) or (least(length(a[k]), length(b[k])) = 1 and left(a[k], 1) = left(b[k], 1))) then v_all := false; end if;
    end loop;
    if v_all then
      return case when exists (select 1 from generate_subscripts(a, 1) g(i) where least(length(a[g.i]), length(b[g.i])) = 1 and a[g.i] <> b[g.i]) then 'initials' else 'spelling' end;
    end if;
    -- First word a short form ("Ash" / "Asha"), the rest the same.
    if a[2:] = b[2:] and least(length(a[1]), length(b[1])) >= 3 and (a[1] like b[1] || '%' or b[1] like a[1] || '%') then return 'short_form'; end if;
  end if;
  if cardinality(a) <> cardinality(b) then
    if cardinality(a) < cardinality(b) then s := a; l := b; else s := b; l := a; end if;
    if customer.name_words_inside(s, l) then
      if cardinality(s) = 1 then
        return case when customer.name_word_close(s[1], l[1]) then 'first_name_only'
                    when customer.name_word_close(s[1], l[cardinality(l)]) then 'surname_only' else 'one_word_inside' end;
      end if;
      return case when customer.name_word_close(s[1], l[1]) and customer.name_word_close(s[cardinality(s)], l[cardinality(l)]) then 'middle_name_added_or_dropped'
                  else 'words_added_or_dropped' end;
    end if;
  end if;
  if cardinality(a) >= 2 and cardinality(b) >= 2 and customer.name_word_close(a[cardinality(a)], b[cardinality(b)]) and not customer.name_word_close(a[1], b[1]) then
    return 'same_surname_other_first_name';
  end if;
  if customer.name_word_close(a[1], b[1]) then return 'same_first_name_other_surname'; end if;
  if cardinality(a) = 1 or cardinality(b) = 1 then return 'one_word_different'; end if;
  return 'different';
end $$;

-- A masked shape of two names: each word becomes a letter (the same or a close word keeps its letter), e.g. "A B C | A D B C".
create function customer.name_shape(p_a text, p_b text) returns text
language plpgsql immutable set search_path = '' as $$
declare a text[] := customer.name_words(p_a); b text[] := customer.name_words(p_b); seen text[] := '{}'; v_out text[] := '{}'; w text; k integer;
  v_letters constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
begin
  for k in 1 .. cardinality(a) + cardinality(b) loop
    w := case when k <= cardinality(a) then a[k] else b[k - cardinality(a)] end;
    if not exists (select 1 from unnest(seen) x where customer.name_word_close(x, w)) then seen := seen || w; end if;
    v_out := v_out || (substr(v_letters, (select min(i) from generate_subscripts(seen, 1) i where customer.name_word_close(seen[i], w)), 1)
                       || case when length(w) = 1 then '.' else '' end);
  end loop;
  return array_to_string(v_out[1:cardinality(a)], ' ') || ' | ' || array_to_string(v_out[cardinality(a) + 1:], ' ');
end $$;

-- The audit: counts and masked shapes only. Run in the SQL Editor (it reads the whole customer database; at night is best).
create function customer.identity_audit() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'; v_part jsonb;
begin
  -- 1. The backlog as it really is.
  select jsonb_build_object(
    'open_items_by_list', (select jsonb_object_agg(reason, n) from (select reason, count(*) n from customer.identity_review where status = 'open' group by 1) x),
    'decided_items_by_list_and_decision', (select jsonb_object_agg(reason || ' / ' || coalesce(decision, status), n)
                                             from (select reason, decision, status, count(*) n from customer.identity_review where status <> 'open' group by 1, 2, 3) x),
    'one_number_items_customers', (select count(distinct client_a) from customer.identity_review where status = 'open' and reason = 'shared_phone_check'),
    'one_number_items_phones', (select count(distinct p.phone) from customer.identity_review r join customer.client_phones p on p.client_id = r.client_a and p.kind = 'primary'
                                 where r.status = 'open' and r.reason = 'shared_phone_check'),
    'one_number_items_customer_gone', (select count(*) from customer.identity_review r join customer.clients c on c.id = r.client_a
                                        where r.status = 'open' and r.reason = 'shared_phone_check' and (c.merged_into_client_id is not null or c.archived_at is not null)),
    'one_number_items_name_no_longer_there', (select count(*) from customer.identity_review r
                                               where r.status = 'open' and r.reason = 'shared_phone_check'
                                                 and not exists (select 1 from customer.client_names n where n.client_id = customer.current_client(r.client_a)
                                                                    and n.name_key = customer.name_key(r.other_name))),
    'same_name_items_customers', (select count(distinct x) from customer.identity_review r, unnest(array[r.client_a, r.client_b]) x
                                   where r.status = 'open' and r.reason = 'same_name_check'),
    'same_name_items_already_one_customer', (select count(*) from customer.identity_review r where r.status = 'open' and r.reason = 'same_name_check'
                                              and customer.current_client(r.client_a) = customer.current_client(r.client_b)),
    'names_per_customer', (select jsonb_object_agg(k, n) from (select least(c, 6)::text || case when c >= 6 then '+' else '' end as k, count(*) n
                              from (select client_id, count(*) c from customer.client_names group by 1) t group by 1) x)
  ) into v_part;
  v := v || jsonb_build_object('backlog', v_part);

  -- 2. One number, different names: how the two names relate, where the other name came from, and masked examples.
  drop table if exists pg_temp.audit_shared;
  create temp table audit_shared on commit drop as
    select r.id, c.id as client_id, c.segment, c.franchise_group_id, c.primary_name, r.other_name,
           customer.name_relation(c.primary_name, r.other_name) as relation,
           customer.name_shape(c.primary_name, r.other_name) as shape,
           (select n.source from customer.client_names n where n.client_id = c.id and n.name_key = customer.name_key(r.other_name) limit 1) as other_source,
           (select count(*) from customer.client_names n where n.client_id = c.id) as names_on_customer
      from customer.identity_review r join customer.clients c on c.id = customer.current_client(r.client_a)
     where r.status = 'open' and r.reason = 'shared_phone_check';
  select jsonb_build_object(
    'by_relation', (select jsonb_object_agg(relation, n) from (select relation, count(*) n from audit_shared group by 1 order by 2 desc) x),
    'by_relation_buyers', (select jsonb_object_agg(relation, n) from (select relation, count(*) n from audit_shared where segment = 'buyer' group by 1) x),
    'by_other_name_source', (select jsonb_object_agg(coalesce(other_source, '(unknown)'), n) from (select other_source, count(*) n from audit_shared group by 1 order by 2 desc limit 25) x),
    'relation_by_source', (select jsonb_object_agg(coalesce(other_source, '(unknown)'), rel) from (
        select other_source, jsonb_object_agg(relation, n) rel from (select other_source, relation, count(*) n from audit_shared group by 1, 2) y
         where other_source in (select other_source from audit_shared group by 1 order by count(*) desc limit 12) group by 1) x),
    'customers_by_number_of_names', (select jsonb_object_agg(k, n) from (select least(names_on_customer, 6)::text || case when names_on_customer >= 6 then '+' else '' end k, count(distinct client_id) n
                                        from audit_shared group by 1) x),
    'top_shapes_per_relation', (select jsonb_object_agg(relation, shapes) from (
        select relation, jsonb_agg(jsonb_build_object('shape', shape, 'items', n) order by n desc) shapes
          from (select relation, shape, count(*) n, row_number() over (partition by relation order by count(*) desc) rk from audit_shared group by 1, 2) y
         where rk <= 8 group by 1) x)
  ) into v_part;
  v := v || jsonb_build_object('one_number_different_names', v_part);

  -- 3. Same name, different numbers: what identity evidence each pair holds (both present: same / different).
  drop table if exists pg_temp.audit_names;
  create temp table audit_names on commit drop as
    select k, count(*) as n from (select customer.name_key(x.primary_name) as k from customer.clients x
                                   where x.merged_into_client_id is null
                                     and x.id in (select unnest(array[r.client_a, r.client_b]) from customer.identity_review r
                                                   where r.status = 'open' and r.reason = 'same_name_check')) y
     group by k;
  create index on audit_names (k);
  drop table if exists pg_temp.audit_pairs;
  create temp table audit_pairs on commit drop as
    select r.id, a.id as a_id, b.id as b_id,
           coalesce((select g.n from audit_names g where g.k = customer.name_key(a.primary_name)), 2) as name_group_size,
           case when a.dob is null or b.dob is null then 'missing' when a.dob = b.dob then 'same' else 'different' end as dob,
           case when a.anniversary is null or b.anniversary is null then 'missing' when a.anniversary = b.anniversary then 'same' else 'different' end as anniversary,
           case when nullif(btrim(a.pincode), '') is null or nullif(btrim(b.pincode), '') is null then 'missing' when btrim(a.pincode) = btrim(b.pincode) then 'same' else 'different' end as pincode,
           case when nullif(regexp_replace(lower(coalesce(a.address, '')), '[^a-z0-9]', '', 'g'), '') is null
                  or nullif(regexp_replace(lower(coalesce(b.address, '')), '[^a-z0-9]', '', 'g'), '') is null then 'missing'
                when regexp_replace(lower(a.address), '[^a-z0-9]', '', 'g') = regexp_replace(lower(b.address), '[^a-z0-9]', '', 'g') then 'same' else 'different' end as address,
           case when nullif(lower(btrim(a.email)), '') is null or nullif(lower(btrim(b.email)), '') is null then 'missing'
                when lower(btrim(a.email)) = lower(btrim(b.email)) then 'same' else 'different' end as email,
           case when nullif(a.locality, '') is null or nullif(b.locality, '') is null then 'missing' when a.locality = b.locality then 'same' else 'different' end as locality,
           (a.household_id = b.household_id) as same_family,
           exists (select 1 from customer.client_phones pa join customer.client_phones pb on pb.phone = pa.phone where pa.client_id = a.id and pb.client_id = b.id) as share_a_number,
           exists (select 1 from customer.client_names na join customer.client_names nb on nb.name_key = na.name_key
                    where na.client_id = a.id and nb.client_id = b.id and na.name_key <> customer.name_key(a.primary_name)) as share_another_name,
           (a.segment = 'buyer') and (b.segment = 'buyer') as both_buyers,
           (select count(distinct r1.source) from customer.ingest_rows r1 where r1.client_id = a.id) as a_sources,
           exists (select 1 from customer.ingest_rows r1 join customer.ingest_rows r2 on r2.source = r1.source and r2.client_id = b.id where r1.client_id = a.id) as same_source,
           cardinality(customer.name_words(a.primary_name)) as name_words
      from customer.identity_review r
      join customer.clients a on a.id = customer.current_client(r.client_a)
      join customer.clients b on b.id = customer.current_client(r.client_b)
     where r.status = 'open' and r.reason = 'same_name_check' and a.id <> b.id;
  select jsonb_build_object(
    'pairs', (select count(*) from audit_pairs),
    'name_group_size', (select jsonb_object_agg(k, n) from (select case when name_group_size <= 2 then '2' when name_group_size <= 3 then '3'
                                                                    when name_group_size <= 5 then '4-5' else '6-10' end k, count(*) n from audit_pairs group by 1) x),
    'name_words', (select jsonb_object_agg(name_words, n) from (select name_words, count(*) n from audit_pairs group by 1) x),
    'dob', (select jsonb_object_agg(dob, n) from (select dob, count(*) n from audit_pairs group by 1) x),
    'anniversary', (select jsonb_object_agg(anniversary, n) from (select anniversary, count(*) n from audit_pairs group by 1) x),
    'pincode', (select jsonb_object_agg(pincode, n) from (select pincode, count(*) n from audit_pairs group by 1) x),
    'address', (select jsonb_object_agg(address, n) from (select address, count(*) n from audit_pairs group by 1) x),
    'email', (select jsonb_object_agg(email, n) from (select email, count(*) n from audit_pairs group by 1) x),
    'locality', (select jsonb_object_agg(locality, n) from (select locality, count(*) n from audit_pairs group by 1) x),
    'same_family', (select count(*) from audit_pairs where same_family),
    'share_a_number', (select count(*) from audit_pairs where share_a_number),
    'share_another_name', (select count(*) from audit_pairs where share_another_name),
    'both_buyers', (select count(*) from audit_pairs where both_buyers),
    'from_the_same_source', (select count(*) from audit_pairs where same_source),
    -- Strong identity evidence present in a pair: a same date of birth, anniversary, email, full address, or a shared number.
    'pairs_by_strong_matches', (select jsonb_object_agg(k, n) from (select (case when dob = 'same' then 1 else 0 end + case when anniversary = 'same' then 1 else 0 end
                                  + case when email = 'same' then 1 else 0 end + case when address = 'same' then 1 else 0 end + case when share_a_number then 1 else 0 end)::text k,
                                  count(*) n from audit_pairs group by 1) x),
    'pairs_with_a_conflict', (select count(*) from audit_pairs where 'different' in (dob, anniversary, email)),
    'pairs_with_no_evidence_at_all', (select count(*) from audit_pairs where dob = 'missing' and anniversary = 'missing' and email = 'missing' and address = 'missing'
                                        and pincode = 'missing' and not share_a_number and not same_family)
  ) into v_part;
  v := v || jsonb_build_object('same_name_different_numbers', v_part);

  -- 4. Sources: how many customers and names each source brought.
  select jsonb_object_agg(source, jsonb_build_object('customers', customers, 'rows', rows_read, 'names_written', names)) into v_part
    from (select s.source, (select count(distinct r.client_id) from customer.ingest_rows r where r.source = s.source) as customers,
                 (select count(*) from customer.ingest_rows r where r.source = s.source) as rows_read,
                 (select count(*) from customer.client_names n where n.source = s.source) as names
            from customer.source_tables s) x;
  v := v || jsonb_build_object('sources', v_part);
  return v;
end $$;
revoke all on function customer.name_words(text), customer.name_word_close(text, text), customer.name_words_inside(text[], text[]),
  customer.name_relation(text, text), customer.name_shape(text, text), customer.identity_audit() from public, anon, authenticated;
