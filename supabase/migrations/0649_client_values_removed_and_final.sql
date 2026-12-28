-- 0649: correct a client in place (owner 2026-12-26). A person can remove one stored value, confirm one as final and
-- take either back. Nothing is erased: what a source said stays stored, marked with the decision that hides it, and a
-- decision holds when a sheet sends the value again in any capitals or spacing. docs/architecture/client-editing.md.
-- Additive columns without a default, so no table is rewritten; no client is read or changed by this file.

-- ---------------------------------------------------------------- the decisions
create table customer.value_decisions_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  kind text not null check (kind in ('field', 'name', 'phone')),
  field_key text not null,
  decision text not null check (decision in ('removed', 'final')),
  -- What the value was, as a person reads it.
  value text,
  -- 'removed': a value with any of these keys is hidden. 'final': a value with none of them is.
  keys text[] not null default '{}',
  reason text,
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  version integer,
  ended_at timestamptz,
  ended_by uuid references public.user_profiles(id),
  -- The merged client it came with, so separating them gives it back.
  moved_from uuid,
  book text not null default customer.current_book() check (book in ('main', 'v2', 'v2_archive'))
);
create index value_decisions_client_idx on customer.value_decisions_all (client_id, kind, field_key) where ended_at is null;
create index value_decisions_moved_idx on customer.value_decisions_all (moved_from) where moved_from is not null;
create unique index value_decisions_final_idx on customer.value_decisions_all (client_id, kind, field_key) where ended_at is null and decision = 'final';
alter table customer.value_decisions_all enable row level security;
revoke all on customer.value_decisions_all from public, anon, authenticated;
create view customer.value_decisions with (check_option = local) as select * from customer.value_decisions_all where book = (select customer.current_book());
revoke all on customer.value_decisions from public, anon, authenticated;
create trigger value_decisions_book before insert or update of client_id on customer.value_decisions_all for each row execute function customer.take_client_book('client_id');
create trigger journal_identity after insert or delete or update on customer.value_decisions_all for each row
  when (coalesce(current_setting('customer.identity_change', true), '') <> '') execute function customer.journal_identity_row();

-- What each save found, so that undoing it brings back exactly that.
create table customer.edit_saves_all (
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  version integer not null,
  tenant_id uuid not null references public.tenants(id),
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  found jsonb not null,
  undone_at timestamptz,
  undone_by uuid references public.user_profiles(id),
  book text not null default customer.current_book() check (book in ('main', 'v2', 'v2_archive')),
  primary key (client_id, version)
);
alter table customer.edit_saves_all enable row level security;
revoke all on customer.edit_saves_all from public, anon, authenticated;
create view customer.edit_saves with (check_option = local) as select * from customer.edit_saves_all where book = (select customer.current_book());
revoke all on customer.edit_saves from public, anon, authenticated;
create trigger edit_saves_book before insert on customer.edit_saves_all for each row execute function customer.take_client_book('client_id');

alter table customer.client_field_values_all add column hidden_by uuid;
alter table customer.client_names_all add column hidden_by uuid;
alter table customer.client_phones_all add column hidden_by uuid;

-- ---------------------------------------------------------------- one place decides what is read
-- <table>        this store, without what is hidden: what everything reads.
-- <table>_shown  the same over both stores.
-- <table>_every  this store with what is hidden: for writers that must find the row, and Sources & history.
do $views$
declare t text; v_cols text;
begin
  foreach t in array array['client_field_values', 'client_names', 'client_phones'] loop
    select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols from pg_attribute where attrelid = format('customer.%I', t)::regclass and attnum > 0 and not attisdropped;
    execute format('create view customer.%I with (check_option = local) as select %s, hidden_by from customer.%I where book = (select customer.current_book())', t || '_every', v_cols, t || '_all');
    -- No check option here: a sheet may send a hidden value again, and it is stored hidden.
    execute format('create or replace view customer.%I as select %s from customer.%I where hidden_by is null', t, v_cols, t || '_every');
    execute format('create view customer.%I as select * from customer.%I where hidden_by is null', t || '_shown', t || '_all');
    execute format('revoke all on customer.%I, customer.%I from public, anon, authenticated', t || '_every', t || '_shown');
  end loop;
end $views$;

/** The keys of one written value: its text without capitals, spacing and signs, and the listed value it means ("CA" and "Chartered Accountant"). */
create function customer.value_keys(p_field text, p_part text) returns text[]
language plpgsql stable set search_path = '' as $$
declare f customer.field_catalog; v_key text := customer.std_key(p_part); v_ids uuid[]; v_code text;
begin
  if nullif(btrim(coalesce(p_part, '')), '') is null then return '{}'; end if;
  if v_key is null then return array['~' || lower(btrim(p_part))]; end if;
  select * into f from customer.field_catalog where key = p_field;
  if f.ref_domain is not null then
    select o ->> 'code' into v_code from customer.std_rules r cross join lateral jsonb_array_elements(r.outputs) o
     where r.field_key = p_field and r.input_key = v_key and r.status = 'approved' and r.source is null and o ? 'code' limit 1;
    if v_code is null then
      v_ids := customer.ref_lookup(f.ref_domain, v_key);
      if cardinality(v_ids) = 1 then v_code := customer.ref_code(v_ids[1]); end if;
    end if;
  end if;
  return array_remove(array[v_key, '=' || v_code], null);
end $$;

/** The separate values in one answer: a field that holds several is split at its commas. */
create function customer.value_parts(p_field text, p_value text) returns text[]
language sql stable set search_path = '' as $$
  select case when coalesce((select multi from customer.field_catalog where key = p_field), false)
              then array(select btrim(x) from unnest(string_to_array(coalesce(p_value, ''), ',')) x where btrim(x) <> '')
              else array[p_value] end;
$$;

/** The decision that hides an answer, or null. What a person typed is never hidden: it is replaced. */
create function customer.field_hidden_by(p_client uuid, p_field text, p_value text, p_source text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare d record; v_part text; v_parts text[]; v_keys jsonb := '[]';
begin
  if p_source = 'manual' or not exists (select 1 from customer.value_decisions_all where client_id = p_client and kind = 'field' and field_key = p_field and ended_at is null) then return null; end if;
  v_parts := customer.value_parts(p_field, p_value);
  foreach v_part in array v_parts loop v_keys := v_keys || jsonb_build_array(to_jsonb(customer.value_keys(p_field, v_part))); end loop;
  for d in select id, decision, keys from customer.value_decisions_all where client_id = p_client and kind = 'field' and field_key = p_field and ended_at is null
            order by (decision = 'removed') desc, made_at loop
    if d.decision = 'removed' and exists (select 1 from jsonb_array_elements(v_keys) k where k ?| d.keys) then return d.id; end if;
    if d.decision = 'final' and exists (select 1 from jsonb_array_elements(v_keys) k where not k ?| d.keys) then return d.id; end if;
  end loop;
  return null;
end $$;

create function customer.name_hidden_by(p_client uuid, p_name_key text, p_tidy_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from customer.value_decisions_all d cross join lateral (select array_remove(array[p_name_key, customer.name_key(p_tidy_name)], null) as keys) n
   where d.client_id = p_client and d.kind = 'name' and d.ended_at is null
     and case d.decision when 'removed' then d.keys && n.keys else not d.keys && n.keys end
   order by (d.decision = 'removed') desc, d.made_at limit 1;
$$;

create function customer.mark_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'client_names_all' then new.hidden_by := customer.name_hidden_by(new.client_id, new.name_key, new.tidy_name);
  else new.hidden_by := customer.field_hidden_by(new.client_id, new.field_key, new.value, new.source); end if;
  return new;
end $$;
-- After the other "before" triggers (they run by name), which set the store and tidy the name.
create trigger zz_mark_hidden before insert or update of client_id, field_key, value, source on customer.client_field_values_all for each row execute function customer.mark_hidden();
create trigger zz_mark_hidden before insert or update of client_id, name, name_key, tidy_name, tidy_version on customer.client_names_all for each row execute function customer.mark_hidden();

-- ---------------------------------------------------------------- working a client out again
/** A field after its values or decisions changed: the cleaned value, the column, and what other values come from it. */
create function customer.settle_field(p_client uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare f customer.field_catalog;
begin
  select * into f from customer.field_catalog where key = p_key;
  if p_key in ('address', 'pincode', 'city', 'state', 'country') and customer.current_book() = 'main' then perform customer.enrich_client_place(p_client); end if;
  if coalesce(f.policy, 'none') <> 'none' then perform customer.project_client_field(p_client, p_key);
  elsif p_key = 'locality' then perform customer.project_place(p_client);
  elsif exists (select 1 from customer.client_field_values where client_id = p_client and field_key = p_key) then perform customer.recompute_profile_field(p_client, p_key);
  elsif exists (select 1 from customer.profile_fields where field_key = p_key) then
    execute format('update customer.clients set %I = null where id = $1 and %I is not null', p_key, p_key) using p_client;
  end if;
  if p_key in ('buyer_status', 'client_category', 'software_group') then perform customer.refresh_client_stats(p_client); end if;
end $$;

/** Every row of the client marked by the decisions in force, and what changed worked out again. */
create function customer.settle_decisions(p_client uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_keys text[]; v_key text; v_names integer;
begin
  if not exists (select 1 from customer.value_decisions_all where client_id = p_client)
     and not exists (select 1 from customer.client_field_values_every where client_id = p_client and hidden_by is not null)
     and not exists (select 1 from customer.client_names_every where client_id = p_client and hidden_by is not null) then return; end if;
  with now_hidden as (select v.id, customer.field_hidden_by(v.client_id, v.field_key, v.value, v.source) as h from customer.client_field_values_every v where v.client_id = p_client),
       done as (update customer.client_field_values_every v set hidden_by = n.h from now_hidden n where v.id = n.id and v.hidden_by is distinct from n.h returning v.field_key)
  select array_agg(distinct field_key) into v_keys from done;
  update customer.client_names_every n set hidden_by = customer.name_hidden_by(n.client_id, n.name_key, n.tidy_name)
   where n.client_id = p_client and n.hidden_by is distinct from customer.name_hidden_by(n.client_id, n.name_key, n.tidy_name);
  get diagnostics v_names = row_count;
  if v_names > 0 then perform customer.refresh_primary_name(p_client); end if;
  -- A number is hidden by its own decision only.
  update customer.client_phones_every p set hidden_by = d.id from (
    select q.id as phone_id, (select x.id from customer.value_decisions_all x where x.client_id = p_client and x.kind = 'phone' and x.ended_at is null and q.phone = any (x.keys) limit 1) as id
      from customer.client_phones_every q where q.client_id = p_client) d
   where p.id = d.phone_id and p.hidden_by is distinct from d.id and (d.id is null or p.kind <> 'primary');
  foreach v_key in array coalesce(v_keys, '{}') loop perform customer.settle_field(p_client, v_key); end loop;
end $$;

/** Two clients become one: what a person decided on either holds on the one that stays; of two finals the newer one. */
create function customer.merge_decisions(p_keep uuid, p_remove uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update customer.value_decisions_all x set ended_at = now()
   where x.ended_at is null and x.decision = 'final' and x.client_id in (p_keep, p_remove)
     and exists (select 1 from customer.value_decisions_all y where y.ended_at is null and y.decision = 'final' and y.kind = x.kind and y.field_key = x.field_key
                   and y.client_id in (p_keep, p_remove) and y.client_id <> x.client_id and (y.made_at, y.id) > (x.made_at, x.id));
  update customer.value_decisions_all set client_id = p_keep, moved_from = p_remove where client_id = p_remove;
end $$;

/** A value set by a person ends the decision that removed it, and a final field is then final with this value. */
create function customer.follow_correction(p_client uuid, p_key text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_part text; v_keys text[] := '{}';
begin
  foreach v_part in array customer.value_parts(p_key, p_value) loop v_keys := v_keys || customer.value_keys(p_key, v_part); end loop;
  update customer.value_decisions_all set ended_at = now() where client_id = p_client and kind = 'field' and field_key = p_key and ended_at is null and decision = 'removed' and keys && v_keys;
  update customer.value_decisions_all set keys = v_keys, value = p_value where client_id = p_client and kind = 'field' and field_key = p_key and ended_at is null and decision = 'final' and keys <> v_keys;
end $$;

-- ---------------------------------------------------------------- readers and writers
create function pg_temp.edit(p_names text[], p_from text, p_to text) returns void language plpgsql as $$
declare n text; r record; v text; w text; v_hit boolean;
begin
  foreach n in array p_names loop
    v_hit := false;
    for r in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname || '.' || p.proname = n loop
      v := pg_get_functiondef(r.oid); w := regexp_replace(v, p_from, p_to, 'g');
      if w <> v then execute w; v_hit := true; end if;
    end loop;
    if not v_hit then raise exception '0649: % has changed; review the patch (%)', n, p_from; end if;
  end loop;
end $$;

-- Writers find a hidden row, so a sheet that sends it again neither fails nor adds a second one.
select pg_temp.edit(array['customer.add_client_name', 'customer.create_client_without_phone', 'customer.merge_clients', 'customer.separate_merge', 'customer.split_shared_phone_name'],
                    'customer\.client_names\M(?!_)', 'customer.client_names_every');
select pg_temp.edit(array['customer.set_source_field', 'customer.client_is_empty', 'customer.merge_clients', 'customer.separate_merge'],
                    'customer\.client_field_values\M(?!_)', 'customer.client_field_values_every');
select pg_temp.edit(array['customer.on_ingest_row_deleted', 'customer.remove_source_row', 'customer.purge_source', 'customer.withdraw_interaction', 'customer.interpret_observation'],
                    'delete from customer\.client_field_values\M(?!_)', 'delete from customer.client_field_values_every');
select pg_temp.edit(array['customer.interpret_observation'], 'v customer\.client_field_values;', 'v customer.client_field_values_every;');
select pg_temp.edit(array['customer.interpret_observation'], 'select \* into v from customer\.client_field_values where', 'select * into v from customer.client_field_values_every where');
select pg_temp.edit(array['customer.enrich_client_place'], 'from customer\.client_field_values v(\s+)where v\.client_id = c\.id and v\.source = ''std_derived''', 'from customer.client_field_values_every v\1where v.client_id = c.id and v.source = ''std_derived''');
select pg_temp.edit(array['customer.enrich_client_place'], 'delete from customer\.client_field_values where', 'delete from customer.client_field_values_every where');
-- A number removed from a client stays linked to it: a sheet row with it does not make a new client.
select pg_temp.edit(array['customer.find_or_create_client', 'customer.claim_for_franchise', 'customer.client_by_phone_in', 'customer.apply_runo_row', 'customer.apply_runo_call_log_row',
                          'customer.create_client_without_phone', 'customer.merge_clients', 'customer.separate_merge', 'customer.v2_person', 'customer.rebuild_merge_record'],
                    'customer\.client_phones\M(?!_)', 'customer.client_phones_every');
-- Readers of both stores.
select pg_temp.edit(array['customer.build_visit_facts', 'customer.search_build', 'customer.search_origin', 'customer.search_data_proof', 'public.crm_purchase_shifted__v2'],
                    'customer\.client_field_values_all\M', 'customer.client_field_values_shown');
select pg_temp.edit(array['customer.search_build'], 'customer\.client_names_all\M', 'customer.client_names_shown');
select pg_temp.edit(array['customer.call_item_json', 'customer.crm_analytics_referrals', 'customer.exact_duplicate_pairs', 'customer.has_usable_number', 'public.crm_call_allocations__v2',
                          'public.crm_call_follow_ups__v2', 'public.crm_purchase_shifted__v2', 'public.crm_v2_analytics_drill__v2', 'public.crm_walkin_list__v2', 'public.fms_upload_client_matches'],
                    'customer\.client_phones_all\M', 'customer.client_phones_shown');
do $master$
declare v text := pg_get_viewdef('customer.customer_master'::regclass);
begin
  execute 'create or replace view customer.customer_master as ' || replace(replace(v, 'customer.client_phones_all', 'customer.client_phones_shown'), 'customer.client_names_all', 'customer.client_names_shown');
end $master$;

-- Merge, separate and undo of a merge.
select pg_temp.edit(array['customer.merge_clients'], '  -- Phones: every number is kept;', E'  perform customer.merge_decisions(v_keep.id, v_remove.id);\n  -- Phones: every number is kept;');
select pg_temp.edit(array['customer.merge_carry_over'], '  -- What the earlier merge steps already move', E'  perform customer.merge_decisions(k.id, r.id);\n  -- What the earlier merge steps already move');
select pg_temp.edit(array['customer.merge_carry_over'], '  if not p_recompute then return v_out; end if;', E'  perform customer.settle_decisions(k.id);\n  if not p_recompute then return v_out; end if;');
select pg_temp.edit(array['customer.separate_merge'], '  -- Its numbers\.', E'  update customer.value_decisions_all set client_id = v_rem.id, moved_from = null where client_id = v_keep.id and moved_from = v_rem.id;\n  update customer.manual_corrections mc set client_id = v_rem.id where mc.client_id = v_keep.id and mc.decision_id in (select id from customer.value_decisions_all where client_id = v_rem.id);\n  -- Its numbers.');
select pg_temp.edit(array['customer.separate_merge', 'customer.reverse_identity_change'], '    perform customer\.refresh_primary_name\(v_client\);', E'    perform customer.settle_decisions(v_client);\n    perform customer.refresh_primary_name(v_client);');
create function customer.journal_view(p_table text) returns text language sql immutable set search_path = '' as $$
  select p_table || case when p_table in ('client_field_values', 'client_names', 'client_phones') then '_every' else '' end;
$$;
select pg_temp.edit(array['customer.reverse_identity_change'], '(''(?:select to_jsonb|delete from customer|insert into customer|update customer)[^'']*'',\s*)r\.table_name', '\1customer.journal_view(r.table_name)');
select pg_temp.edit(array['customer.reverse_identity_change'], ', r\.table_name\)(\s+using r\.old_row)', ', customer.journal_view(r.table_name))\1');

-- A value chosen while merging.
select pg_temp.edit(array['customer.apply_field_correction'], 'v_obs, p_version, p_merge_change, v_vc\);\nend', E'v_obs, p_version, p_merge_change, v_vc);\n  perform customer.follow_correction(c.id, e.key, v_value);\n  perform customer.settle_decisions(c.id);\nend');

-- An area written by hand is the client's area; the city's own answer no longer empties it.
select pg_temp.edit(array['customer.project_place'], '    if v_field = ''locality'' or not v_win \? v_field then continue; end if;', $r$    if v_field = 'locality' then
      select v.value as raw into w from customer.client_field_values v where v.client_id = p_client_id and v.field_key = 'locality' and v.source = 'manual' and btrim(v.value) <> '' limit 1;
      if found then
        v_place := v_place || jsonb_build_object('locality', customer.clean_name(w.raw));
        v_status := v_status || jsonb_build_object('locality', 'verified');
      end if;
      continue;
    end if;
    if not v_win ? v_field then continue; end if;$r$);

-- ---------------------------------------------------------------- search
-- What was removed is not found, neither as a value nor in the sheet cell it came from.
select pg_temp.edit(array['customer.search_build'], 'array\[r\.source\], r\.id, '''', t\.words, r\.received_at, t\.topics\n    from customer\.ingest_rows r', $r$array[r.source], r.id, '', t.words, r.received_at, t.topics
    from customer.ingest_rows r
    left join (select h.client_id, array_agg(h.k) as keys from (
                 select client_id, 'v' || customer.std_key(value) as k from customer.client_field_values_all where client_id = any (p_ids) and hidden_by is not null
                 union select client_id, 'n' || name_key from customer.client_names_all where client_id = any (p_ids) and hidden_by is not null) h
                where h.k is not null group by h.client_id) gone on gone.client_id = r.client_id$r$);
select pg_temp.edit(array['customer.search_build'], 'from customer\.search_sheet_cells\(r\.source, r\.payload\) s group by', $r$from customer.search_sheet_cells(r.source, r.payload) s
                          where gone.keys is null or not (coalesce('v' || customer.std_key(s.cell) = any (gone.keys), false) or coalesce('n' || customer.name_key(s.cell) = any (gone.keys), false)) group by$r$);
select pg_temp.edit(array['customer.search_enqueue'], '''interaction_id'', ''derived_from''\]', '''interaction_id'', ''derived_from'', ''hidden_by'']');
select pg_temp.edit(array['customer.search_enqueue'], 'array\[''name'', ''name_key'', ''source''\]', 'array[''name'', ''name_key'', ''source'', ''hidden_by'']');
create trigger search_enqueue_hidden after update of hidden_by on customer.client_field_values_all for each row when (old.hidden_by is distinct from new.hidden_by) execute function customer.search_enqueue();
create trigger search_enqueue_hidden after update of hidden_by on customer.client_names_all for each row when (old.hidden_by is distinct from new.hidden_by) execute function customer.search_enqueue();

-- ---------------------------------------------------------------- saving
alter table customer.manual_corrections add column decision_id uuid;
alter table customer.manual_corrections drop constraint manual_corrections_kind_check;
alter table customer.manual_corrections add constraint manual_corrections_kind_check check (kind in ('field', 'classification', 'name', 'phone', 'removed', 'final'));

create function customer.edit_outputs(p_keys text[]) returns setof text language sql stable set search_path = '' as $$
  select coalesce(f.output_field, f.key) from customer.field_catalog f where f.key = any (p_keys) and f.policy <> 'none' union select 'locality' where 'locality' = any (p_keys);
$$;
/** A list or a single cleaned value as text. */
create function customer.std_text(p jsonb) returns text language sql immutable set search_path = '' as $$
  select case jsonb_typeof(p) when 'array' then (select string_agg(x, ', ') from jsonb_array_elements_text(p) x) else p #>> '{}' end;
$$;

/** What a save is about to change, as it is now: for undoing it exactly. */
create function customer.edit_found(p_client uuid, p_keys text[], p_names boolean, p_phones boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('keys', to_jsonb(p_keys), 'names', p_names, 'phones', p_phones,
    'manual', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from customer.client_field_values_every v where v.client_id = p_client and v.source = 'manual' and v.field_key = any (p_keys)),
    'corrections', (select coalesce(jsonb_agg(m.id), '[]') from customer.manual_corrections m where m.client_id = p_client and m.active
                      and (m.field_key = any (p_keys) or (p_names and m.field_key = 'name') or (p_phones and m.field_key = 'phone'))),
    'cleaned', (select coalesce(jsonb_agg(k.id), '[]') from customer.value_corrections k where k.client_id = p_client and k.active and k.output_field in (select o from customer.edit_outputs(p_keys) o)),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'keys', d.keys, 'value', d.value)), '[]') from customer.value_decisions d where d.client_id = p_client and d.ended_at is null
                    and ((d.kind = 'field' and d.field_key = any (p_keys)) or (p_names and d.kind = 'name') or (p_phones and d.kind = 'phone'))),
    'name_rows', case when p_names then (select coalesce(jsonb_agg(to_jsonb(n)), '[]') from customer.client_names_every n where n.client_id = p_client) end,
    'phone_rows', case when p_phones then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind)), '[]') from customer.client_phones_every x where x.client_id = p_client) end);
$$;

/** One decision, with its line in the edit history. */
create function customer.decide(p_client uuid, p_kind text, p_field text, p_decision text, p_value text, p_keys text[], p_reason text, p_actor uuid, p_version integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c customer.clients; v_id uuid;
begin
  select * into c from customer.clients where id = p_client;
  if p_decision = 'final' then
    update customer.value_decisions set ended_at = now(), ended_by = p_actor where client_id = p_client and kind = p_kind and field_key = p_field and decision = 'final' and ended_at is null;
  elsif exists (select 1 from customer.value_decisions where client_id = p_client and kind = p_kind and field_key = p_field and decision = 'removed' and ended_at is null and keys @> p_keys) then return null; end if;
  insert into customer.value_decisions (tenant_id, client_id, kind, field_key, decision, value, keys, reason, made_by, version)
  values (c.tenant_id, c.id, p_kind, p_field, p_decision, p_value, p_keys, p_reason, p_actor, p_version) returning id into v_id;
  insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, decision_id)
  values (c.tenant_id, c.book, c.id, p_decision, p_field, case when p_decision = 'final' then p_value end, case when p_decision = 'removed' then p_value end, p_reason, p_actor, p_version, v_id);
  return v_id;
end $$;

/** The levels a place lies in, by its code or a PIN code: {"locality": {"code", "label"}, "city": …, "state": …, "country": …}. */
create function customer.place_levels(p_code text, p_pincode text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := customer.ref_by_code(p_code); v_up uuid; lvl text; v jsonb := '{}'; pc customer.pincodes; v_ids uuid[];
begin
  if v_id is null and p_pincode is not null then
    select * into pc from customer.pincodes where pincode = regexp_replace(p_pincode, '\D', '', 'g');
    if pc.pincode is null then return null; end if;
    v_ids := customer.ref_lookup('place', customer.std_key(pc.city));
    v_id := coalesce(case when cardinality(v_ids) = 1 then v_ids[1] end, pc.district_value, pc.state_value);
  end if;
  if v_id is null or not exists (select 1 from customer.ref_values where id = v_id and domain = 'place') then return null; end if;
  foreach lvl in array array['locality', 'city', 'district', 'state', 'country'] loop
    v_up := case when (select kind from customer.ref_values where id = v_id) = lvl then v_id else customer.ref_ancestor(v_id, lvl) end;
    if v_up is not null then v := v || jsonb_build_object(lvl, jsonb_build_object('code', customer.ref_code(v_up), 'label', (select label from customer.ref_values where id = v_up))); end if;
  end loop;
  return v;
end $$;

/** The keys a field keeps when it is confirmed: those of the value or values it shows. */
create function customer.kept_keys(p_client uuid, p_key text, out keys text[], out shown text) language plpgsql stable security definer set search_path = '' as $$
declare c customer.clients; f customer.field_catalog; v_std jsonb; v_part text;
begin
  select * into c from customer.clients where id = p_client;
  select * into f from customer.field_catalog where key = p_key;
  v_std := case when coalesce(f.policy, 'none') <> 'none' or p_key = 'locality' then c.std_values -> coalesce(f.output_field, p_key) end;
  keys := '{}';
  if jsonb_typeof(v_std) = 'array' then
    for v_part in select x from jsonb_array_elements_text(v_std) x loop keys := keys || customer.value_keys(p_key, v_part); end loop;
    shown := customer.std_text(v_std);
  elsif v_std is not null and v_std <> 'null'::jsonb then
    shown := v_std #>> '{}'; keys := customer.value_keys(p_key, shown);
    -- Dharavi written as the city is the same place: its area, inside this city.
    if p_key = 'city' and c.std_values ->> 'locality' is not null then keys := keys || customer.value_keys('city', c.std_values ->> 'locality'); end if;
  elsif coalesce(f.policy, 'none') = 'none' then
    shown := nullif(btrim(customer.current_answer(p_client, p_key)), '');
    foreach v_part in array customer.value_parts(p_key, shown) loop keys := keys || customer.value_keys(p_key, v_part); end loop;
  end if;
  keys := coalesce(array(select distinct x from unnest(keys) x where x is not null), '{}');
end $$;

/** The "wrong number" that removing a number recorded is withdrawn when the number comes back. */
create function customer.phone_check_taken_back(p_client uuid, p_phone text, p_actor uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update customer.verifications set withdrawn_at = now(), withdrawn_by = p_actor, withdrawn_reason = 'The number was brought back'
   where client_id = p_client and phone = p_phone and outcome = 'wrong_number' and method = 'employee' and note = 'Removed on the client''s page' and withdrawn_at is null;
  if found then perform customer.refresh_clients_verification(array[p_client]); end if;
end $$;

create or replace function public.customer_save_edits__unmasked(p_client_code text, p_version integer, p_changes jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  c customer.clients; ch jsonb; e record; v_me uuid; v_version integer; v_value text; v_code text; v_ref uuid; v_prev text; v_sheet text; v_part jsonb; v_keys text[]; v_labels text[]; v_levels jsonb;
  v_obs uuid; v_phone text; v_owner text; v_done integer := 0; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_date date; v_known boolean; v_key text; v_dec customer.value_decisions; v_id uuid;
  v_log jsonb := '[]'; v_found jsonb; v_touched text[]; v_names boolean; v_phones boolean; v_kept record; v_written boolean; v_change uuid; v_scope text[]; v_place constant text[] := array['locality', 'city', 'district', 'state', 'country'];
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then raise exception 'Nothing to save' using errcode = '22023'; end if;
  if jsonb_array_length(p_changes) > 200 then raise exception 'Save up to 200 changes at a time' using errcode = '22023'; end if;
  if length(coalesce(v_reason, '')) > 500 then raise exception 'Keep the reason under 500 characters' using errcode = '22023'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id) for update;
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  v_me := (select id from public.current_profile());
  -- The version the person started from: someone else's newer save is not overwritten.
  insert into customer.client_edit_versions (client_id, version) values (c.id, 0) on conflict do nothing;
  select version into v_version from customer.client_edit_versions where client_id = c.id for update;
  if p_version is distinct from v_version then
    raise exception 'Someone else saved changes to this customer. Reload the page to see them, then edit again.' using errcode = 'PT409';
  end if;
  v_version := v_version + 1;

  -- What is there now, before anything changes, and whether this person may change it.
  select coalesce(array_agg(distinct k), '{}') into v_touched from (
    select x ->> 'key' as k from jsonb_array_elements(p_changes) x where x ->> 'type' in ('field', 'remove_value', 'final', 'release')
    union select unnest(v_place) from jsonb_array_elements(p_changes) x where x ->> 'type' = 'place' or x ->> 'key' = any (v_place)
    union select 'segment' from jsonb_array_elements(p_changes) x where x ->> 'type' = 'segment'
    union select d.field_key from jsonb_array_elements(p_changes) x join customer.value_decisions d on d.id::text = x ->> 'decision' and d.client_id = c.id and d.kind = 'field') t where k is not null;
  v_names := exists (select 1 from jsonb_array_elements(p_changes) x where x ->> 'type' in ('name', 'remove_name', 'final_name', 'release_name', 'name_family'))
          or exists (select 1 from jsonb_array_elements(p_changes) x join customer.value_decisions d on d.id::text = x ->> 'decision' and d.client_id = c.id and d.kind = 'name');
  v_phones := exists (select 1 from jsonb_array_elements(p_changes) x where x ->> 'type' in ('add_phone', 'primary_phone', 'phone_kind', 'remove_phone'))
           or exists (select 1 from jsonb_array_elements(p_changes) x join customer.value_decisions d on d.id::text = x ->> 'decision' and d.client_id = c.id and d.kind = 'phone');
  if (v_names or v_phones) and not public.has_permission('customers.edit_identity') then raise exception 'Correcting names and numbers is not allowed for you' using errcode = '42501'; end if;
  foreach v_key in array v_touched loop
    if v_key not in ('segment', 'locality') and not exists (select 1 from customer.editable_fields(c.id) f where f.key = v_key and (not f.sensitive or public.has_permission('customers.view_sensitive'))) then
      raise exception 'Unknown field %', v_key using errcode = '22023';
    end if;
  end loop;
  v_found := customer.edit_found(c.id, v_touched, v_names, v_phones);

  -- "Final" comes last: it keeps what the field shows after the other changes.
  for ch in select x from jsonb_array_elements(p_changes) with ordinality t(x, n) order by (x ->> 'type' in ('final', 'final_name')), n loop
    v_prev := null; v_id := null; v_ref := null;
    case ch ->> 'type'
    when 'field' then
      select * into e from customer.editable_fields(c.id) f where f.key = ch ->> 'key';
      if e.key is null then raise exception 'Unknown field %', coalesce(ch ->> 'key', '') using errcode = '22023'; end if;
      v_value := nullif(btrim(coalesce(ch ->> 'value', '')), '');
      v_code := nullif(btrim(coalesce(ch ->> 'code', '')), '');
      -- "Use it as written": kept for this client, and Clean up data hears of it.
      v_written := coalesce((ch ->> 'written')::boolean, false);
      if length(coalesce(v_value, '')) > 2000 then raise exception '% is too long', e.label using errcode = '22023'; end if;
      v_prev := case when e.policy <> 'none' then coalesce(customer.std_text(c.std_values -> e.output_field), nullif(customer.current_answer(c.id, e.key), ''))
                     else nullif(customer.current_answer(c.id, e.key), '') end;
      v_sheet := (select v.value from customer.client_field_values v join customer.sources s on s.source = v.source
                   where v.client_id = c.id and v.field_key = e.key and v.source not in ('manual', 'std_derived')
                   order by s.source_rank desc, v.observed_at desc limit 1);
      if jsonb_typeof(ch -> 'values') = 'array' then
        -- Several values at once, each from the list or as written: all of them are the client's.
        if not e.multi then raise exception '% holds one value', e.label using errcode = '22023'; end if;
        v_labels := '{}'; v_written := true; v_code := null;
        for v_part in select x from jsonb_array_elements(ch -> 'values') x loop
          v_ref := customer.ref_by_code(v_part ->> 'code');
          if v_part ->> 'code' is not null and (v_ref is null or split_part(v_part ->> 'code', ':', 1) <> e.domain) then raise exception 'Choose a value of % from its list', e.label using errcode = '22023'; end if;
          v_labels := v_labels || coalesce((select label from customer.ref_values where id = v_ref), nullif(btrim(replace(coalesce(v_part ->> 'value', ''), ',', ' ')), ''));
        end loop;
        v_ref := null;
        v_value := nullif(array_to_string(array_remove(v_labels, null), ', '), '');
        if length(coalesce(v_value, '')) > 2000 then raise exception '% is too long', e.label using errcode = '22023'; end if;
      elsif e.policy <> 'none' and v_value is not null and not v_written then
        -- A cleaned field takes a value of its list.
        v_ref := customer.ref_by_code(v_code);
        if v_ref is null or split_part(v_code, ':', 1) <> e.domain then raise exception 'Choose a value of % from its list', e.label using errcode = '22023'; end if;
        v_value := (select label from customer.ref_values where id = v_ref);
      end if;
      if e.data_type = 'date' and v_value is not null then
        begin
          select d.value, d.year_known into v_date, v_known from customer.parse_profile_date(v_value) d;
        exception when others then raise exception '% is not a date', e.label using errcode = '22023';
        end;
        v_value := case when v_known then to_char(v_date, 'YYYY-MM-DD') else to_char(v_date, '--MM-DD') end;
      end if;
      -- One correction in force per field: the earlier one ends, its value leaves the winning place.
      update customer.manual_corrections set active = false where client_id = c.id and kind = 'field' and field_key = e.key and active;
      delete from customer.client_field_values_every where client_id = c.id and field_key = e.key and source = 'manual';
      insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at)
      values (c.tenant_id, c.id, e.key, coalesce(v_value, ''), 'manual', clock_timestamp()) returning id into v_obs;
      if e.policy <> 'none' then
        update customer.value_corrections set active = false where client_id = c.id and output_field = e.output_field and active;
        if v_value is null or v_ref is not null then
          insert into customer.value_corrections (tenant_id, client_id, output_field, value_id, cleared, reason, verified_by)
          values (c.tenant_id, c.id, e.output_field, v_ref, v_value is null, coalesce(v_reason, 'Corrected on the customer page'), v_me);
        end if;
      end if;
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, code, cleared, previous_value, source_value, reason, made_by, field_value_id, version)
      values (c.tenant_id, c.book, c.id, 'field', e.key, v_value, v_code, v_value is null, v_prev, v_sheet, v_reason, v_me, v_obs, v_version);
      perform customer.follow_correction(c.id, e.key, v_value);
      perform customer.settle_decisions(c.id); perform customer.settle_field(c.id, e.key);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', e.key, 'from', v_prev, 'to', v_value, 'written', v_written));
    when 'place' then
      -- One place, every level of it: Dharavi is an area of Mumbai, Maharashtra, India.
      v_levels := customer.place_levels(ch ->> 'code', null);
      if v_levels is null then raise exception 'Choose a place from the list' using errcode = '22023'; end if;
      foreach v_key in array v_place loop
        v_ref := customer.ref_by_code(v_levels -> v_key ->> 'code');
        update customer.value_corrections set active = false where client_id = c.id and output_field = v_key and active;
        update customer.manual_corrections set active = false where client_id = c.id and kind = 'field' and field_key = v_key and active;
        delete from customer.client_field_values_every where client_id = c.id and field_key = v_key and source = 'manual';
        continue when v_ref is null;
        v_value := v_levels -> v_key ->> 'label';
        v_prev := coalesce(c.std_values ->> v_key, nullif(customer.current_answer(c.id, v_key), ''));
        insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at) values (c.tenant_id, c.id, v_key, v_value, 'manual', clock_timestamp()) returning id into v_obs;
        insert into customer.value_corrections (tenant_id, client_id, output_field, value_id, cleared, reason, verified_by)
        values (c.tenant_id, c.id, v_key, v_ref, false, coalesce(v_reason, 'Corrected on the customer page'), v_me);
        insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, code, previous_value, reason, made_by, field_value_id, version)
        values (c.tenant_id, c.book, c.id, 'field', v_key, v_value, v_levels -> v_key ->> 'code', v_prev, v_reason, v_me, v_obs, v_version);
        perform customer.follow_correction(c.id, v_key, v_value);
        v_log := v_log || jsonb_build_array(jsonb_build_object('field', v_key, 'from', v_prev, 'to', v_value));
      end loop;
      perform customer.settle_decisions(c.id); perform customer.settle_field(c.id, 'city');
    when 'remove_value' then
      v_key := ch ->> 'key'; v_keys := '{}'; v_value := null;
      if jsonb_typeof(ch -> 'values') = 'array' then
        for v_part in select x from jsonb_array_elements(ch -> 'values') x loop
          v_keys := v_keys || customer.value_keys(v_key, v_part #>> '{}'); v_value := coalesce(v_value, v_part #>> '{}');
        end loop;
      end if;
      if cardinality(v_keys) = 0 then raise exception 'Choose the value to remove' using errcode = '22023'; end if;
      -- Something a person typed is taken back, not hidden.
      if exists (select 1 from customer.client_field_values v where v.client_id = c.id and v.field_key = v_key and v.source = 'manual' and v.value <> ''
                   and exists (select 1 from unnest(customer.value_parts(v_key, v.value)) x where customer.value_keys(v_key, x) && v_keys)
                   and not exists (select 1 from jsonb_array_elements(p_changes) x where x ->> 'type' = 'field' and x ->> 'key' = v_key)) then
        update customer.manual_corrections set active = false where client_id = c.id and kind = 'field' and field_key = v_key and active;
        update customer.value_corrections set active = false where client_id = c.id and active and output_field in (select o from customer.edit_outputs(array[v_key]) o);
        delete from customer.client_field_values_every where client_id = c.id and field_key = v_key and source = 'manual';
      end if;
      v_id := customer.decide(c.id, 'field', v_key, 'removed', v_value, array(select distinct x from unnest(v_keys) x), v_reason, v_me, v_version);
      perform customer.settle_decisions(c.id); perform customer.settle_field(c.id, v_key);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', v_key, 'removed', v_value));
    when 'final' then
      v_scope := case when ch ->> 'key' = any (v_place) then v_place else array[ch ->> 'key'] end;
      foreach v_key in array v_scope loop
        select * into v_kept from customer.kept_keys(c.id, v_key);
        -- A level of the place nobody knows stays open.
        continue when v_key <> ch ->> 'key' and cardinality(v_kept.keys) = 0;
        -- Nor a district that only a PIN code says: nobody chose it.
        continue when v_key = 'district' and ch ->> 'key' <> 'district' and not exists (select 1 from customer.value_corrections where client_id = c.id and output_field = 'district' and active);
        -- A cleaned value is pinned, so that no other field can work out another one.
        v_code := case when v_key = 'locality' then 'locality' else (select f.output_field from customer.editable_fields(c.id) f where f.key = v_key and f.policy <> 'none' and not f.multi) end;
        if v_code is not null and v_kept.shown is not null and not exists (select 1 from customer.value_corrections where client_id = c.id and output_field = v_code and active) then
          v_ref := customer.ref_by_code((select k.std_codes ->> v_code from customer.clients k where k.id = c.id));
          if v_ref is not null then
            insert into customer.value_corrections (tenant_id, client_id, output_field, value_id, cleared, reason, verified_by) values (c.tenant_id, c.id, v_code, v_ref, false, coalesce(v_reason, 'Confirmed on the customer page'), v_me);
          end if;
        end if;
        v_id := customer.decide(c.id, 'field', v_key, 'final', v_kept.shown, v_kept.keys, v_reason, v_me, v_version);
        v_log := v_log || jsonb_build_array(jsonb_build_object('field', v_key, 'final', v_kept.shown));
      end loop;
      perform customer.settle_decisions(c.id); perform customer.settle_field(c.id, case when ch ->> 'key' = any (v_place) then 'city' else ch ->> 'key' end);
    when 'release' then
      update customer.value_decisions set ended_at = now(), ended_by = v_me where client_id = c.id and kind = 'field' and decision = 'final' and ended_at is null
         and field_key = any (case when ch ->> 'key' = any (v_place) then v_place else array[ch ->> 'key'] end);
      if not found then raise exception 'This field is not confirmed' using errcode = '22023'; end if;
      perform customer.settle_decisions(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', ch ->> 'key', 'released', true));
    when 'restore' then
      update customer.value_decisions set ended_at = now(), ended_by = v_me where client_id = c.id and id::text = ch ->> 'decision' and ended_at is null returning * into v_dec;
      if v_dec.id is null then raise exception 'This was already brought back' using errcode = '22023'; end if;
      if v_dec.kind = 'phone' then perform customer.phone_check_taken_back(c.id, v_dec.value, v_me); end if;
      perform customer.settle_decisions(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', v_dec.field_key, 'restored', v_dec.value));
    when 'segment' then
      v_value := nullif(ch ->> 'value', '');
      if v_value is not null and v_value not in ('buyer', 'lead') then raise exception 'Client or lead' using errcode = '22023'; end if;
      v_prev := c.segment;
      update customer.manual_corrections set active = false where client_id = c.id and kind = 'classification' and field_key = 'segment' and active;
      if v_value is not null then
        insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, source_value, reason, made_by, version)
        values (c.tenant_id, c.book, c.id, 'classification', 'segment', v_value, v_prev, case when c.last_purchase_at is not null then 'buyer' else 'lead' end, v_reason, v_me, v_version);
      end if;
      perform customer.refresh_client_stats(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'segment', 'from', v_prev, 'to', coalesce(v_value, 'billing decides')));
    when 'name' then
      v_value := customer.clean_name(ch ->> 'value');
      if v_value is null or customer.name_key(v_value) is null or length(v_value) > 120 then raise exception 'Write a name' using errcode = '22023'; end if;
      v_prev := c.primary_name;
      update customer.value_decisions set ended_at = now(), ended_by = v_me where client_id = c.id and kind = 'name' and decision = 'removed' and ended_at is null and customer.name_key(v_value) = any (keys);
      update customer.value_decisions set keys = array[customer.name_key(v_value)], value = v_value where client_id = c.id and kind = 'name' and decision = 'final' and ended_at is null;
      -- The name typed before this one is one of the others now, also when a sheet writes it again.
      update customer.client_names_every set source = 'manual' where client_id = c.id and source = 'person' and name_key <> customer.name_key(v_value);
      insert into customer.client_names_every (tenant_id, client_id, name, name_key, source, first_seen_at, last_seen_at, reviewed_by, reviewed_at)
      values (c.tenant_id, c.id, v_value, customer.name_key(v_value), 'person', clock_timestamp(), clock_timestamp(), v_me, now())
      on conflict (client_id, name_key) do update set name = excluded.name, source = 'person', last_seen_at = clock_timestamp(),
        reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at, tidy_name = null, tidy_review = null, tidy_removed = null;
      perform customer.settle_decisions(c.id);
      perform customer.refresh_primary_name(c.id);
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, active)
      values (c.tenant_id, c.book, c.id, 'name', 'name', v_value, v_prev, v_reason, v_me, v_version, false);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'from', v_prev, 'to', v_value));
    when 'remove_name' then
      v_value := customer.clean_name(ch ->> 'value');
      select array_agg(distinct k) into v_keys from customer.client_names n cross join lateral unnest(array[n.name_key, customer.name_key(n.tidy_name)]) k
       where n.client_id = c.id and k is not null and customer.name_key(v_value) in (n.name_key, customer.name_key(n.tidy_name));
      if v_keys is null then raise exception 'That name is no longer on this customer' using errcode = '22023'; end if;
      if not exists (select 1 from customer.client_names n where n.client_id = c.id and not array_remove(array[n.name_key, customer.name_key(n.tidy_name)], null) && v_keys) then
        raise exception 'Keep one name, or write the right one first' using errcode = '22023';
      end if;
      v_id := customer.decide(c.id, 'name', 'name', 'removed', v_value, v_keys, v_reason, v_me, v_version);
      perform customer.settle_decisions(c.id);
      perform customer.refresh_primary_name(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'removed', v_value));
    when 'final_name' then
      v_value := (select primary_name from customer.clients where id = c.id);
      if customer.name_key(v_value) is null then raise exception 'Write a name first' using errcode = '22023'; end if;
      select coalesce(array_agg(distinct k), array[customer.name_key(v_value)]) into v_keys from customer.client_names n cross join lateral unnest(array[n.name_key, customer.name_key(n.tidy_name)]) k
       where n.client_id = c.id and k is not null and customer.name_key(v_value) in (n.name_key, customer.name_key(n.tidy_name));
      v_id := customer.decide(c.id, 'name', 'name', 'final', v_value, v_keys, v_reason, v_me, v_version);
      perform customer.settle_decisions(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'final', v_value));
    when 'release_name' then
      update customer.value_decisions set ended_at = now(), ended_by = v_me where client_id = c.id and kind = 'name' and decision = 'final' and ended_at is null;
      if not found then raise exception 'The name is not confirmed' using errcode = '22023'; end if;
      perform customer.settle_decisions(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'released', true));
    when 'name_family' then
      -- A relative's name on this client's number: they become a client of their own in the same family (0438).
      if not public.has_permission('customers.edit_relationships') then raise exception 'Editing families is not allowed for you' using errcode = '42501'; end if;
      if customer.current_book() <> 'main' then raise exception 'Not available for this customer' using errcode = '22023'; end if;
      v_value := (select n.name from customer.client_names n where n.client_id = c.id and customer.name_key(ch ->> 'value') in (n.name_key, customer.name_key(n.tidy_name)) limit 1);
      if v_value is null then raise exception 'That name is no longer on this customer' using errcode = '22023'; end if;
      if not exists (select 1 from customer.client_names n where n.client_id = c.id and n.name_key is distinct from customer.name_key(v_value)) then
        raise exception 'Keep one name, or write the right one first' using errcode = '22023';
      end if;
      v_change := customer.identity_change_begin('split_name', 'client page', v_me, null, c.tenant_id);
      v_id := customer.split_shared_phone_name(c.id, v_value, v_me);
      perform customer.identity_change_end();
      v_found := v_found || jsonb_build_object('identity_changes', coalesce(v_found -> 'identity_changes', '[]') || to_jsonb(v_change));
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, active)
      values (c.tenant_id, c.book, c.id, 'name', 'name_family', (select k.client_code from customer.clients k where k.id = v_id), v_value, v_reason, v_me, v_version, false);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'family_member', v_value, 'client', v_id));
    when 'remove_phone' then
      v_phone := customer.normalize_phone(ch ->> 'phone');
      select kind into v_prev from customer.client_phones where client_id = c.id and phone = v_phone;
      if v_prev is null then raise exception 'This number is not one of the customer''s' using errcode = '22023'; end if;
      if v_prev = 'primary' then raise exception 'Choose another main number first' using errcode = '22023'; end if;
      v_id := customer.decide(c.id, 'phone', 'phone', 'removed', v_phone, array[v_phone], v_reason, v_me, v_version);
      -- The same as finding, on a call, that it is not theirs (0527).
      insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, verified_by, note) values (c.tenant_id, c.id, v_phone, 'wrong_number', '{}', 'employee', v_me, 'Removed on the client''s page');
      perform customer.refresh_clients_verification(array[c.id]);
      perform customer.settle_decisions(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'phone', 'removed', v_phone));
    when 'add_phone', 'primary_phone', 'phone_kind' then
      v_phone := customer.normalize_phone(ch ->> 'phone');
      if v_phone is null then raise exception 'Not a phone number: %', coalesce(ch ->> 'phone', '') using errcode = '22023'; end if;
      if ch ->> 'type' = 'add_phone' then
        if coalesce(ch ->> 'kind', 'secondary') not in ('secondary', 'billing', 'other') then raise exception 'Choose the kind of number' using errcode = '22023'; end if;
        select o.client_code into v_owner from customer.client_phones_every p join customer.clients o on o.id = p.client_id
         where p.tenant_id = c.tenant_id and p.phone = v_phone and p.franchise_group_id is not distinct from c.franchise_group_id and p.client_id <> c.id limit 1;
        if v_owner is not null then
          raise exception 'This number belongs to customer %. If they are the same person, merge them instead.', v_owner using errcode = '23505';
        end if;
        -- Typed again after it was removed: it is theirs after all.
        update customer.value_decisions set ended_at = now(), ended_by = v_me where client_id = c.id and kind = 'phone' and ended_at is null and v_phone = any (keys);
        if found then perform customer.phone_check_taken_back(c.id, v_phone, v_me); perform customer.settle_decisions(c.id); end if;
        insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at, franchise_group_id)
        values (c.tenant_id, c.id, v_phone, coalesce(ch ->> 'kind', 'secondary'), 'manual', clock_timestamp(), clock_timestamp(), c.franchise_group_id)
        on conflict do nothing;
        v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'phone', 'from', null, 'to', v_phone));
      else
        if not exists (select 1 from customer.client_phones where client_id = c.id and phone = v_phone) then raise exception 'This number is not one of the customer''s' using errcode = '22023'; end if;
        if ch ->> 'type' = 'primary_phone' then
          v_prev := (select phone from customer.client_phones where client_id = c.id and kind = 'primary');
          update customer.client_phones set kind = 'secondary' where client_id = c.id and kind = 'primary' and phone <> v_phone;
          update customer.client_phones set kind = 'primary' where client_id = c.id and phone = v_phone;
          v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'main_phone', 'from', v_prev, 'to', v_phone));
        else
          if coalesce(ch ->> 'kind', '') not in ('secondary', 'billing', 'other') then raise exception 'Choose the kind of number' using errcode = '22023'; end if;
          if exists (select 1 from customer.client_phones where client_id = c.id and phone = v_phone and kind = 'primary') then
            raise exception 'Choose another main number first' using errcode = '22023';
          end if;
          v_prev := (select kind from customer.client_phones where client_id = c.id and phone = v_phone);
          update customer.client_phones set kind = ch ->> 'kind' where client_id = c.id and phone = v_phone;
          v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'phone_kind', 'phone', v_phone, 'from', v_prev, 'to', ch ->> 'kind'));
        end if;
      end if;
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, active)
      values (c.tenant_id, c.book, c.id, 'phone', ch ->> 'type', v_phone || coalesce(' (' || (ch ->> 'kind') || ')', ''), v_prev, v_reason, v_me, v_version, false);
    else
      raise exception 'Unknown change %', coalesce(ch ->> 'type', '') using errcode = '22023';
    end case;
    v_done := v_done + 1;
  end loop;

  perform customer.refresh_client_answers(c.id);
  update customer.client_edit_versions set version = v_version where client_id = c.id;
  insert into customer.edit_saves (client_id, version, tenant_id, made_by, found) values (c.id, v_version, c.tenant_id, v_me, v_found);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (c.tenant_id, v_me, 'customer_profile_edited', 'customer', c.id, jsonb_build_object('changes', v_log, 'reason', v_reason, 'version', v_version));
  -- The search agrees with the page at once (0643).
  perform customer.search_index_now(c.id);
  return jsonb_build_object('client_code', c.client_code, 'version', v_version, 'saved', v_done);
end $function$;

/** Undo of one save: everything it touched is again as that save found it. */
create function public.customer_undo_save__unmasked(p_client_code text, p_saved integer, p_version integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c customer.clients; s customer.edit_saves; v_me uuid; v_version integer; v_keys text[]; v_key text; r jsonb; v_names boolean; v_phones boolean;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id) for update;
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  select version into v_version from customer.client_edit_versions where client_id = c.id for update;
  if p_version is distinct from v_version then
    raise exception 'Someone else saved changes to this customer. Reload the page to see them, then try again.' using errcode = 'PT409';
  end if;
  select * into s from customer.edit_saves where client_id = c.id and version = p_saved for update;
  if s.version is null or s.undone_at is not null then raise exception 'This was already undone' using errcode = '22023'; end if;
  v_names := (s.found ->> 'names')::boolean; v_phones := (s.found ->> 'phones')::boolean;
  if (v_names or v_phones) and not public.has_permission('customers.edit_identity') then raise exception 'Correcting names and numbers is not allowed for you' using errcode = '42501'; end if;
  v_keys := array(select jsonb_array_elements_text(s.found -> 'keys'));
  if exists (select 1 from customer.edit_saves x where x.client_id = c.id and x.version > s.version and x.undone_at is null
               and (array(select jsonb_array_elements_text(x.found -> 'keys')) && v_keys or (v_names and (x.found ->> 'names')::boolean) or (v_phones and (x.found ->> 'phones')::boolean))) then
    raise exception 'This was changed again since. Undo the later change first.' using errcode = '22023';
  end if;
  v_me := (select id from public.current_profile());
  for v_key in select jsonb_array_elements_text(coalesce(s.found -> 'identity_changes', '[]')) loop perform customer.reverse_identity_change(v_key::uuid, v_me); end loop;

  update customer.manual_corrections set active = false, reverted_by = v_me, reverted_at = now() where client_id = c.id and version = s.version and reverted_at is null;
  update customer.manual_corrections set active = false where client_id = c.id and active and kind in ('field', 'classification') and field_key = any (v_keys);
  update customer.manual_corrections set active = true where id in (select x::uuid from jsonb_array_elements_text(s.found -> 'corrections') x) and reverted_at is null;
  update customer.value_corrections set active = false where client_id = c.id and active and output_field in (select o from customer.edit_outputs(v_keys) o);
  update customer.value_corrections set active = true where id in (select x::uuid from jsonb_array_elements_text(s.found -> 'cleaned') x);
  for v_key in select d.value from customer.value_decisions d where d.client_id = c.id and d.kind = 'phone' and d.version = s.version and d.ended_at is null loop
    perform customer.phone_check_taken_back(c.id, v_key, v_me);
  end loop;
  update customer.value_decisions d set ended_at = now(), ended_by = v_me where d.client_id = c.id and d.ended_at is null and d.version = s.version;
  for r in select x from jsonb_array_elements(s.found -> 'decisions') x loop
    update customer.value_decisions set ended_at = null, ended_by = null, value = r ->> 'value', keys = array(select jsonb_array_elements_text(r -> 'keys')) where id = (r ->> 'id')::uuid;
  end loop;
  delete from customer.client_field_values_every where client_id = c.id and source = 'manual' and field_key = any (v_keys);
  insert into customer.client_field_values_every select * from jsonb_populate_recordset(null::customer.client_field_values_every, s.found -> 'manual') on conflict do nothing;
  if v_names then
    -- A name first typed in this save goes; the others are written as they were.
    delete from customer.client_names_every n where n.client_id = c.id and n.source = 'person' and n.reviewed_at = s.made_at
       and not exists (select 1 from jsonb_array_elements(s.found -> 'name_rows') x where (x ->> 'id')::uuid = n.id);
    update customer.client_names_every n set name = x.name, source = x.source, first_seen_at = x.first_seen_at, last_seen_at = x.last_seen_at, tidy_name = x.tidy_name, tidy_removed = x.tidy_removed,
           tidy_review = x.tidy_review, tidy_version = x.tidy_version, reviewed_by = x.reviewed_by, reviewed_at = x.reviewed_at
      from jsonb_populate_recordset(null::customer.client_names_every, s.found -> 'name_rows') x where n.id = x.id and n.client_id = c.id and (n.source is distinct from x.source or (n.reviewed_at = s.made_at and x.reviewed_at is distinct from n.reviewed_at));
  end if;
  if v_phones then
    delete from customer.client_phones_every p where p.client_id = c.id and p.source = 'manual' and p.first_seen_at >= s.made_at
       and not exists (select 1 from jsonb_array_elements(s.found -> 'phone_rows') x where (x ->> 'id')::uuid = p.id);
    update customer.client_phones_every p set kind = 'other' where p.client_id = c.id and p.kind = 'primary'
       and exists (select 1 from jsonb_array_elements(s.found -> 'phone_rows') x where (x ->> 'id')::uuid = p.id and x ->> 'kind' <> 'primary');
    update customer.client_phones_every p set kind = x ->> 'kind' from jsonb_array_elements(s.found -> 'phone_rows') x where p.id = (x ->> 'id')::uuid and p.client_id = c.id and p.kind <> x ->> 'kind';
  end if;
  perform customer.settle_decisions(c.id);
  foreach v_key in array v_keys loop
    if v_key = 'segment' then perform customer.refresh_client_stats(c.id); else perform customer.settle_field(c.id, v_key); end if;
  end loop;
  perform customer.refresh_primary_name(c.id);
  perform customer.refresh_client_answers(c.id);
  update customer.edit_saves set undone_at = now(), undone_by = v_me where client_id = c.id and version = s.version;
  update customer.client_edit_versions set version = v_version + 1 where client_id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
  values (c.tenant_id, v_me, 'customer_profile_edit_reverted', 'customer', c.id, jsonb_build_object('save', s.version, 'fields', to_jsonb(v_keys), 'names', v_names, 'numbers', v_phones));
  perform customer.search_index_now(c.id);
  return jsonb_build_object('client_code', c.client_code, 'version', v_version + 1);
end $$;

create or replace function public.customer_revert_edit__unmasked(p_correction_id uuid, p_version integer)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare m customer.manual_corrections; c customer.clients; v_me uuid; v_version integer; f customer.field_catalog; d customer.value_decisions;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  select * into m from customer.manual_corrections where id = p_correction_id and tenant_id = public.current_tenant_id() for update;
  if m.id is null then raise exception 'Correction not found' using errcode = 'P0002'; end if;
  select * into c from customer.clients where id = m.client_id and merged_into_client_id is null and customer.franchise_visible(franchise_group_id) for update;
  if c.id is null then raise exception 'Correction not found' using errcode = 'P0002'; end if;
  if m.decision_id is not null then select * into d from customer.value_decisions where id = m.decision_id and ended_at is null; end if;
  if not m.active or m.kind not in ('field', 'classification', 'removed', 'final') or (m.decision_id is not null and d.id is null) then raise exception 'This change is no longer in force' using errcode = '22023'; end if;
  if d.kind in ('name', 'phone') and not public.has_permission('customers.edit_identity') then raise exception 'Correcting names and numbers is not allowed for you' using errcode = '42501'; end if;
  insert into customer.client_edit_versions (client_id, version) values (c.id, 0) on conflict do nothing;
  select version into v_version from customer.client_edit_versions where client_id = c.id for update;
  if p_version is distinct from v_version then
    raise exception 'Someone else saved changes to this customer. Reload the page to see them, then try again.' using errcode = 'PT409';
  end if;
  v_me := (select id from public.current_profile());
  update customer.manual_corrections set active = false, reverted_by = v_me, reverted_at = now() where id = m.id;
  if d.id is not null then
    update customer.value_decisions set ended_at = now(), ended_by = v_me where id = d.id;
    if d.kind = 'phone' then perform customer.phone_check_taken_back(c.id, d.value, v_me); end if;
    perform customer.settle_decisions(c.id);
    if d.kind = 'name' then perform customer.refresh_primary_name(c.id); end if;
  elsif m.kind = 'field' then
    delete from customer.client_field_values_every where client_id = c.id and field_key = m.field_key and source = 'manual';
    select * into f from customer.field_catalog where key = m.field_key;
    if (f.policy is not null and f.policy <> 'none') or m.field_key = 'locality' then
      update customer.value_corrections set active = false where client_id = c.id and output_field = coalesce(f.output_field, f.key) and active;
    end if;
    -- With no value left the column is emptied; otherwise the next value takes over.
    perform customer.settle_field(c.id, m.field_key);
  else
    perform customer.refresh_client_stats(c.id);
  end if;
  perform customer.refresh_client_answers(c.id);
  update customer.client_edit_versions set version = v_version + 1 where client_id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
  values (c.tenant_id, v_me, 'customer_profile_edit_reverted', 'customer', c.id, jsonb_build_object('field', m.field_key, 'kind', m.kind, 'value', coalesce(m.value, m.previous_value), 'cleared', m.cleared));
  perform customer.search_index_now(c.id);
  return jsonb_build_object('client_code', c.client_code, 'version', v_version + 1);
end $function$;

select pg_temp.edit(array['public.customer_edit_history__unmasked'], 'when ''phone_kind'' then ''Kind of number'' else', 'when ''phone_kind'' then ''Kind of number'' when ''phone'' then ''Number'' when ''name_family'' then ''Family member'' else');
select pg_temp.edit(array['public.customer_edit_history__unmasked'], '''in_force'', m\.active,', '''in_force'', m.active and (m.decision_id is null or exists (select 1 from customer.value_decisions d where d.id = m.decision_id and d.ended_at is null)),');
select pg_temp.edit(array['public.customer_edit_history__unmasked'], '''can_undo'', m\.active and m\.kind in \(''field'', ''classification''\)',
  '''can_undo'', m.active and (m.kind in (''field'', ''classification'') or exists (select 1 from customer.value_decisions d where d.id = m.decision_id and d.ended_at is null and (d.kind = ''field'' or public.has_permission(''customers.edit_identity''))))');

-- The list for a city offers its areas too, and an area has a list.
select pg_temp.edit(array['public.customer_edit_values__unmasked'], 'where key = p_field and policy <> ''none'';', 'where key = case when p_field = ''locality'' then ''city'' else p_field end and policy <> ''none'';');
select pg_temp.edit(array['public.customer_edit_values__unmasked'], 'v\.kind = case f\.key when ''district'' then ''district'' else coalesce\(f\.output_field, f\.key\) end', 'v.kind = any (case when p_field = ''locality'' then array[''locality''] when f.key = ''city'' then array[''city'', ''locality''] else array[coalesce(f.output_field, f.key)] end)');
select pg_temp.edit(array['public.customer_edit_values__unmasked'], '''label'', v\.label,', '''label'', v.label, ''kind'', v.kind,');

create function public.customer_place_levels__unmasked(p_code text, p_pincode text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  return customer.place_levels(p_code, p_pincode);
end $$;

-- ---------------------------------------------------------------- what the page shows of it
/** Everything hidden on a client and every confirmed field, with who, when and why. */
create function customer.client_decisions(p_client uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with off as (select coalesce(array_agg(key), '{}') as keys from customer.field_catalog where sensitive and not public.has_permission('customers.view_sensitive')),
  d as (select x.*, (select p.employee_name from public.user_profiles p where p.id = x.made_by) as by from customer.value_decisions x, off where x.client_id = p_client and x.ended_at is null and not x.field_key = any (off.keys))
  select jsonb_build_object(
    'version', customer.edit_version(p_client),
    'final', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'field_key', d.field_key, 'value', d.value, 'by', d.by, 'at', d.made_at, 'reason', d.reason) order by d.field_key), '[]') from d where d.decision = 'final'),
    'hidden', (select coalesce(jsonb_agg(h.j order by h.label, h.at desc), '[]') from (
      select coalesce(f.label, initcap(replace(v.field_key, '_', ' '))) as label, v.observed_at as at,
             jsonb_build_object('decision', d.id, 'kind', 'field', 'field_key', v.field_key, 'label', coalesce(f.label, initcap(replace(v.field_key, '_', ' '))), 'value', v.value, 'source_label', coalesce(v.origin, s.label),
               'observed_at', v.observed_at, 'how', d.decision, 'by', d.by, 'at', d.made_at, 'reason', d.reason, 'arrived_later', v.created_at > d.made_at) as j
        from customer.client_field_values_every v join d on d.id = v.hidden_by join customer.sources s on s.source = v.source left join customer.field_catalog f on f.key = v.field_key where v.client_id = p_client and v.source <> 'std_derived'
      union all
      select 'Name', n.last_seen_at, jsonb_build_object('decision', d.id, 'kind', 'name', 'field_key', 'name', 'label', 'Name', 'value', n.name, 'source_label', coalesce(s.label, n.source), 'observed_at', n.last_seen_at,
               'how', d.decision, 'by', d.by, 'at', d.made_at, 'reason', d.reason, 'arrived_later', n.first_seen_at > d.made_at)
        from customer.client_names_every n join d on d.id = n.hidden_by left join customer.sources s on s.source = n.source where n.client_id = p_client
      union all
      select 'Number', p.last_seen_at, jsonb_build_object('decision', d.id, 'kind', 'phone', 'field_key', 'phone', 'label', 'Number', 'value', p.phone, 'source_label', coalesce(s.label, p.source), 'observed_at', p.first_seen_at,
               'how', d.decision, 'by', d.by, 'at', d.made_at, 'reason', d.reason, 'arrived_later', false)
        from customer.client_phones_every p join d on d.id = p.hidden_by left join customer.sources s on s.source = p.source where p.client_id = p_client) h));
$$;
select pg_temp.edit(array['public.customer_get_client_page__unmasked'], '  return customer\.strip_sensitive\(r\);', E'  -- 0649: what a person removed or confirmed.\n  r := r || jsonb_build_object(''decisions'', customer.client_decisions((r #>> ''{client,id}'')::uuid));\n  return customer.strip_sensitive(r);');
-- An email removed here is not shown as an ID either.
select pg_temp.edit(array['public.customer_get_profile_all'], 'from customer\.client_identifiers i where i\.client_id = v_client\.id\)', 'from customer.client_identifiers i where i.client_id = v_client.id and (i.id_type <> ''email'' or customer.field_hidden_by(v_client.id, ''email'', i.value, i.source) is null))');
select pg_temp.edit(array['public.customer_edit_form__unmasked'], 'coalesce\(c\.std_values ->> e\.output_field,', 'coalesce(customer.std_text(c.std_values -> e.output_field),');

-- ---------------------------------------------------------------- the usual wrappers for the two new entries (0557, 0558)
create function public.customer_undo_save(p_client_code text, p_saved integer, p_version integer) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_undo_save');
    v_result := public.customer_undo_save__unmasked($1, $2, $3);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_undo_save', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$1]::text[]));
end $function$;
create function public.customer_place_levels(p_code text, p_pincode text) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_place_levels');
    v_result := public.customer_place_levels__unmasked($1, $2);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_place_levels', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$2]::text[]));
end $function$;
revoke all on function public.customer_undo_save__unmasked(text, integer, integer), public.customer_undo_save(text, integer, integer), public.customer_place_levels__unmasked(text, text), public.customer_place_levels(text, text) from public, anon, authenticated;
grant execute on function public.customer_undo_save(text, integer, integer), public.customer_place_levels(text, text) to authenticated;
do $grants$
declare r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'customer' and p.proname in ('value_keys', 'value_parts', 'field_hidden_by', 'name_hidden_by', 'mark_hidden', 'settle_field', 'settle_decisions', 'merge_decisions', 'follow_correction', 'journal_view',
              'edit_found', 'edit_outputs', 'decide', 'place_levels', 'kept_keys', 'std_text', 'phone_check_taken_back', 'client_decisions') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
  end loop;
end $grants$;
