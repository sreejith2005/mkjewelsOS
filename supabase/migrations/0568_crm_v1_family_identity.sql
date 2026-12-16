-- 0568: CRM V1 recognises people like CRM V2 does (owner, 2026-12-16).
--
-- For what is entered in the app (walk-in form, forms, tasks and FMS, referrals), in both CRMs:
--   * same name, another mobile, the same billing mobile      -> the same client;
--   * another name, the same billing mobile                   -> a family member, a client of their own;
--   * another name on someone's mobile                        -> a person of their own in that family, or the family
--     member with that name; never saved on the number's owner.
-- Until now CRM V1 only looked at the mobile: the first made a duplicate, the second was not linked, and the third was
-- saved on the owner. Rows read from Google Sheets keep "one number, one client" (0405) and the duplicate reviews.
--
-- The rule is customer.v2_person (0562), now for either CRM. Changes to it:
--   * someone who is already a client and gives a known billing mobile joins that family; it made them a second time;
--   * CRM V1 puts a pair whose names are close, or the same, in "Possibly same person"; nothing is merged by itself.
set search_path = public, extensions;

-- Change one part of a function's body, or stop if it is not the body this was written for.
create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0568: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Whose name it is ---------------------------------------------------------------------------------------------------
-- In the main database a number's client also carries the names of other people who used that number (0405). Such a name
-- (its first name differs from the client's) does not make them that person, unless someone decided it is the same one.
create or replace function customer.person_has_name(p_client_id uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.clients c where c.id = p_client_id and customer.same_person_name(c.primary_name, p_name))
      or exists (select 1 from customer.client_names n join customer.clients c on c.id = n.client_id
                  where n.client_id = p_client_id and customer.same_person_name(n.name, p_name)
                    and (c.book <> 'main' or n.source = 'person' or not customer.names_clearly_differ(n.name, c.primary_name)
                         or exists (select 1 from customer.identity_review r where r.client_a = c.id and r.reason = 'shared_phone_check'
                                       and r.decision = 'same' and customer.name_key(r.other_name) = n.name_key)));
$$;

-- A number's client is this person: by name, or because the record has no name yet (a missed call, a bare number).
create function customer.owner_is(p_client_id uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select customer.person_has_name(p_client_id, p_name)
      or not exists (select 1 from customer.client_names n where n.client_id = p_client_id and n.name ~ '[[:alpha:]]')
         and exists (select 1 from customer.clients c where c.id = p_client_id and coalesce(c.primary_name, '') !~ '[[:alpha:]]');
$$;

-- A client's family, made if an old record has none.
create function customer.household_of(p_client uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c customer.clients; v uuid;
begin
  select * into c from customer.clients where id = p_client;
  if c.id is null or c.household_id is not null then return c.household_id; end if;
  insert into customer.households (tenant_id, main_client_id) values (c.tenant_id, c.id) returning id into v;
  update customer.clients set household_id = v where id = c.id;
  return v;
end $$;

-- A pair a person should look at, in CRM V1's review; not one already decided.
create function customer.note_possible_same(p_tenant uuid, p_a uuid, p_b uuid, p_phone text, p_source text, p_source_row uuid, p_note text) returns void
language sql security definer set search_path = '' as $$
  insert into customer.identity_review (tenant_id, reason, client_a, client_b, phone, source, source_row, outcome)
  select p_tenant, 'possible_same_person', p_a, p_b, p_phone, p_source, p_source_row, p_note
   where p_a is not null and p_b is not null and p_a <> p_b
     and not exists (select 1 from customer.identity_review x where least(x.client_a, x.client_b) = least(p_a, p_b) and greatest(x.client_a, x.client_b) = greatest(p_a, p_b)
                        and (x.status = 'open' or x.decision is not null))
  on conflict do nothing;
$$;

-- 2. The rule, for either CRM ---------------------------------------------------------------------------------------------
do $$
declare v_fn constant text := 'customer.v2_person(uuid,text,text,text,text,timestamp with time zone,text[],uuid,uuid)';
begin
  perform pg_temp.swap(v_fn, $a$  if customer.current_book() <> 'v2' then raise exception 'v2_person is for CRM V2 only' using errcode = '42501'; end if;$a$,
$b$  -- Named after CRM V2, where it began (0562); since 0568 also CRM V1's, for what is entered in the app.
  if customer.current_book() not in ('main', 'v2') then raise exception 'v2_person needs a CRM' using errcode = '42501'; end if;$b$);
  perform pg_temp.swap(v_fn, 'v_holder uuid; v_extra text;', 'v_holder uuid; v_extra text; v_main boolean := customer.current_book() = ''main'';');
  perform pg_temp.swap(v_fn, $a$    select c.household_id into v_household from customer.client_phones p join customer.clients c on c.id = customer.current_client(p.client_id)$a$,
$b$    select customer.household_of(c.id) into v_household from customer.client_phones p join customer.clients c on c.id = customer.current_client(p.client_id)$b$);
  perform pg_temp.swap(v_fn, $a$    else
      v_decision := 'new_family_member';
    end if;$a$, $b$    else
      -- Nobody in the family: someone already known by this number and name joins it; else a new member.
      select array_agg(distinct c.id) into v_ids from (
          select v_owner as id
          union select customer.current_client(x.client_id) from customer.person_phones x where x.tenant_id = p_tenant and x.phone = v_phone and x.role = 'used') u
        join customer.clients c on c.id = u.id
       where c.archived_at is null and customer.same_franchise(c.franchise_group_id)
         and (customer.person_has_name(c.id, v_name) or (c.id = v_owner and customer.owner_is(c.id, v_name)));
      if cardinality(v_ids) = 1 then
        v_client := v_ids[1];
        -- Only someone alone in their family moves; two families are never joined by one number.
        v_decision := case when customer.join_household(v_client, v_household) then 'joined_family' else 'number' end;
      else
        v_decision := 'new_family_member';
      end if;
    end if;$b$);
  perform pg_temp.swap(v_fn, 'if v_owner is not null and (v_name is null or customer.person_has_name(v_owner, v_name)) then', 'if v_owner is not null and (v_name is null or customer.owner_is(v_owner, v_name)) then');
  perform pg_temp.swap(v_fn, $a$        select household_id into v_household from customer.clients where id = v_owner;$a$, $b$        v_household := customer.household_of(v_owner);$b$);
  perform pg_temp.swap(v_fn, $a$'decision', v_decision, 'book', 'v2'));$a$, $b$'decision', v_decision, 'book', customer.current_book()));$b$, 2);
  -- CRM V1 looks for the same name with other numbers itself (refresh_review_checks), over all its clients.
  perform pg_temp.swap(v_fn, $a$    if v_decision = 'new' and v_name is not null then$a$, $b$    if v_decision = 'new' and v_name is not null and not v_main then$b$);
  perform pg_temp.swap(v_fn, $a$    perform customer.note_person_phone(p_tenant, v_client, v_phone, 'used', p_source, v_at);
  end if;

  -- The family billing number$a$, $b$    perform customer.note_person_phone(p_tenant, v_client, v_phone, 'used', p_source, v_at);
    if v_main and v_name is not null then
      if customer.person_has_name(v_holder, v_name) then
        -- The same name has a record of its own with this number: most likely one person twice.
        perform customer.note_possible_same(p_tenant, v_client, v_holder, v_phone, p_source, p_source_row, 'Same name, and their numbers were given together');
      else
        -- A sheet row with this number and name is this person too, not the number's owner.
        insert into customer.phone_name_routes (tenant_id, franchise_group_id, phone, name_key, client_id, created_by)
        select p_tenant, c.franchise_group_id, v_phone, customer.name_key(v_name), v_client, p_actor from customer.clients c where c.id = v_client
        on conflict do nothing;
      end if;
    end if;
  end if;

  -- The family billing number$b$);
  perform pg_temp.swap(v_fn, $a$  if v_review is not null then
    insert into customer.identity_review$a$, $b$  if v_main then
    -- CRM V1's review asks about a pair of records: only where the names leave doubt.
    if v_review = 'ambiguous' then
      perform customer.note_possible_same(p_tenant, v_client, v_other, v_phone, p_source, p_source_row, 'A visit could be either family member''s');
    elsif v_decision in ('new_family_member', 'shared_number_new_name') then
      perform customer.note_possible_same(p_tenant, c.id, v_client, v_phone, p_source, p_source_row, 'Close names in one family')
         from (select m.id from customer.clients m where m.household_id = v_household and m.id <> v_client and m.merged_into_client_id is null and m.archived_at is null
                  and customer.name_relation(m.primary_name, v_name) in ('same_after_cleanup', 'spacing', 'word_order', 'spelling', 'initials', 'short_form', 'first_name_only',
                        'middle_name_added_or_dropped', 'words_added_or_dropped', 'same_first_name_other_surname')
                order by m.first_seen_at, m.id limit 1) c;
    end if;
  elsif v_review is not null then
    insert into customer.identity_review$b$);
end $$;

select pg_temp.swap(p.oid::regprocedure::text, $a$  if customer.current_book() = 'v2' then$a$, $b$  -- The same in CRM V1 for what is entered in the app (0568).
  if customer.current_book() = 'v2' or p_source in ('crm_walkin', 'crm_referral', 'app_form', 'app_fms') then$b$)
  from pg_proc p where p.pronamespace = 'customer'::regnamespace and p.proname = 'find_or_create_client';

-- 3. "Different people" on a shared number: the person may have a record by now ------------------------------------------------
do $$
declare v_fn constant text := 'customer.split_shared_phone_name(uuid,text,uuid)';
begin
  perform pg_temp.swap(v_fn, $a$  insert into customer.clients (tenant_id, household_id, primary_name, first_source, first_seen_at, franchise_group_id)
  values (c.tenant_id, c.household_id, n.name, coalesce(n.source, c.first_source), n.first_seen_at, c.franchise_group_id)
  returning id into v_new;
  update customer.client_names set client_id = v_new where id = n.id;$a$, $b$  -- Someone of this family who gave this number under this name in the app (0568) is that person.
  select x.id into v_new from customer.clients x
   where x.household_id = c.household_id and x.id <> c.id and x.merged_into_client_id is null and x.archived_at is null and customer.name_key(x.primary_name) = v_key
     and exists (select 1 from customer.person_phones u join customer.client_phones p on p.phone = u.phone and p.client_id = c.id where u.client_id = x.id and u.role = 'used')
   order by x.first_seen_at, x.id limit 1;
  if v_new is null then
    insert into customer.clients (tenant_id, household_id, primary_name, first_source, first_seen_at, franchise_group_id)
    values (c.tenant_id, c.household_id, n.name, coalesce(n.source, c.first_source), n.first_seen_at, c.franchise_group_id)
    returning id into v_new;
    update customer.client_names set client_id = v_new where id = n.id;
  else
    perform customer.add_client_name(v_new, n.name, n.source, n.first_seen_at);
    delete from customer.client_names where id = n.id;
  end if;$b$);
end $$;

-- 4. Client 360 > Family & referrals shows CRM V1's checks too --------------------------------------------------------------------
select pg_temp.swap(p.oid::regprocedure::text, $a$and r.reason in ('ambiguous', 'shared_phone_check', 'same_name_check')),$a$, $b$and r.reason in ('ambiguous', 'shared_phone_check', 'same_name_check', 'possible_same_person')),$b$)
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_v2_client_tab__v2';

revoke all on function customer.owner_is(uuid, text), customer.household_of(uuid), customer.note_possible_same(uuid, uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
notify pgrst, 'reload schema';
