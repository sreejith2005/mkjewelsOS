-- 0571 Review duplicates: family members with their relation, every decision in every list, and
-- merges that keep everything.
--
-- Owner, 2026-12-16:
--   * "if it is a family member then which family member and am I sure which family member it is ...
--     many a times I know that they are from the same family, just I don't know the relation ... all
--     these details should be stored in the client database. And also family data should be stored."
--   * "I want this in every rule ... and in the other subsections of Review duplicates."
--   * "If there are two records with two different names and two different phone numbers and I decide
--     to merge them ... No data should be lost ... Make sure that for all the records that I have
--     merged till now, everything should also be merged."
--
-- 1. Family decisions carry a relation and whether the person is sure:
--      identity_review.family_relation  what the other person is to the first one (son, wife, ...),
--                                       'unknown' when only "same family" is known;
--      identity_review.family_sure      true sure, false a best guess, null when the relation is unknown.
--    Every family decision is also stored on the customer, in customer.family_links (both records when
--    the case has two, or the other name written on the customer's number), shown on the customer page
--    and editable there later. Two records decided "family" are put in one family (household) as a
--    recorded identity change, undone with the decision.
--    "Family member" can now be chosen in every list: One number, different names, Same name,
--    different numbers, and Possibly same person (customer_rule_review_decide, which now takes
--    p_family). Same person / Different people / Not a person are unchanged.
-- 2. Merges keep everything. customer.merge_clients (0405 + patches) moved numbers, names, IDs,
--    answers, sheet rows, calls and visits, follow-ups, appointments, enquiries and checks, but left
--    behind: remarks, numbers used by the person (person_phones), number-and-name routes, referrals
--    given and received, gift entries, marketing consents, walk-ins, corrections made on the profile,
--    family and referral edits, the reading of answers (value_interpretations), and the other members
--    of the removed record's family when both had one. customer.merge_carry_over moves all of them;
--    merge_related calls it, so every merge (Review duplicates, By rule, the customer page) uses it.
--    Where two rows cannot both stay active (one active correction per field), the newer one stays
--    active and the other is kept as history. Nothing is deleted except an exact duplicate referral.
--    The moved tables are journalled (0526), so undoing a merge brings everything back.
-- 3. Earlier merges: every merged record's leftovers are carried over now, each pair as its own
--    recorded change linked to the merge it completes (identity_changes.completes), so undoing that
--    merge (or separating it, 0438) also undoes the carry-over.
set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. Relations
-- ---------------------------------------------------------------------------
create function customer.family_relations() returns text[]
language sql immutable set search_path = '' as $$
  select array['unknown', 'husband', 'wife', 'father', 'mother', 'son', 'daughter', 'brother', 'sister',
               'father_in_law', 'mother_in_law', 'son_in_law', 'daughter_in_law', 'brother_in_law', 'sister_in_law',
               'grandfather', 'grandmother', 'grandson', 'granddaughter', 'uncle', 'aunt', 'nephew', 'niece', 'cousin', 'other_relative'];
$$;

alter table customer.identity_review_all
  add column family_relation text check (family_relation = any (customer.family_relations())),
  add column family_sure boolean;
create or replace view customer.identity_review as
  select * from customer.identity_review_all where book = (select customer.current_book()) with local check option;
revoke all on customer.identity_review from public, anon, authenticated;

create table customer.family_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  book text not null default 'main' check (book in ('main', 'v2', 'v2_archive')),
  client_id uuid not null,
  -- The other person: a customer record, or only a name written with client_id's number.
  other_client_id uuid,
  other_name text check (length(other_name) <= 200),
  -- What the other person is to client_id.
  relation text not null default 'unknown' check (relation = any (customer.family_relations())),
  sure boolean,
  review_id uuid,
  batch_id uuid,
  change_id uuid,
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  edited_by uuid references public.user_profiles(id),
  edited_at timestamptz,
  undone_at timestamptz,
  undone_by uuid references public.user_profiles(id),
  check (other_client_id is not null or nullif(btrim(other_name), '') is not null),
  check (relation <> 'unknown' or sure is null)
);
create index family_links_client_idx on customer.family_links (client_id) where undone_at is null;
create index family_links_other_idx on customer.family_links (other_client_id) where undone_at is null and other_client_id is not null;
create index family_links_batch_idx on customer.family_links (batch_id) where batch_id is not null;
create index family_links_review_idx on customer.family_links (review_id) where review_id is not null;
alter table customer.family_links enable row level security;
revoke all on customer.family_links from public, anon, authenticated;
grant all on customer.family_links to service_role;
comment on table customer.family_links is 'Migration 0571: family members decided in Review duplicates, with the relation (what other_client_id / other_name is to client_id) and whether the person was sure.';

alter table customer.identity_changes add column completes uuid, add column completes_merge_record uuid;
create index identity_changes_completes_idx on customer.identity_changes (completes) where completes is not null;
create index identity_changes_completes_record_idx on customer.identity_changes (completes_merge_record) where completes_merge_record is not null;

-- Finding moved rows by customer quickly (small tables without such an index).
create index if not exists walkin_queue_client_idx on customer.walkin_queue (client_id) where client_id is not null;
create index if not exists phone_name_routes_client_idx on customer.phone_name_routes (client_id);
create index if not exists value_corrections_client_idx on customer.value_corrections (client_id);
create index if not exists referrals_giver_idx on customer.referrals (giver_client_id);

-- Every table a merge now moves is journalled, so a merge is undone exactly (0526).
do $$
declare t text;
begin
  foreach t in array array['client_remarks_all', 'referrals', 'gift_entries', 'marketing_consents_all',
                           'walkin_queue', 'manual_corrections', 'value_corrections', 'relationship_edits',
                           'value_interpretations', 'family_links'] loop
    if not exists (select 1 from pg_trigger g where g.tgrelid = ('customer.' || t)::regclass and g.tgname = 'journal_identity') then
      execute format('create trigger journal_identity after insert or update or delete on customer.%I for each row'
                     || ' when (coalesce(current_setting(''customer.identity_change'', true), '''') <> '''')'
                     || ' execute function customer.journal_identity_row()', t);
    end if;
  end loop;
end $$;

-- person_phones has number ids, which the journal (uuid ids) cannot hold: its moves are kept here and undone with the change.
create table customer.person_phone_moves (
  change_id uuid not null,
  person_phone_id bigint not null,
  from_client uuid not null,
  primary key (change_id, person_phone_id)
);
alter table customer.person_phone_moves enable row level security;
revoke all on customer.person_phone_moves from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Carrying everything over on a merge
-- ---------------------------------------------------------------------------
-- Moves what customer.merge_clients / merge_related do not: every row still pointing at the removed
-- record. Safe to run again (it moves only what is left). Returns how many rows moved, per kind.
create function customer.merge_carry_over(p_keep uuid, p_remove uuid, p_recompute boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k customer.clients_all; r customer.clients_all; n integer; v_out jsonb := '{}'::jsonb; v_key text;
  v_change uuid := nullif(current_setting('customer.identity_change', true), '')::uuid;
begin
  if p_keep is null or p_remove is null or p_keep = p_remove then return v_out; end if;
  select * into k from customer.clients_all where id = p_keep;
  select * into r from customer.clients_all where id = p_remove;
  if k.id is null or r.id is null then return v_out; end if;

  -- What the earlier merge steps already move, for merges made before they did (0406, 0436, 0527).
  update customer.client_phones_all set client_id = k.id, kind = case when kind = 'primary' then 'other' else kind end
   where client_id = r.id and not exists (select 1 from customer.client_phones_all x where x.client_id = k.id and x.phone = client_phones_all.phone);
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('phones', n);
  insert into customer.client_names_all (tenant_id, client_id, name, name_key, source, first_seen_at, last_seen_at, book)
  select tenant_id, k.id, name, name_key, source, first_seen_at, last_seen_at, book from customer.client_names_all where client_id = r.id
  on conflict (client_id, name_key) do update
    set first_seen_at = least(customer.client_names_all.first_seen_at, excluded.first_seen_at),
        last_seen_at = greatest(customer.client_names_all.last_seen_at, excluded.last_seen_at);
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('names', n);
  delete from customer.client_names_all where client_id = r.id;
  delete from customer.client_identifiers_all x where x.client_id = r.id
     and exists (select 1 from customer.client_identifiers_all y where y.client_id = k.id and y.id_type = x.id_type and y.value = x.value);
  update customer.client_identifiers_all set client_id = k.id where client_id = r.id;
  update customer.client_field_values_all set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('answers', n);
  update customer.ingest_rows set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('sheet_rows', n);
  update customer.interactions_all set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('contacts', n);
  update customer.interaction_products_all set client_id = k.id where client_id = r.id;
  update customer.follow_ups_all set client_id = k.id where client_id = r.id;
  update customer.appointments_all set client_id = k.id where client_id = r.id;
  update customer.enquiries set client_id = k.id where client_id = r.id;
  update customer.verifications set client_id = k.id where client_id = r.id;

  -- Remarks.
  update customer.client_remarks_all set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('remarks', n);
  -- Numbers the person used (0562, 0568). A number the kept record already has stays where it is (nothing is hidden).
  with moved as (
    update customer.person_phones x set client_id = k.id
     where x.client_id = r.id
       and not exists (select 1 from customer.person_phones p where p.client_id = k.id and p.phone = x.phone and p.role = x.role)
    returning x.id)
  insert into customer.person_phone_moves (change_id, person_phone_id, from_client)
  select v_change, m.id, r.id from moved m where v_change is not null;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('numbers_used', n);
  update customer.phone_name_routes set client_id = k.id where client_id = r.id;
  -- Referrals, both ways. One that the kept record already has (same number and name) is the same referral.
  delete from customer.referrals x where x.giver_client_id = r.id
     and exists (select 1 from customer.referrals y where y.tenant_id = x.tenant_id and y.giver_client_id = k.id
                    and y.referral_phone is not distinct from x.referral_phone and y.referral_name_key is not distinct from x.referral_name_key);
  update customer.referrals set giver_client_id = k.id where giver_client_id = r.id and tenant_id = k.tenant_id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('referrals_given', n);
  update customer.referrals set referral_client_id = k.id where referral_client_id = r.id;
  update customer.gift_entries set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('gift_entries', n);
  update customer.marketing_consents_all set client_id = k.id where client_id = r.id;
  update customer.walkin_queue set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('walk_ins', n);
  -- Corrections made on the profile: the newer one of a field stays active, the other is history.
  update customer.manual_corrections x set active = false
   where x.active and x.kind in ('field', 'classification') and x.client_id in (k.id, r.id)
     and exists (select 1 from customer.manual_corrections y
                  where y.active and y.kind = x.kind and y.field_key is not distinct from x.field_key
                    and y.client_id in (k.id, r.id) and y.client_id <> x.client_id
                    and (y.made_at, y.id) > (x.made_at, x.id));
  update customer.manual_corrections set client_id = k.id where client_id = r.id;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('corrections', n);
  update customer.value_corrections x set active = false
   where x.active and x.client_id in (k.id, r.id)
     and exists (select 1 from customer.value_corrections y
                  where y.active and y.output_field = x.output_field and y.client_id in (k.id, r.id) and y.client_id <> x.client_id
                    and (y.verified_at, y.id) > (x.verified_at, x.id));
  update customer.value_corrections set client_id = k.id where client_id = r.id;
  update customer.value_interpretations set client_id = k.id where client_id = r.id;
  -- Family and referral edits made on the profile, and family decisions.
  update customer.relationship_edits set client_id = k.id where client_id = r.id and other_client_id is distinct from k.id;
  update customer.relationship_edits set other_client_id = k.id where other_client_id = r.id and client_id <> k.id;
  update customer.family_links set client_id = k.id where client_id = r.id and other_client_id is distinct from k.id and undone_at is null;
  update customer.family_links set other_client_id = k.id where other_client_id = r.id and client_id <> k.id and undone_at is null;
  -- Referrals recorded on the customers themselves.
  update customer.clients_all set referred_by_client_id = k.id where referred_by_client_id = r.id and id <> k.id;
  update customer.households set main_client_id = k.id where main_client_id = r.id;
  -- The removed record's family: the same person's family, so its other members join the kept one's.
  if r.household_id is distinct from k.household_id then
    if not exists (select 1 from customer.clients_all x where x.household_id = k.household_id and x.id <> k.id and x.merged_into_client_id is null) then
      perform set_config('customer.relationship_edit', 'on', true);
      update customer.clients_all set household_id = r.household_id where id = k.id
         and exists (select 1 from customer.clients_all x where x.household_id = r.household_id and x.id not in (k.id, r.id) and x.merged_into_client_id is null);
      perform set_config('customer.relationship_edit', '', true);
    else
      perform set_config('customer.relationship_edit', 'on', true);
      update customer.clients_all set household_id = k.household_id
       where household_id = r.household_id and id not in (k.id, r.id) and merged_into_client_id is null;
      get diagnostics n = row_count; v_out := v_out || jsonb_build_object('family_members', n);
      perform set_config('customer.relationship_edit', '', true);
    end if;
  end if;

  -- The kept customer is worked out again from everything it now holds (a merge does this itself afterwards).
  perform customer.refresh_clients_verification(array[k.id, r.id]);
  if not p_recompute then return v_out; end if;
  for v_key in select f.field_key from customer.profile_fields f
                where exists (select 1 from customer.client_field_values_all v where v.client_id = k.id and v.field_key = f.field_key) loop
    perform customer.recompute_profile_field(k.id, v_key);
  end loop;
  perform customer.refresh_client_answers(k.id);
  return v_out;
end $$;
revoke all on function customer.merge_carry_over(uuid, uuid, boolean) from public, anon, authenticated;

-- merge_related runs inside every merge; it now carries everything over.
create or replace function customer.merge_related(p_keep_client_id uuid, p_remove_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update customer.interactions set client_id = p_keep_client_id where client_id = p_remove_client_id;
  update customer.interaction_products set client_id = p_keep_client_id where client_id = p_remove_client_id;
  update customer.follow_ups set client_id = p_keep_client_id where client_id = p_remove_client_id;
  update customer.appointments set client_id = p_keep_client_id where client_id = p_remove_client_id;
  update customer.enquiries set client_id = p_keep_client_id where client_id = p_remove_client_id;
  -- 0527: checks of the customer and its numbers.
  update customer.verifications set client_id = p_keep_client_id where client_id = p_remove_client_id;
  -- 0571: everything else that belongs to the person.
  perform customer.merge_carry_over(p_keep_client_id, p_remove_client_id, false);
  perform customer.refresh_client_stats(p_keep_client_id);
  perform customer.refresh_client_stats(p_remove_client_id);
end $$;
revoke all on function customer.merge_related(uuid, uuid) from public, anon, authenticated;

-- Undoing a change also undoes the changes that complete it (carry-overs of earlier merges), first.
do $$
declare body text; v_old text := E'  perform customer.identity_change_end();\n  v_rev := customer.identity_change_begin(''reversal''';
begin
  body := replace(pg_get_functiondef('customer.reverse_identity_change(uuid,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0571: reverse_identity_change has changed'; end if;
  body := replace(body, v_old,
    E'  for v_key in select x.id::text from customer.identity_changes x where x.completes = c.id and x.reversed_at is null order by x.started_at desc loop\n'
    || E'    perform customer.reverse_identity_change(v_key::uuid, p_actor);\n  end loop;\n'
    || E'  update customer.person_phones p set client_id = m.from_client from customer.person_phone_moves m\n'
    || E'   where m.change_id = c.id and p.id = m.person_phone_id\n'
    || E'     and not exists (select 1 from customer.person_phones q where q.client_id = m.from_client and q.phone = p.phone and q.role = p.role);\n'
    || v_old);
  execute body;
end $$;

-- The cleaned values on the customer (std_values, std_codes, std_status) are worked out from what the customer
-- holds: undo recalculates them for every field the customer has (it did only the profile fields), and a later
-- change to them is not a conflict.
do $$
declare body text;
  v_old1 text := E'where k <> ''updated_at'' and (r.old_row -> k) is distinct from (r.new_row -> k);';
  v_new1 text := E'where k <> ''updated_at'' and (r.old_row -> k) is distinct from (r.new_row -> k)\n         and not (r.table_name = ''clients'' and k in (''std_values'', ''std_codes'', ''std_status''));';
  v_old2 text := E'for v_key in select field_key from customer.profile_fields loop';
  v_new2 text := E'for v_key in select distinct v.field_key from customer.client_field_values v where v.client_id = v_client loop';
begin
  body := replace(pg_get_functiondef('customer.reverse_identity_change(uuid,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old1, ''))) / length(v_old1) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0571: reverse_identity_change has changed';
  end if;
  execute replace(replace(body, v_old1, v_new1), v_old2, v_new2);
end $$;

-- Separating an earlier automatic join (0438) undoes its carry-over first.
do $$
declare body text; v_old text := E'begin\n  perform customer.identity_change_begin(''separate''';
begin
  body := replace(pg_get_functiondef('customer.separate_merge(uuid,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0571: separate_merge has changed'; end if;
  body := replace(body, v_old,
    E'begin\n  for v_key in select x.id::text from customer.identity_changes x where x.completes_merge_record = p_merge_record_id and x.reversed_at is null order by x.started_at desc loop\n'
    || E'    perform customer.reverse_identity_change(v_key::uuid, p_actor);\n  end loop;\n  perform customer.identity_change_end();\n'
    || E'  perform customer.identity_change_begin(''separate''');
  execute body;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Family decisions on the customer
-- ---------------------------------------------------------------------------
-- For the cases of a batch decided "family" that have no link yet: the link on the customer, and the
-- two records in one family. One recorded change per call, kept on the links, undone with the batch.
create function customer.review_family_links(p_batch uuid, p_actor uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; a uuid; b uuid; ca customer.clients_all; cb customer.clients_all; v_change uuid; n integer := 0;
  v_size_a integer; v_size_b integer;
begin
  for r in select x.* from customer.identity_review x
            where x.decided_batch = p_batch and x.status = 'confirmed' and x.decision = 'family'
              and not exists (select 1 from customer.family_links f where f.review_id = x.id and f.undone_at is null)
            order by x.id loop
    a := customer.current_client(r.client_a);
    b := case when r.client_b is not null then customer.current_client(r.client_b) end;
    continue when a is null or a = b;
    if b is not null then
      select * into ca from customer.clients_all where id = a;
      select * into cb from customer.clients_all where id = b;
      if ca.household_id is distinct from cb.household_id then
        v_change := customer.identity_change_begin('family', 'review', p_actor, 'Review duplicates: decided family', ca.tenant_id);
        select count(*) into v_size_a from customer.clients_all x where x.household_id = ca.household_id and x.merged_into_client_id is null and x.archived_at is null;
        select count(*) into v_size_b from customer.clients_all x where x.household_id = cb.household_id and x.merged_into_client_id is null and x.archived_at is null;
        perform set_config('customer.relationship_edit', 'on', true);
        -- The one alone joins the other's family; when both have a family, the second joins the first's.
        if v_size_a <= 1 and v_size_b > 1 then
          update customer.clients_all set household_id = cb.household_id where id = a;
        else
          update customer.clients_all set household_id = ca.household_id where id = b;
        end if;
        perform set_config('customer.relationship_edit', '', true);
      end if;
    end if;
    insert into customer.family_links (tenant_id, book, client_id, other_client_id, other_name, relation, sure, review_id, batch_id, change_id, made_by)
    values (r.tenant_id, r.book, a, b, case when b is null then r.other_name end,
            coalesce(r.family_relation, 'unknown'), case when coalesce(r.family_relation, 'unknown') = 'unknown' then null else r.family_sure end,
            r.id, p_batch, v_change, p_actor);
    n := n + 1;
  end loop;
  if v_change is not null then perform customer.identity_change_end(); end if;
  return n;
end $$;
revoke all on function customer.review_family_links(uuid, uuid) from public, anon, authenticated;

-- The decide function takes the family details. Its signature changes, so the wrapper is made again (0557, 0558).
drop function public.customer_rule_review_decide(uuid[], text, uuid);
drop function public.customer_rule_review_decide__unmasked(uuid[], text, uuid);

-- p_family (for 'family'): {"relation": one of customer.family_relations(), "sure": true | false}.
create function public.customer_rule_review_decide__unmasked(p_ids uuid[], p_action text, p_batch uuid default null, p_family jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; v_batch uuid := coalesce(p_batch, gen_random_uuid()); n integer; v_rule text;
  v_relation text := coalesce(nullif(p_family ->> 'relation', ''), 'unknown'); v_sure boolean;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family', 'accept_ai') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if not (v_relation = any (customer.family_relations())) then raise exception 'Unknown family relation' using errcode = '22023'; end if;
  v_sure := case when v_relation = 'unknown' then null else coalesce((p_family ->> 'sure')::boolean, true) end;
  if cardinality(coalesce(p_ids, '{}')) > 1000 then raise exception 'At most 1,000 cases at a time' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  if p_batch is not null and exists (select 1 from customer.review_batches b where b.id = p_batch and (b.tenant_id <> v_tenant or b.undone_at is not null)) then
    raise exception 'That batch cannot be continued' using errcode = '22023';
  end if;

  if p_action = 'approve' then
    update customer.identity_review r
       set status = 'confirmed', decision = r.rule_proposal, decided_via = 'rule', decided_batch = v_batch,
           family_relation = case when r.rule_proposal = 'family' then 'unknown' end,
           resolved_by = v_actor, resolved_at = now(), outcome = coalesce(r.outcome, '') || '; rule ' || r.rule || ' approved'
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.rule is not null and r.rule_proposal is not null and r.rule_rejected_at is null;
  elsif p_action = 'reject' then
    update customer.identity_review r
       set rule_rejected_at = now(), rule_rejected_by = v_actor, decided_batch = v_batch
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.rule is not null and r.rule_proposal is not null and r.rule_rejected_at is null;
  elsif p_action = 'accept_ai' then
    -- 0538: the AI's suggestion, accepted by a person. Family is an answer for every list since 0571.
    update customer.identity_review r
       set status = 'confirmed', decision = r.ai_suggestion, decided_via = 'ai', decided_batch = v_batch,
           family_relation = case when r.ai_suggestion = 'family' then 'unknown' end,
           resolved_by = v_actor, resolved_at = now(), outcome = coalesce(r.outcome, '') || '; AI suggestion accepted: ' || r.ai_suggestion
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.ai_suggestion in ('same', 'different', 'not_a_person', 'family')
       and (r.ai_suggestion in ('same', 'different', 'family') or r.reason = 'shared_phone_check');
  else
    -- By hand. Not a person is an answer about one number, different names only; family is an answer
    -- in every list, also for "Possibly same person" (which otherwise decides on its own page).
    update customer.identity_review r
       set status = 'confirmed', decision = p_action, decided_via = 'manual', decided_batch = v_batch,
           family_relation = case when p_action = 'family' then v_relation end,
           family_sure = case when p_action = 'family' then v_sure end,
           resolved_by = v_actor, resolved_at = now(),
           outcome = coalesce(r.outcome, '') || '; decided by hand: ' || p_action || case when p_action = 'family' then ' (' || v_relation || ')' else '' end
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and ((r.reason in ('shared_phone_check', 'same_name_check')
             and (p_action in ('same', 'different', 'family') or r.reason = 'shared_phone_check'))
         or (r.reason = 'possible_same_person' and p_action = 'family'));
  end if;
  get diagnostics n = row_count;

  if n > 0 then
    perform customer.review_family_links(v_batch, v_actor);
    select min(r.rule) into v_rule from customer.identity_review r where r.decided_batch = v_batch;
    insert into customer.review_batches (id, tenant_id, rule, action, items, created_by)
    values (v_batch, v_tenant, v_rule, p_action, n, v_actor)
    on conflict (id) do update set items = customer.review_batches.items + excluded.items;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_actor, 'customer_duplicate_rule_decided', 'customer', v_batch,
            jsonb_build_object('batch', v_batch, 'action', p_action, 'rule', v_rule, 'cases', n, 'merges_or_separations', 0)
            || case when p_action = 'family' then jsonb_build_object('relation', v_relation, 'sure', v_sure) else '{}'::jsonb end);
  end if;
  return jsonb_build_object('done', n, 'batch', v_batch);
end $$;
revoke all on function public.customer_rule_review_decide__unmasked(uuid[], text, uuid, jsonb) from public, anon, authenticated, service_role;

create function public.customer_rule_review_decide(p_ids uuid[], p_action text, p_batch uuid default null, p_family jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_rule_review_decide');
    v_result := public.customer_rule_review_decide__unmasked(p_ids, p_action, p_batch, p_family);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_rule_review_decide', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[p_action]::text[]));
end $$;
revoke all on function public.customer_rule_review_decide(uuid[], text, uuid, jsonb) from public, anon;
grant execute on function public.customer_rule_review_decide(uuid[], text, uuid, jsonb) to authenticated, service_role;

-- "Family" is a decision an AI suggestion and a by-hand decision can make in every list (0538 limited it).
alter table customer.review_batches drop constraint if exists review_batches_action_check;
alter table customer.review_batches add constraint review_batches_action_check
  check (action in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family', 'accept_ai'));

-- Undoing a batch also takes back its family links and the family moves.
do $$
declare body text; v_old text := E'  select count(*) into v_left from customer.identity_review x';
begin
  body := replace(pg_get_functiondef('public.customer_rule_review_undo__unmasked(uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0571: customer_rule_review_undo has changed'; end if;
  body := replace(body, v_old,
       E'  -- 0571: the batch''s family links and family moves.\n'
    || E'  perform customer.undo_review_family_links(p_batch, v_actor);\n' || v_old);
  execute body;
end $$;

create function customer.undo_review_family_links(p_batch uuid, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_change uuid;
begin
  update customer.identity_review_all r set family_relation = null, family_sure = null
   where r.id in (select f.review_id from customer.family_links f where f.batch_id = p_batch and f.undone_at is null) and r.status = 'open';
  for v_change in select distinct f.change_id from customer.family_links f
                   where f.batch_id = p_batch and f.undone_at is null and f.change_id is not null loop
    if exists (select 1 from customer.identity_changes c where c.id = v_change and c.reversed_at is null) then
      perform customer.reverse_identity_change(v_change, p_actor);
    end if;
  end loop;
  update customer.family_links set undone_at = now(), undone_by = p_actor where batch_id = p_batch and undone_at is null;
end $$;
revoke all on function customer.undo_review_family_links(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reading and correcting family links on a customer's page
-- ---------------------------------------------------------------------------
create function public.customer_family_links__unmasked(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c customer.clients;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into c from customer.clients x where x.tenant_id = public.current_tenant_id() and x.client_code = upper(btrim(p_client_code));
  if c.id is null or not customer.franchise_visible(c.franchise_group_id) then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  c.id := coalesce(customer.current_client(c.id), c.id);
  return jsonb_build_object(
    'can_edit', public.has_permission('customers.review_duplicates') or public.has_permission('customers.edit_relationships'),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', f.id, 'relation', f.relation, 'sure', f.sure,
          -- 'of_this': the relation says what the other person is to this customer; otherwise what this customer is to them.
          'of_this', f.client_id = c.id,
          'other_code', o.client_code, 'other_name', coalesce(o.primary_name, f.other_name), 'on_this_number', f.other_client_id is null,
          'made_by', u.employee_name, 'made_at', f.made_at, 'edited_at', f.edited_at) order by f.made_at desc)
        from customer.family_links f
        left join customer.clients o on o.id = case when f.client_id = c.id then f.other_client_id else f.client_id end
        left join public.user_profiles u on u.id = coalesce(f.edited_by, f.made_by)
       where f.undone_at is null and (f.client_id = c.id or f.other_client_id = c.id)), '[]'::jsonb));
end $$;
revoke all on function public.customer_family_links__unmasked(text) from public, anon, authenticated, service_role;

create function public.customer_family_links(p_client_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_family_links');
    v_result := public.customer_family_links__unmasked(p_client_code);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_family_links', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[p_client_code]::text[]));
end $$;
revoke all on function public.customer_family_links(text) from public, anon;
grant execute on function public.customer_family_links(text) to authenticated;

-- Set the relation once it is known (or mark it a guess), or take the link back.
create function public.customer_family_link_update__unmasked(p_link uuid, p_relation text, p_sure boolean default true, p_remove boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare f customer.family_links; v_actor uuid; v_rel text := coalesce(nullif(p_relation, ''), 'unknown');
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and (public.has_permission('customers.review_duplicates') or public.has_permission('customers.edit_relationships'))) then
    raise exception 'Changing family links is not allowed for you' using errcode = '42501';
  end if;
  if not (v_rel = any (customer.family_relations())) then raise exception 'Unknown family relation' using errcode = '22023'; end if;
  select * into f from customer.family_links x where x.id = p_link and x.tenant_id = public.current_tenant_id() and x.undone_at is null for update;
  if f.id is null or not exists (select 1 from customer.clients_all c where c.id = f.client_id and customer.franchise_visible(c.franchise_group_id)) then
    raise exception 'Family link not found' using errcode = 'P0002';
  end if;
  select id into v_actor from public.current_profile();
  if coalesce(p_remove, false) then
    update customer.family_links set undone_at = now(), undone_by = v_actor where id = f.id;
  else
    update customer.family_links
       set relation = v_rel, sure = case when v_rel = 'unknown' then null else coalesce(p_sure, true) end, edited_by = v_actor, edited_at = now()
     where id = f.id;
  end if;
  if f.review_id is not null and not coalesce(p_remove, false) then
    update customer.identity_review_all set family_relation = v_rel, family_sure = case when v_rel = 'unknown' then null else coalesce(p_sure, true) end
     where id = f.review_id;
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (f.tenant_id, v_actor, case when coalesce(p_remove, false) then 'customer_family_link_removed' else 'customer_family_link_changed' end,
          'customer', f.client_id, jsonb_build_object('relation', f.relation, 'sure', f.sure),
          jsonb_build_object('link', f.id, 'relation', v_rel, 'sure', p_sure, 'removed', coalesce(p_remove, false)));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.customer_family_link_update__unmasked(uuid, text, boolean, boolean) from public, anon, authenticated, service_role;

create function public.customer_family_link_update(p_link uuid, p_relation text, p_sure boolean default true, p_remove boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_family_link_update');
    v_result := public.customer_family_link_update__unmasked(p_link, p_relation, p_sure, p_remove);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_family_link_update', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[p_relation]::text[]));
end $$;
revoke all on function public.customer_family_link_update(uuid, text, boolean, boolean) from public, anon;
grant execute on function public.customer_family_link_update(uuid, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Earlier merges: carry over what they left behind
-- ---------------------------------------------------------------------------
-- Safe to run again: a pair with nothing left behind is skipped.
create function customer.complete_earlier_merges() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m record; v_keep uuid; v_change uuid; v_parent uuid; v_moved jsonb; v_total integer := 0; v_pairs integer := 0; v_book text;
begin
  v_book := current_setting('customer.book', true);
  for m in select c.id as removed_id, c.tenant_id, c.book, c.client_code
             from customer.clients_all c where c.merged_into_client_id is not null order by c.archived_at nulls first, c.id loop
    perform set_config('customer.book', m.book, true);
    v_keep := customer.current_client(m.removed_id);
    continue when v_keep is null or v_keep = m.removed_id;
    -- Only pairs with something left behind open a change.
    continue when not (
         exists (select 1 from customer.client_remarks_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.person_phones x where x.client_id = m.removed_id
                  and not exists (select 1 from customer.person_phones p where p.client_id = v_keep and p.phone = x.phone and p.role = x.role))
      or exists (select 1 from customer.phone_name_routes x where x.client_id = m.removed_id)
      or exists (select 1 from customer.referrals x where x.giver_client_id = m.removed_id or x.referral_client_id = m.removed_id)
      or exists (select 1 from customer.gift_entries x where x.client_id = m.removed_id)
      or exists (select 1 from customer.marketing_consents_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.walkin_queue x where x.client_id = m.removed_id)
      or exists (select 1 from customer.manual_corrections x where x.client_id = m.removed_id)
      or exists (select 1 from customer.value_corrections x where x.client_id = m.removed_id)
      or exists (select 1 from customer.value_interpretations x where x.client_id = m.removed_id)
      or exists (select 1 from customer.relationship_edits x where x.client_id = m.removed_id or x.other_client_id = m.removed_id)
      or exists (select 1 from customer.client_phones_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.client_names_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.client_identifiers_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.client_field_values_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.ingest_rows x where x.client_id = m.removed_id)
      or exists (select 1 from customer.interactions_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.follow_ups_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.appointments_all x where x.client_id = m.removed_id)
      or exists (select 1 from customer.enquiries x where x.client_id = m.removed_id)
      or exists (select 1 from customer.verifications x where x.client_id = m.removed_id)
      or exists (select 1 from customer.clients_all x where x.referred_by_client_id = m.removed_id and x.id <> v_keep)
      or exists (select 1 from customer.clients_all x join customer.clients_all r on r.id = m.removed_id
                  where x.household_id = r.household_id and x.id <> r.id and x.merged_into_client_id is null
                    and r.household_id is distinct from (select k.household_id from customer.clients_all k where k.id = v_keep)));
    -- The merge this completes, when it was recorded (0526).
    select rr.change_id into v_parent
      from customer.merge_records mr
      join customer.identity_change_rows rr on rr.table_name = 'merge_records' and rr.op = 'INSERT' and rr.row_id = mr.id
     where mr.removed_id = m.removed_id order by mr.created_at desc limit 1;
    perform customer.identity_change_end();
    v_change := customer.identity_change_begin('merge', 'carry_over', null, 'Completes the merge of ' || m.client_code || ' (0571)', m.tenant_id);
    update customer.identity_changes
       set completes = v_parent,
           completes_merge_record = (select mr.id from customer.merge_records mr where mr.removed_id = m.removed_id order by mr.created_at desc limit 1)
     where id = v_change;
    v_moved := customer.merge_carry_over(v_keep, m.removed_id);
    perform customer.refresh_client_stats(v_keep);
    perform customer.identity_change_end();
    v_pairs := v_pairs + 1;
    v_total := v_total + coalesce((select sum(value::integer) from jsonb_each_text(v_moved)), 0);
  end loop;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  select t.id, null, 'customer_merges_completed', 'customer', null, jsonb_build_object('merges_completed', v_pairs, 'rows_moved', v_total, 'migration', '0571')
    from public.tenants t where v_pairs > 0;
  return jsonb_build_object('merges_completed', v_pairs, 'rows_moved', v_total);
end $$;
revoke all on function customer.complete_earlier_merges() from public, anon, authenticated;

do $$ begin raise notice '0571: %', customer.complete_earlier_merges(); end $$;

notify pgrst, 'reload schema';
