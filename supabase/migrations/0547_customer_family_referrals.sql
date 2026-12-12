-- 0547: family and referrals with evidence (owner 2026-12-12, Customer 360 brief part D).
--
-- A customer's page shows, for the family and for referrals, what the data actually holds and why:
--   * family members with how each is linked and the evidence (the sheet, row and column, a Family ID
--     on a sheet, a person's decision); "Original source evidence is not available." when none is found;
--   * counts: everyone in the family, the others, confirmed by a person, imported from sheets, possible;
--   * possible members that are not in the family (same sheet Family ID in another family, a number in
--     this customer's family columns, a Review duplicates "family" case), each with why;
--   * why a Family ID search and the page can disagree (who carries the ID, where they are now);
--   * who referred the customer and whom they referred, from every route, each person once, with evidence.
-- People with "Edit family and referrals" add a customer to the family, take a member out, confirm a
-- member, set or clear the referrer, and undo any of it. A person's decision stays: sheets read again
-- never put a removed member back nor change a referrer a person set or cleared.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.edit_relationships', 'action', null, '{super_admin,admin}', 1415);
-- permission-catalog:end

-- 1. What people decided ----------------------------------------------------------------------
create table customer.relationship_edits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  client_id uuid not null,
  kind text not null check (kind in ('family_add', 'family_remove', 'family_confirm', 'referrer_set', 'referrer_clear')),
  household_id uuid,
  other_client_id uuid,
  reason text check (length(reason) <= 500),
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  change_id uuid,
  undone_at timestamptz,
  undone_by uuid references public.user_profiles(id)
);
create index relationship_edits_client_idx on customer.relationship_edits (client_id) where undone_at is null;
create index relationship_edits_change_idx on customer.relationship_edits (change_id);
create index relationship_edits_other_idx on customer.relationship_edits (other_client_id) where undone_at is null;
-- Family cases of a customer in Review duplicates, from either side.
create index identity_review_family_a_idx on customer.identity_review_all (client_a) where decision = 'family' or rule_proposal = 'family';
create index identity_review_family_b_idx on customer.identity_review_all (client_b) where decision = 'family' or rule_proposal = 'family';
alter table customer.relationship_edits enable row level security;
revoke all on customer.relationship_edits from public, anon, authenticated;
comment on table customer.relationship_edits is 'Migration 0547: family and referral decisions made on a customer page; they hold against later sheet imports.';

-- Whether a person took p_client out of a family that p_household now holds (or holds the customer
-- they were taken away from): such a move is not made by imports.
create function customer.family_blocked(p_client uuid, p_household uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from customer.relationship_edits e
     where e.kind = 'family_remove' and e.undone_at is null
       and ((e.client_id = p_client and (e.household_id = p_household
              or exists (select 1 from customer.clients_all m where m.household_id = p_household and m.id = e.other_client_id)))
         or (e.other_client_id = p_client
              and exists (select 1 from customer.clients_all m where m.household_id = p_household and m.id = e.client_id))))
$$;

-- A removed member is not put back, and a referrer a person set or cleared is not changed, by anything
-- but a person's edit on the page (the setting customer.relationship_edit is on only there).
create function customer.keep_relationship_decisions() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('customer.relationship_edit', true), '') = 'on' then return new; end if;
  if new.household_id is distinct from old.household_id and customer.family_blocked(new.id, new.household_id) then
    new.household_id := old.household_id;
  end if;
  if new.referred_by_client_id is distinct from old.referred_by_client_id and exists (
       select 1 from customer.relationship_edits e
        where e.client_id = new.id and e.kind in ('referrer_set', 'referrer_clear') and e.undone_at is null) then
    new.referred_by_client_id := old.referred_by_client_id;
  end if;
  return new;
end $$;
create trigger keep_relationship_decisions before update of household_id, referred_by_client_id on customer.clients_all
  for each row execute function customer.keep_relationship_decisions();

-- join_household (sheet Family IDs) leaves a member a person removed where they are.
do $patch$
declare body text; n integer;
  old_text constant text := 'if v_old = p_household_id then return true; end if;';
  new_text constant text := 'if v_old = p_household_id then return true; end if;
  if customer.family_blocked(p_client_id, p_household_id) then return false; end if;';
begin
  body := replace(pg_get_functiondef('customer.join_household(uuid,uuid)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0547: expected 1 match in join_household, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

-- 2. Evidence ---------------------------------------------------------------------------------------
create function customer.rel_phones(p_client_id uuid) returns text[]
language sql stable security definer set search_path = ''
as $$ select coalesce(array_agg(p.phone), '{}') from customer.client_phones p where p.client_id = p_client_id $$;

-- Sheet rows of p_rows_of whose column of the given kind holds the target's number (or, for a person
-- with no number, their name): source, row, column, date. At most three.
create function customer.rel_row_evidence(p_rows_of uuid, p_target uuid, p_kind text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with t as (select customer.rel_phones(p_target) as phones,
                    (select customer.name_key(c.primary_name) from customer.clients_all c where c.id = p_target) as name_key,
                    case p_kind when 'family' then '(spouse|wife|husband|family|relative|relation|son|daughter|father|mother|brother|sister|member)'
                                else '(referr|refer|reference|refered|giver)' end as pattern)
  select coalesce(jsonb_agg(x order by x ->> 'at' desc), '[]') from (
    select distinct on (r.id) jsonb_build_object('type', 'sheet', 'source', coalesce(s.label, r.source), 'row', r.sheet_row, 'column', e.key,
                                                 'at', r.received_at) as x
      from customer.ingest_rows r
      left join customer.sources s on s.source = r.source
      cross join t
      cross join lateral jsonb_each_text(case when jsonb_typeof(r.payload) = 'object' then r.payload else '{}' end) e
     where r.client_id = p_rows_of and r.removed_at is null and e.key ~* t.pattern and btrim(e.value) <> ''
       and (customer.normalize_phone(e.value) = any (t.phones)
            or (cardinality(t.phones) = 0 and t.name_key <> '' and customer.name_key(e.value) = t.name_key))
     order by r.id
     limit 3) z;
$$;

-- How a member of the family is linked, from everything that links them to another member.
create function customer.family_member_evidence(p_member uuid, p_household uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare ev jsonb := '[]'; o record; v_confirmed boolean := false; e record; c customer.clients_all;
begin
  select * into c from customer.clients_all where id = p_member;
  for e in select x.* from customer.relationship_edits x
            where x.client_id = p_member and x.household_id = p_household and x.kind in ('family_add', 'family_confirm') and x.undone_at is null
            order by x.made_at desc limit 1 loop
    v_confirmed := true;
    ev := ev || jsonb_build_array(jsonb_build_object('type', 'person', 'what', case e.kind when 'family_add' then 'Added to the family' else 'Confirmed in the family' end,
            'by', (select p.employee_name from public.user_profiles p where p.id = e.made_by), 'at', e.made_at, 'reason', e.reason));
  end loop;
  -- A decision in Review duplicates.
  for e in select x.* from customer.identity_review x
            where x.decision = 'family' and (x.client_a = p_member or x.client_b = p_member)
              and exists (select 1 from customer.clients m where m.household_id = p_household and m.id <> p_member
                           and m.id in (x.client_a, x.client_b))
            limit 1 loop
    v_confirmed := true;
    ev := ev || jsonb_build_array(jsonb_build_object('type', 'person', 'what', 'Decided "Family on one number" in Review duplicates',
            'by', (select p.employee_name from public.user_profiles p where p.id = e.resolved_by), 'at', e.resolved_at));
  end loop;
  -- Split off a shared number by a person.
  for e in select x.* from customer.phone_name_routes x where x.client_id = p_member limit 1 loop
    v_confirmed := true;
    ev := ev || jsonb_build_array(jsonb_build_object('type', 'person', 'what', 'Split off a shared number in Review duplicates',
            'by', (select p.employee_name from public.user_profiles p where p.id = e.created_by), 'at', e.created_at));
  end loop;
  -- A Family ID on a sheet shared with another member.
  for o in select i.value, min(i.source) as source, min(i.first_seen_at) as at
             from customer.client_identifiers i
            where i.client_id = p_member and i.id_type = 'sheet_family_id'
              and exists (select 1 from customer.client_identifiers j join customer.clients m on m.id = j.client_id
                           where j.id_type = 'sheet_family_id' and j.value = i.value and m.household_id = p_household and m.id <> p_member)
            group by i.value limit 3 loop
    ev := ev || jsonb_build_array(jsonb_build_object('type', 'family_id', 'what', 'Same Family ID on a sheet', 'code', o.value,
            'source', coalesce((select s.label from customer.sources s where s.source = o.source), o.source), 'at', o.at));
  end loop;
  -- Family columns of a sheet row: this member's number or name on another member's row, or the reverse.
  for o in select m.id from customer.clients m where m.household_id = p_household and m.id <> p_member and m.merged_into_client_id is null limit 50 loop
    ev := ev || customer.rel_row_evidence(o.id, p_member, 'family') || customer.rel_row_evidence(p_member, o.id, 'family');
    exit when jsonb_array_length(ev) >= 6;
  end loop;
  -- Created from a family column, with no number of its own.
  if jsonb_array_length(ev) = 0 and cardinality(customer.rel_phones(p_member)) = 0 and c.first_source is not null then
    ev := ev || jsonb_build_array(jsonb_build_object('type', 'created', 'what', 'Created from the family columns of a sheet (no number of their own)',
            'source', coalesce((select s.label from customer.sources s where s.source = c.first_source), c.first_source), 'at', c.first_seen_at));
  end if;
  return jsonb_build_object('status', case when v_confirmed then 'confirmed' else 'imported' end, 'evidence', ev);
end $$;

-- 3. The page's view of family and referrals ------------------------------------------------------
create function public.customer_relationships(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c customer.clients; h customer.households; v_members jsonb; v_possible jsonb; v_ids jsonb; v_in jsonb; v_out jsonb;
  v_hidden integer;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if c.merged_into_client_id is not null then select * into c from customer.clients where id = c.merged_into_client_id; end if;
  select * into h from customer.households where id = c.household_id;

  -- Members: active, not merged.
  select coalesce(jsonb_agg(jsonb_build_object(
           'client_code', m.client_code, 'name', m.primary_name, 'self', m.id = c.id, 'main', m.id = h.main_client_id,
           'phone', (select p.phone from customer.client_phones p where p.client_id = m.id order by p.kind = 'primary' desc limit 1),
           'segment', m.segment)
           || case when m.id = c.id then jsonb_build_object('status', 'self', 'evidence', '[]'::jsonb) else customer.family_member_evidence(m.id, h.id) end
           order by m.id <> c.id, m.first_seen_at), '[]')
    into v_members
    from (select * from customer.clients m where m.household_id = c.household_id and m.merged_into_client_id is null and m.archived_at is null
           order by m.id = c.id desc, m.first_seen_at limit 200) m;
  select count(*) into v_hidden from customer.clients m
   where m.household_id = c.household_id and m.merged_into_client_id is null and m.archived_at is not null;

  -- Possible members: linked by the data but in another family.
  with fam as (select m.id from customer.clients m where m.household_id = c.household_id),
  cand as (
    select j.client_id as id, jsonb_build_object('type', 'family_id', 'what', 'Same Family ID on a sheet, in another family', 'code', j.value) as why
      from customer.client_identifiers i
      join customer.client_identifiers j on j.tenant_id = i.tenant_id and j.id_type = 'sheet_family_id' and j.value = i.value and j.client_id <> i.client_id
     where i.client_id in (select id from fam) and i.id_type = 'sheet_family_id'
    union all
    select p.client_id, jsonb_build_object('type', 'sheet', 'what', 'Their number is in a family column of this customer''s sheet row', 'source', coalesce(s.label, r.source), 'row', r.sheet_row, 'column', e.key)
      from customer.ingest_rows r
      left join customer.sources s on s.source = r.source
      cross join lateral jsonb_each_text(case when jsonb_typeof(r.payload) = 'object' then r.payload else '{}' end) e
      join customer.client_phones p on p.tenant_id = r.tenant_id and p.franchise_group_id is not distinct from c.franchise_group_id and p.phone = customer.normalize_phone(e.value)
     where r.client_id = c.id and r.removed_at is null
       and e.key ~* '(spouse|wife|husband|family|relative|relation|son|daughter|father|mother|brother|sister|member)'
    union all
    select case when x.client_a = c.id then x.client_b else x.client_a end,
           jsonb_build_object('type', 'review', 'what', case when x.decision = 'family' then 'Decided "Family on one number" in Review duplicates' else 'Review duplicates suggests "Family on one number"' end, 'rule', x.rule)
      from customer.identity_review x
     where (x.client_a = c.id or x.client_b = c.id) and (x.decision = 'family' or (x.decision is null and x.rule_proposal = 'family'))
  )
  select coalesce(jsonb_agg(jsonb_build_object('client_code', o.client_code, 'name', o.primary_name,
           'household_code', (select hh.household_code from customer.households hh where hh.id = o.household_id),
           'family_size', (select count(*) from customer.clients z where z.household_id = o.household_id and z.merged_into_client_id is null and z.archived_at is null),
           'why', w.why) order by o.primary_name), '[]')
    into v_possible
    from (select cand.id, jsonb_agg(distinct cand.why) as why from cand group by cand.id) w
    join customer.clients o on o.id = customer.current_client(w.id)
   where o.household_id is distinct from c.household_id and o.merged_into_client_id is null and o.archived_at is null and o.id <> c.id
     and o.franchise_group_id is not distinct from c.franchise_group_id
     and not customer.family_blocked(o.id, c.household_id);

  -- Why a Family ID search and this page can disagree.
  select coalesce(jsonb_agg(jsonb_build_object('code', z.value, 'customers', z.total, 'in_this_family', z.here,
           'in_other_families', z.elsewhere, 'merged_or_archived', z.gone) order by z.value), '[]')
    into v_ids
    from (select i.value,
                 count(distinct j.client_id) as total,
                 count(distinct j.client_id) filter (where m.household_id = c.household_id and m.merged_into_client_id is null and m.archived_at is null) as here,
                 count(distinct j.client_id) filter (where m.household_id <> c.household_id and m.merged_into_client_id is null and m.archived_at is null) as elsewhere,
                 count(distinct j.client_id) filter (where m.merged_into_client_id is not null or m.archived_at is not null) as gone
            from customer.client_identifiers i
            join customer.client_identifiers j on j.tenant_id = i.tenant_id and j.id_type = 'sheet_family_id' and j.value = i.value
            join customer.clients_all m on m.id = j.client_id
           where i.client_id = c.id and i.id_type = 'sheet_family_id'
           group by i.value) z;

  -- Who referred this customer: the referrer now, then every other route, each person once.
  with g as (
    select c.referred_by_client_id as giver, null::text as captured, 0 as pri, null::jsonb as ev where c.referred_by_client_id is not null
    union all
    select r.giver_client_id, r.giver_name_captured, 1,
           jsonb_build_object('type', 'form', 'what', 'Referral form in the app', 'by', coalesce(r.crm_name, r.salesperson_name), 'at', r.created_at)
      from customer.referrals r where r.referral_client_id = c.id
  ), k as (
    select coalesce(customer.current_client(g.giver)::text, 'name:' || customer.name_key(g.captured)) as key,
           customer.current_client(g.giver) as giver, max(g.captured) as captured,
           jsonb_agg(g.ev) filter (where g.ev is not null) as ev, min(g.pri) as pri
      from g where g.giver is not null or nullif(btrim(g.captured), '') is not null
     group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'client_code', o.client_code, 'name', coalesce(o.primary_name, k.captured), 'current', k.giver is not distinct from c.referred_by_client_id and k.giver is not null,
           'evidence', coalesce(k.ev, '[]') || case when k.giver is null then '[]'::jsonb else customer.rel_row_evidence(c.id, k.giver, 'referral') end
                       || coalesce((select jsonb_agg(jsonb_build_object('type', 'person', 'what', 'Set as the referrer', 'at', e.made_at, 'reason', e.reason,
                                                     'by', (select p.employee_name from public.user_profiles p where p.id = e.made_by)))
                                      from customer.relationship_edits e where e.client_id = c.id and e.kind = 'referrer_set' and e.other_client_id = k.giver and e.undone_at is null), '[]'))
           order by k.pri), '[]')
    into v_in
    from k left join customer.clients o on o.id = k.giver;

  -- Whom this customer referred, each person once.
  with g as (
    select x.id as who, null::text as captured, null::text as phone, null::jsonb as ev
      from customer.clients x where x.referred_by_client_id = c.id and x.merged_into_client_id is null
    union all
    select r.referral_client_id, r.referral_name_captured, r.referral_phone,
           jsonb_build_object('type', 'form', 'what', 'Referral form in the app', 'by', coalesce(r.crm_name, r.salesperson_name), 'at', r.created_at)
      from customer.referrals r where r.giver_client_id = c.id
  ), k as (
    select coalesce(customer.current_client(g.who)::text, 'name:' || customer.name_key(g.captured) || ':' || coalesce(customer.normalize_phone(g.phone), '')) as key,
           customer.current_client(g.who) as who, max(g.captured) as captured, jsonb_agg(g.ev) filter (where g.ev is not null) as ev
      from g group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('client_code', o.client_code, 'name', coalesce(o.primary_name, k.captured),
           'linked', o.referred_by_client_id = c.id,
           'evidence', coalesce(k.ev, '[]') || case when k.who is null then '[]'::jsonb else customer.rel_row_evidence(k.who, c.id, 'referral') end)
           order by coalesce(o.primary_name, k.captured)), '[]')
    into v_out
    from k left join customer.clients o on o.id = k.who;

  return jsonb_build_object(
    'client_code', c.client_code,
    'household_code', h.household_code,
    'can_edit', public.has_permission('customers.edit_relationships'),
    'members', v_members,
    'counts', jsonb_build_object(
       'total', jsonb_array_length(v_members),
       'others', greatest(jsonb_array_length(v_members) - 1, 0),
       'confirmed', (select count(*) from jsonb_array_elements(v_members) x where x ->> 'status' = 'confirmed'),
       'imported', (select count(*) from jsonb_array_elements(v_members) x where x ->> 'status' = 'imported'),
       'possible', jsonb_array_length(v_possible),
       'archived_hidden', v_hidden),
    'possible', v_possible,
    'family_ids', v_ids,
    'referred_by', v_in,
    'referred', v_out,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.made_at, 'reason', e.reason, 'change', e.change_id,
                   'other_code', (select o.client_code from customer.clients_all o where o.id = coalesce(e.other_client_id, case when e.client_id <> c.id then e.client_id end)),
                   'member_code', (select o.client_code from customer.clients_all o where o.id = e.client_id),
                   'by', (select p.employee_name from public.user_profiles p where p.id = e.made_by),
                   'undone_at', e.undone_at,
                   'can_undo', e.undone_at is null and public.has_permission('customers.edit_relationships')) order by e.made_at desc)
                 from customer.relationship_edits e
                where e.tenant_id = c.tenant_id and (e.client_id = c.id or e.other_client_id = c.id or e.household_id = c.household_id)), '[]'));
end $$;
revoke all on function public.customer_relationships(text) from public, anon;
grant execute on function public.customer_relationships(text) to authenticated;

-- 4. Edits ---------------------------------------------------------------------------------------------
create function customer.rel_actor_check() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v uuid;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit_relationships')) then
    raise exception 'Editing family and referrals is not allowed for you' using errcode = '42501';
  end if;
  select id into v from public.current_profile();
  return v;
end $$;
revoke all on function customer.rel_actor_check() from public, anon, authenticated;

create function customer.rel_client(p_code text) returns customer.clients
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients;
begin
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_code, '')))
     and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if c.merged_into_client_id is not null then select * into c from customer.clients where id = c.merged_into_client_id; end if;
  return c;
end $$;
revoke all on function customer.rel_client(text) from public, anon, authenticated;

-- p_action: 'add' (p_other_code joins this customer's family), 'remove' (p_other_code, a member, gets a
-- family of their own), 'confirm' (p_other_code, a member, is confirmed in the family).
create function public.customer_family_change(p_client_code text, p_action text, p_other_code text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := customer.rel_actor_check(); c customer.clients; o customer.clients; v_change uuid; v_new uuid; v_old uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_action not in ('add', 'remove', 'confirm') then raise exception 'Unknown action' using errcode = '22023'; end if;
  c := customer.rel_client(p_client_code);
  o := customer.rel_client(p_other_code);
  if o.archived_at is not null then raise exception 'An archived customer cannot be changed here' using errcode = '22023'; end if;
  if o.franchise_group_id is distinct from c.franchise_group_id then raise exception 'Customers of different franchises are kept apart' using errcode = '22023'; end if;
  perform 1 from customer.clients where id in (c.id, o.id) order by id for update;
  select household_id into c.household_id from customer.clients where id = c.id;
  select household_id into o.household_id from customer.clients where id = o.id;

  if p_action = 'add' then
    if o.id = c.id or o.household_id = c.household_id then raise exception 'Already in this family' using errcode = '22023'; end if;
  elsif o.household_id is distinct from c.household_id then
    raise exception 'Not a member of this family' using errcode = '22023';
  end if;
  if p_action = 'remove' and (select count(*) from customer.clients m where m.household_id = c.household_id and m.merged_into_client_id is null) < 2 then
    raise exception 'The customer is the only member of the family' using errcode = '22023';
  end if;

  perform set_config('customer.relationship_edit', 'on', true);
  v_change := customer.identity_change_begin('family', p_action, v_actor, coalesce(v_reason, 'Family edited on the customer page'), c.tenant_id);
  v_old := o.household_id;
  if p_action = 'add' then
    update customer.clients_all set household_id = c.household_id where id = o.id;
    update customer.households set main_client_id = (select m.id from customer.clients m where m.household_id = v_old and m.merged_into_client_id is null order by m.first_seen_at limit 1)
     where id = v_old and main_client_id = o.id;
    delete from customer.households hh where hh.id = v_old and not exists (select 1 from customer.clients_all m where m.household_id = hh.id);
    update customer.relationship_edits set undone_at = now(), undone_by = v_actor
     where client_id = o.id and kind = 'family_remove' and household_id = c.household_id and undone_at is null;
    insert into customer.relationship_edits (tenant_id, client_id, kind, household_id, other_client_id, reason, made_by, change_id)
    values (c.tenant_id, o.id, 'family_add', c.household_id, c.id, v_reason, v_actor, v_change);
  elsif p_action = 'remove' then
    insert into customer.households (tenant_id, main_client_id) values (c.tenant_id, o.id) returning id into v_new;
    update customer.clients_all set household_id = v_new where id = o.id;
    update customer.households set main_client_id = (select m.id from customer.clients m where m.household_id = v_old and m.merged_into_client_id is null order by m.first_seen_at limit 1)
     where id = v_old and main_client_id = o.id;
    update customer.relationship_edits set undone_at = now(), undone_by = v_actor
     where client_id = o.id and kind in ('family_add', 'family_confirm') and household_id = v_old and undone_at is null;
    insert into customer.relationship_edits (tenant_id, client_id, kind, household_id, other_client_id, reason, made_by, change_id)
    values (c.tenant_id, o.id, 'family_remove', v_old, c.id, v_reason, v_actor, v_change);
  else
    insert into customer.relationship_edits (tenant_id, client_id, kind, household_id, other_client_id, reason, made_by, change_id)
    values (c.tenant_id, o.id, 'family_confirm', c.household_id, c.id, v_reason, v_actor, v_change);
  end if;
  perform customer.identity_change_end();
  perform set_config('customer.relationship_edit', '', true);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (c.tenant_id, v_actor, 'customer_family_' || p_action, 'customer', o.id,
          jsonb_build_object('customer', c.client_code, 'member', o.client_code, 'reason', v_reason, 'change', v_change));
  return jsonb_build_object('change', v_change);
end $$;
revoke all on function public.customer_family_change(text, text, text, text) from public, anon;
grant execute on function public.customer_family_change(text, text, text, text) to authenticated;

-- Set (p_referrer_code) or clear (null) who referred the customer.
create function public.customer_referrer_set(p_client_code text, p_referrer_code text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := customer.rel_actor_check(); c customer.clients; g customer.clients; v_change uuid; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  c := customer.rel_client(p_client_code);
  if nullif(btrim(coalesce(p_referrer_code, '')), '') is not null then
    g := customer.rel_client(p_referrer_code);
    if g.id = c.id then raise exception 'A customer cannot refer themselves' using errcode = '22023'; end if;
    if g.franchise_group_id is distinct from c.franchise_group_id then raise exception 'Customers of different franchises are kept apart' using errcode = '22023'; end if;
  end if;
  perform 1 from customer.clients where id = c.id for update;
  perform set_config('customer.relationship_edit', 'on', true);
  v_change := customer.identity_change_begin('referral', case when g.id is null then 'clear' else 'set' end, v_actor, coalesce(v_reason, 'Referrer edited on the customer page'), c.tenant_id);
  update customer.clients_all set referred_by_client_id = g.id where id = c.id;
  update customer.relationship_edits set undone_at = now(), undone_by = v_actor
   where client_id = c.id and kind in ('referrer_set', 'referrer_clear') and undone_at is null;
  insert into customer.relationship_edits (tenant_id, client_id, kind, other_client_id, reason, made_by, change_id)
  values (c.tenant_id, c.id, case when g.id is null then 'referrer_clear' else 'referrer_set' end, coalesce(g.id, c.referred_by_client_id), v_reason, v_actor, v_change);
  perform customer.identity_change_end();
  perform set_config('customer.relationship_edit', '', true);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (c.tenant_id, v_actor, 'customer_referrer_set', 'customer', c.id,
          jsonb_build_object('customer', c.client_code, 'referrer', g.client_code, 'previous', (select x.client_code from customer.clients_all x where x.id = c.referred_by_client_id),
                             'reason', v_reason, 'change', v_change));
  return jsonb_build_object('change', v_change);
end $$;
revoke all on function public.customer_referrer_set(text, text, text) from public, anon;
grant execute on function public.customer_referrer_set(text, text, text) to authenticated;

-- Undo one family or referral edit: what it changed goes back; the decision ends; an earlier decision it ended comes back.
create function public.customer_relationship_undo(p_edit uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := customer.rel_actor_check(); e customer.relationship_edits; v_out jsonb;
begin
  select * into e from customer.relationship_edits where id = p_edit and tenant_id = public.current_tenant_id() for update;
  if e.id is null or not exists (select 1 from customer.clients x where x.id = e.client_id and customer.franchise_visible(x.franchise_group_id)) then
    raise exception 'Change not found' using errcode = 'P0002';
  end if;
  if e.undone_at is not null then raise exception 'This change was already undone' using errcode = '22023'; end if;
  update customer.relationship_edits set undone_at = now(), undone_by = v_actor where change_id = e.change_id and undone_at is null;
  -- A decision this edit replaced (ended in the same moment) is in force again.
  update customer.relationship_edits x set undone_at = null, undone_by = null
   where x.client_id = e.client_id and x.undone_by = e.made_by and x.undone_at = e.made_at and x.id <> e.id;
  perform set_config('customer.relationship_edit', 'on', true);
  v_out := customer.reverse_identity_change(e.change_id, v_actor);
  perform set_config('customer.relationship_edit', '', true);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (e.tenant_id, v_actor, 'customer_relationship_undone', 'customer', e.client_id, jsonb_build_object('edit', e.id, 'kind', e.kind, 'result', v_out));
  return v_out;
end $$;
revoke all on function public.customer_relationship_undo(uuid) from public, anon;
grant execute on function public.customer_relationship_undo(uuid) to authenticated;

-- 5. Finding a customer to add to the family or set as referrer: the merge search (0546), also for
--    people allowed to edit family and referrals.
do $patch$
declare body text; n integer;
  old_text constant text := $o$if not (public.has_permission('crm.view') and public.has_permission('customers.merge')) then raise exception 'Merging customers is not allowed for you' using errcode = '42501'; end if;$o$;
  new_text constant text := $n$if not (public.has_permission('crm.view') and (public.has_permission('customers.merge') or public.has_permission('customers.edit_relationships'))) then raise exception 'Finding customers here is not allowed for you' using errcode = '42501'; end if;$n$;
begin
  body := replace(pg_get_functiondef('public.customer_merge_candidates(text,text)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0547: expected 1 match in customer_merge_candidates, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;
