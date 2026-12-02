-- 0487: Rules know the staff names from Users, and close the gaps the first full preview showed.
--
-- Owner, 2026-12-02: "go to the users section in my app. and from there take
-- all the names of the people from the salesperson and the crm department and
-- all these names should also be matched and also preferably kept as a rule ...
-- or else we would be spending a lot on ai." Salesperson had 196 decisions by
-- the AI and none by rules; "Mitu" (594 customers), "KARISHMA", "KAMYA" ... were
-- left for the AI.
--
-- 1. Staff names: everyone in a Sales or CRM department in Users (people who
--    left too: old rows carry their names) becomes a known spelling of
--    Salesperson and "Do not contact, noted by": the full name, and the first
--    name when only one of them has it (taken away again, with any rule made
--    from it, when a second person gets the same first name). An existing value of the same full
--    name, or the same unique first name, gains the spellings (no new value);
--    otherwise the person's Users name becomes a new value. A spelling already
--    meaning something else is never given a second meaning. Users stays in
--    sync: adding or renaming someone, or moving them to Sales or CRM, updates
--    the spellings at once, and the rule pass looks again at what it could
--    not do (a list that learned new spellings is looked at again, 0482).
-- 2. Rule engine version 2 (every spelling is looked at again):
--    - a number stuck to a word is split ("2COLD COFFEE", "1IDLI CHILLI"), and
--      "QTY 4" / "QTY:4" is a quantity;
--    - a quantity alone is never a value ("1" in How they came stays for a
--      person or the AI; it was read as "Quantity 1");
--    - a list value whose name holds a comma ("Tea,Coffee") is never used by
--      rules (it is a mistake in the list, as for the AI since 0468);
--    - Snack and Beverage fill each other ("Tea" written as a snack), also for
--      a single word;
--    - a City written as the name of an India Post district we hold (0465)
--      that is no city or area yet ("Vellore", "Dhule", "Sambalpur") becomes
--      that town under its district.

-- ---------------------------------------------------------------------------
-- 1. Staff names from Users
-- ---------------------------------------------------------------------------
create function customer.staff_name_domains() returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct f.ref_domain), '{}') from customer.field_catalog f
   where f.key in ('salesperson', 'do_not_contact_noted_by') and f.policy <> 'none' and f.ref_domain is not null;
$$;

-- Sales and CRM people of a tenant: their name, and their first name when no one else there has it.
create function customer.staff_names(p_tenant uuid) returns table (profile_id uuid, full_name text, first_name text)
language sql stable set search_path = '' as $$
  with staff as (
    select p.id, customer.clean_name(p.employee_name) as name
      from public.user_profiles p join public.departments d on d.id = p.department_id
     where p.tenant_id = p_tenant and (d.name ~* '(sales|crm)') and customer.std_key(p.employee_name) is not null),
  firsts as (select split_part(customer.std_key(name), ' ', 1) as first, count(*) as n from staff group by 1)
  select s.id, s.name,
         case when (select n from firsts where first = split_part(customer.std_key(s.name), ' ', 1)) = 1
                   and length(split_part(customer.std_key(s.name), ' ', 1)) >= 3
              then initcap(split_part(customer.std_key(s.name), ' ', 1)) end
    from staff s;
$$;

create function customer.sync_staff_names(p_tenant uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; d text; v_id uuid; n integer := 0; v_key text; v_shared text[]; v_field text;
begin
  -- First names two Sales or CRM people now share: their first-name spelling (kind 'other', made here) goes,
  -- and any rule the rules made from it ends, so its customers are read again.
  select coalesce(array_agg(k), '{}') into v_shared from (
    select split_part(customer.std_key(p.employee_name), ' ', 1) as k
      from public.user_profiles p join public.departments dp on dp.id = p.department_id
     where p.tenant_id = p_tenant and dp.name ~* '(sales|crm)' and customer.std_key(p.employee_name) is not null
     group by 1 having count(*) > 1) x;
  if cardinality(v_shared) > 0 then
    delete from customer.ref_aliases where domain = any (customer.staff_name_domains()) and kind = 'other' and alias_key = any (v_shared);
    for v_field, v_key in update customer.std_rules set status = 'inactive', ended_at = now()
                           where status = 'approved' and proposed_by = 'rule' and input_key = any (v_shared)
                             and field_key in (select key from customer.field_catalog where ref_domain = any (customer.staff_name_domains()))
                           returning field_key, input_key loop
      perform customer.enqueue_std_job(v_field, v_key, 'rule', null);
    end loop;
  end if;
  foreach d in array customer.staff_name_domains() loop
    for r in select * from customer.staff_names(p_tenant) loop
      v_id := customer.std_seed_find(d, r.full_name);
      if v_id is null and r.first_name is not null then
        -- An existing value named by the unique first name ("Tehreen" for "Tehreen Khan").
        v_id := customer.std_seed_find(d, r.first_name);
      end if;
      if v_id is null then
        v_id := customer.std_seed(d, r.full_name, '{}');
      end if;
      continue when v_id is null;
      foreach v_key in array array_remove(array[r.full_name, r.first_name], null) loop
        if not exists (select 1 from customer.ref_aliases where domain = d and alias_key = customer.std_key(v_key)) then
          -- A first name is kind 'other': it is taken away again if a second person gets the same first name.
          insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
          values (v_id, d, v_key, customer.std_key(v_key), case when v_key = r.first_name then 'other' else 'spelling' end) on conflict do nothing;
          n := n + 1;
        end if;
      end loop;
      update customer.ref_values set external_code = coalesce(external_code, 'user:' || r.profile_id::text) where id = v_id;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function customer.staff_name_domains(), customer.staff_names(uuid), customer.sync_staff_names(uuid) from public, anon, authenticated;

create function customer.on_user_staff_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform customer.sync_staff_names(new.tenant_id);
  return null;
end $$;
create trigger user_profiles_customer_staff_names after insert or update of employee_name, department_id on public.user_profiles
  for each row execute function customer.on_user_staff_name();

create function customer.on_department_staff_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform customer.sync_staff_names(new.tenant_id);
  return null;
end $$;
create trigger departments_customer_staff_names after insert or update of name on public.departments
  for each row execute function customer.on_department_staff_name();

do $$
declare t uuid;
begin
  for t in select distinct tenant_id from public.user_profiles loop perform customer.sync_staff_names(t); end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Rule engine version 2
-- ---------------------------------------------------------------------------
create or replace function customer.std_engine_version() returns integer language sql immutable as $$ select 2 $$;

insert into customer.std_cross_fields
select s, t from (values ('snack', 'beverage'), ('beverage', 'snack')) x(s, t)
 where exists (select 1 from customer.field_catalog where key = s and policy <> 'none')
   and exists (select 1 from customer.field_catalog where key = t and policy <> 'none')
on conflict do nothing;

-- Values named by a phrase; a value whose name holds a comma is a mistake in the list and is never used.
create or replace function customer.std_phrase_values(p_domain text, p_phrase text) returns uuid[]
language sql stable set search_path = '' as $$
  with exact as (select array(select x from unnest(customer.ref_lookup(p_domain, p_phrase)) x
                               where (select label from customer.ref_values where id = x) !~ ',') as ids),
  plural as (select array(select x from unnest(customer.ref_lookup(p_domain, regexp_replace(p_phrase, 's$', ''))) x
                           where p_phrase ~ '[a-z]{3,}s$' and (select label from customer.ref_values where id = x) !~ ',') as ids)
  select case when cardinality(exact.ids) > 0 then exact.ids else plural.ids end from exact, plural;
$$;

do $$
declare body text; v_old text; v_new text;
begin
  body := replace(pg_get_functiondef('customer.std_engine_eval(text,text)'::regprocedure), E'\r', '');

  -- Numbers stuck to words, and "qty 4".
  v_old := $o$  v_out := coalesce(f.output_field, f.key);$o$;
  v_new := $n$  v_out := coalesce(f.output_field, f.key);
  -- Version 2: "2cold coffee" -> "2 cold coffee"; "apple qty 4" -> "apple 4".
  v_key := customer.clean_name(regexp_replace(regexp_replace(v_key, '\m([0-9]{1,2})([a-z]{2,})', '\1 \2', 'g'), '\m(qty|qnty|quantity)\s*([0-9]{1,2})\M', '\2', 'g'));$n$;
  if position(v_old in body) = 0 then raise exception '0487: engine (start) has changed'; end if;
  body := replace(body, v_old, v_new);

  -- A quantity alone is not a value.
  v_old := $o$        select coalesce(jsonb_agg(distinct x), '[]') into v_outputs from jsonb_array_elements(v_outputs) x;$o$;
  v_new := $n$        select coalesce(jsonb_agg(distinct x), '[]') into v_outputs from jsonb_array_elements(v_outputs) x;
        if jsonb_array_length(v_outputs) = 0 then
          return jsonb_build_object('outcome', 'ai', 'method', 'none', 'evidence', jsonb_build_object('rule', 'no_value_only_a_quantity'));
        end if;$n$;
  if position(v_old in body) = 0 then raise exception '0487: engine (quantity) has changed'; end if;
  body := replace(body, v_old, v_new);

  -- One word that belongs to a paired field ("Tea" written as a snack).
  v_old := $o$    if v_found and (v_n > 1 or v_qty is not null) then$o$;
  v_new := $n$    if v_found and (v_n > 1 or v_qty is not null or v_cross) then$n$;
  if position(v_old in body) = 0 then raise exception '0487: engine (one word) has changed'; end if;
  body := replace(body, v_old, v_new);

  -- A City written as the name of a district: that town under its district.
  v_old := $o$  -- d. A careful spelling match: one clear winner, same number of words, same first letter.$o$;
  v_new := $n$  -- Version 2: a City written as the name of an India Post district (0465) that is no city or area yet.
  if v_out = 'city' and f.policy = 'place' then
    select coalesce(array_agg(v.id), '{}') into v_ids from customer.ref_values v
     where v.domain = 'place' and v.kind = 'district' and v.active and customer.std_key(v.label) = v_key;
    if cardinality(v_ids) = 1 and length(v_compact) >= 4 then
      return jsonb_build_object('outcome', 'resolved', 'method', 'district_town',
        'outputs', jsonb_build_array(jsonb_build_object('field', 'city', 'create', jsonb_build_object(
          'domain', 'place', 'label', (select label from customer.ref_values where id = v_ids[1]), 'kind', 'city', 'parent', customer.ref_code(v_ids[1])))),
        'evidence', jsonb_build_object('rule', 'city_named_like_its_district', 'matched', customer.ref_brief(v_ids[1])));
    end if;
  end if;

$n$ || v_old;
  if position(v_old in body) = 0 then raise exception '0487: engine (spelling) has changed'; end if;
  body := replace(body, v_old, v_new);
  execute body;
end $$;
