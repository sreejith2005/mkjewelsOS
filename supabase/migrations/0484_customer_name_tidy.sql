-- 0484: Customer names: safe fixes by rule, doubts to a person. No AI.
--
-- Owner spec (2026-12-02, rule-first engine): a conservative name engine. The
-- owner's old Apps Script (AiAudit.gs) removed dates, INSTAGRAM / INSTA /
-- WALK-IN and a repeated name, and flagged names with digits, symbols,
-- building, area or source words, or more than four words.
--
-- What changes:
-- 1. customer.name_tidy(name): only safe removals. Spaces; numeric and written
--    dates ("12/03/2024", "5th March 2024"); the source tags INSTAGRAM, INSTA,
--    WALK-IN, WALKIN, WALK IN; a name written twice ("Rahul Shah, Rahul Shah");
--    stray punctuation at the ends or empty brackets. Case, spelling and word
--    order are never changed, and nothing else is removed. When anything is
--    doubtful the name is not changed and goes to a person instead: digits
--    left, "&", "/", "+", "and" (two people?), brackets or a comma left,
--    building, area, city or shop words, more than four words, letters of
--    another script, or nothing left after the removals.
-- 2. Every written name stays exactly as written (customer.client_names.name);
--    the tidy result sits beside it (tidy_name, tidy_removed, tidy_review),
--    kept up to date by a trigger. Existing names are done by a minute job,
--    5,000 at a time, while the app is not busy.
-- 3. The main name shown everywhere (clients.primary_name) is the tidy name of
--    the newest written name. A name a person chose wins over later imports.
--    Matching and search keep using what was written (name_key).
-- 4. "Names to check" for people allowed to review customer data
--    (customers.review_data): the main names with a doubt, why, and
--    "Keep as written" or a corrected name, each audited.

alter table customer.client_names add column tidy_name text;
alter table customer.client_names add column tidy_removed text[];
alter table customer.client_names add column tidy_review text;
alter table customer.client_names add column tidy_version integer;
alter table customer.client_names add column reviewed_by uuid references public.user_profiles(id) on delete set null;
alter table customer.client_names add column reviewed_at timestamptz;
comment on column customer.client_names.tidy_name is 'Migration 0484: the name with only safe removals (dates, INSTA / WALK-IN, a repeat); null when nothing was removed or a person must check it.';
comment on column customer.client_names.tidy_review is 'Migration 0484: why a person should check this name (two_people, address_or_shop, digits, symbols, too_long, other_script, nothing_left); null when fine.';
create index client_names_review_idx on customer.client_names (tenant_id, tidy_review) where tidy_review is not null and reviewed_at is null;
create index client_names_untidied_idx on customer.client_names (id) where tidy_version is null;

-- Words that do not belong in a person's name (AiAudit.gs MDB_AI_NAME_BAD, plus common ones).
create function customer.name_place_word(p_word text) returns boolean
language sql immutable set search_path = '' as $$
  select upper(p_word) = any (array[
    'CLASSIC', 'PARK', 'TOWER', 'TOWERS', 'HEIGHTS', 'SOCIETY', 'SOC', 'BLDG', 'BUILDING', 'APARTMENT', 'APARTMENTS', 'APT', 'ROAD', 'RD',
    'NAGAR', 'FLAT', 'WING', 'SECTOR', 'FLOOR', 'CHS', 'COMPLEX', 'RESIDENCY', 'ENCLAVE', 'MARG', 'CHOWK', 'LANE', 'STREET', 'STATION',
    'BANDRA', 'ANDHERI', 'BORIVALI', 'MALAD', 'GOREGAON', 'KANDIVALI', 'DADAR', 'THANE', 'MUMBAI', 'BOMBAY', 'AHMEDABAD', 'PUNE', 'SURAT',
    'JEWELS', 'JEWELLERS', 'JEWELLERY', 'JEWELERS', 'LAKH', 'LAKHS', 'ENQUIRY', 'INQUIRY', 'CLIENT', 'CUSTOMER', 'CALL', 'CALLED',
    'PVT', 'LTD', 'LLP', 'ENTERPRISES', 'TRADERS', 'STORE', 'SHOP', 'OFFICE', 'HOTEL', 'BRIDAL', 'WEDDING', 'GIFT', 'RING', 'NECKLACE',
    'TEST', 'DUMMY', 'UNKNOWN', 'NA', 'NIL']);
$$;

create function customer.name_tidy(p_name text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_in text := customer.clean_name(p_name); v text; v_removed text[] := '{}'; v_hit text; v_parts text[]; v_words text[]; v_review text;
  v_month text := '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?';
begin
  if v_in is null then return jsonb_build_object('name', null, 'changed', false, 'removed', '[]'::jsonb, 'review', null); end if;
  v := v_in;
  -- Numeric dates: 12/03/2024, 12-3-24, 12.03.2024.
  for v_hit in select m[1] from regexp_matches(v, '(\m\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{2,4}\M)', 'g') m loop
    v_removed := v_removed || v_hit; v := replace(v, v_hit, ' ');
  end loop;
  -- Written dates: 5th March 2024, 5 Mar, March 5 2024.
  for v_hit in select m[1] from regexp_matches(v, '(\m\d{1,2}(st|nd|rd|th)?\s*' || v_month || '(\s*,?\s*\d{2,4})?\M|\m' || v_month || '\s*\d{1,2}(st|nd|rd|th)?(\s*,?\s*\d{2,4})?\M)', 'gi') m loop
    v_removed := v_removed || v_hit; v := replace(v, v_hit, ' ');
  end loop;
  -- Source tags.
  for v_hit in select m[1] from regexp_matches(v, '(\m(instagram|insta|walk\s*-?\s*in)\M)', 'gi') m loop
    v_removed := v_removed || v_hit; v := regexp_replace(v, '\m' || v_hit || '\M', ' ', 'i');
  end loop;
  -- Empty brackets and stray punctuation at the ends.
  v := regexp_replace(v, '\(\s*\)|\[\s*\]', ' ', 'g');
  v := customer.clean_name(regexp_replace(regexp_replace(coalesce(v, ''), '^[\s\-,./|:;_]+', ''), '[\s\-,./|:;_]+$', ''));
  -- A name written twice: "Rahul Shah, Rahul Shah", "Rahul Shah / Rahul Shah", "RAHUL SHAH RAHUL SHAH".
  if v is not null then
    v_parts := regexp_split_to_array(v, '\s*[,/]\s*');
    if cardinality(v_parts) > 1 and (select count(distinct customer.name_key(x)) from unnest(v_parts) x where customer.name_key(x) is not null) = 1 then
      v_removed := v_removed || array_to_string(v_parts[2:], ', '); v := customer.clean_name(v_parts[1]);
    else
      v_words := string_to_array(v, ' ');
      if cardinality(v_words) in (2, 4, 6) and customer.name_key(array_to_string(v_words[1:cardinality(v_words) / 2], ' '))
                                              = customer.name_key(array_to_string(v_words[cardinality(v_words) / 2 + 1:], ' ')) then
        v_removed := v_removed || array_to_string(v_words[cardinality(v_words) / 2 + 1:], ' ');
        v := array_to_string(v_words[1:cardinality(v_words) / 2], ' ');
      end if;
    end if;
  end if;

  -- Doubts: the name is not changed; a person checks it.
  v_words := string_to_array(coalesce(v, ''), ' ');
  v_review := case
    when v is null or v !~ '[[:alpha:]]' then 'nothing_left'
    when v ~* '(\s&\s|&|\s\+\s|\s/\s|\mand\M)' then 'two_people'
    when exists (select 1 from unnest(v_words) w where customer.name_place_word(regexp_replace(w, '[^[:alnum:]]', '', 'g'))) then 'address_or_shop'
    when v ~ '[0-9]' then 'digits'
    when v ~ '[,/()\[\]+@#*]' then 'symbols'
    when cardinality(v_words) > 4 then 'too_long'
    when v ~ '[^\x01-\x7F]' and v ~ '[[:alpha:]]' and v !~ '^[A-Za-zÀ-ɏ .''-]+$' then 'other_script'
  end;
  return jsonb_build_object(
    'name', case when v_review is null then v else v_in end,
    'changed', v_review is null and v is distinct from v_in,
    'removed', to_jsonb(case when v_review is null then v_removed else '{}' end),
    'suggestion', case when v_review is not null and v is distinct from v_in and v ~ '[[:alpha:]]' then v end,
    'review', v_review);
end $$;

-- Kept beside every written name.
create function customer.on_client_name_tidy() returns trigger
language plpgsql set search_path = '' as $$
declare t jsonb := customer.name_tidy(new.name);
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name or old.tidy_version is null then
    new.tidy_name := case when (t ->> 'changed')::boolean then t ->> 'name' end;
    new.tidy_removed := case when (t ->> 'changed')::boolean then array(select jsonb_array_elements_text(t -> 'removed')) end;
    new.tidy_review := t ->> 'review';
    new.tidy_version := 1;
    if tg_op = 'UPDATE' and new.name is distinct from old.name then new.reviewed_by := null; new.reviewed_at := null; end if;
  end if;
  return new;
end $$;
create trigger client_names_tidy before insert or update of name, tidy_version on customer.client_names
  for each row execute function customer.on_client_name_tidy();

-- The main name: the tidy form of the newest written name; a person's choice first.
create or replace function customer.refresh_primary_name(p_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update customer.clients c
     set primary_name = n.name
    from (select coalesce(tidy_name, name) as name from customer.client_names
           where client_id = p_client_id
           order by (source = 'person') desc, last_seen_at desc, first_seen_at desc, id limit 1) n
   where c.id = p_client_id and c.primary_name is distinct from n.name;
end $$;

-- Existing names, 5,000 at a time.
create function public.customer_name_tidy_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; n integer;
begin
  if customer.app_busy() then return jsonb_build_object('skipped', 'app_busy'); end if;
  with b as (select id from customer.client_names where tidy_version is null order by id limit 5000 for update skip locked),
  u as (update customer.client_names n set tidy_version = 1 from b where n.id = b.id returning n.client_id, n.tidy_name)
  select count(*), array_agg(distinct client_id) filter (where tidy_name is not null) into n, v_ids from u;
  -- Only customers with a name that changed get a new main name.
  if cardinality(v_ids) > 0 then
    update customer.clients c set primary_name = x.name
      from (select distinct on (client_id) client_id, coalesce(tidy_name, name) as name from customer.client_names
             where client_id = any (v_ids)
             order by client_id, (source = 'person') desc, last_seen_at desc, first_seen_at desc, id) x
     where c.id = x.client_id and c.primary_name is distinct from x.name;
  end if;
  return jsonb_build_object('tidied', n, 'left', (select count(*) from customer.client_names where tidy_version is null));
end $$;
revoke all on function public.customer_name_tidy_pass() from public, anon, authenticated;
grant execute on function public.customer_name_tidy_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-name-tidy', '* * * * *', $j$set statement_timeout = '50s'; select public.customer_name_tidy_pass();$j$);
  end if;
end $$;

-- 4. Names to check.
create function public.customer_name_review(p_reason text default null, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  if not public.has_permission('customers.review_data') then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  return jsonb_build_object(
    'reasons', (select coalesce(jsonb_object_agg(r.tidy_review, r.n), '{}') from (
                  select n.tidy_review, count(*) as n from customer.client_names n join customer.clients c on c.id = n.client_id
                   where n.tenant_id = v_tenant and n.tidy_review is not null and n.reviewed_at is null
                     and c.merged_into_client_id is null and c.archived_at is null and customer.franchise_visible(c.franchise_group_id)
                     and n.name = c.primary_name
                   group by 1) r),
    'tidied', (select count(*) from customer.client_names n where n.tenant_id = v_tenant and n.tidy_name is not null),
    'items', (select coalesce(jsonb_agg(x), '[]') from (
                select jsonb_build_object('id', n.id, 'client_code', c.client_code, 'name', n.name, 'reason', n.tidy_review,
                                          'suggestion', customer.name_tidy(n.name) ->> 'suggestion', 'source', n.source,
                                          'other_names', (select coalesce(jsonb_agg(o.name order by o.last_seen_at desc), '[]') from (
                                                            select o2.name, o2.last_seen_at from customer.client_names o2
                                                             where o2.client_id = c.id and o2.id <> n.id order by o2.last_seen_at desc limit 3) o)) as x
                  from customer.client_names n join customer.clients c on c.id = n.client_id
                 where n.tenant_id = v_tenant and n.tidy_review is not null and n.reviewed_at is null
                   and (p_reason is null or n.tidy_review = p_reason)
                   and c.merged_into_client_id is null and c.archived_at is null and customer.franchise_visible(c.franchise_group_id)
                   and n.name = c.primary_name
                 order by c.last_contacted_at desc nulls last, c.client_code
                 offset greatest(coalesce(p_offset, 0), 0) limit 50) t));
end $$;

-- "Keep as written" (p_name null) or a corrected name, which becomes the main name.
create function public.customer_name_decide(p_id uuid, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n customer.client_names; c customer.clients; v_actor uuid; v_name text := customer.clean_name(p_name);
begin
  if not public.has_permission('customers.review_data') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into n from customer.client_names where id = p_id and tenant_id = public.current_tenant_id() for update;
  if n.id is null then raise exception 'Name not found' using errcode = 'P0002'; end if;
  select * into c from customer.clients where id = n.client_id and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Name not found' using errcode = 'P0002'; end if;
  if v_name is not null and (customer.name_key(v_name) is null or length(v_name) > 120) then raise exception 'Write a name' using errcode = '22023'; end if;
  v_actor := (select id from public.current_profile());
  update customer.client_names set reviewed_by = v_actor, reviewed_at = now() where id = n.id;
  if v_name is not null and v_name is distinct from n.name then
    insert into customer.client_names (tenant_id, client_id, name, name_key, source, first_seen_at, last_seen_at, reviewed_by, reviewed_at)
    values (c.tenant_id, c.id, v_name, customer.name_key(v_name), 'person', now(), now(), v_actor, now())
    on conflict (client_id, name_key) do update set name = excluded.name, source = 'person', last_seen_at = now(),
      reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
    -- A name a person wrote is taken as written.
    update customer.client_names set tidy_name = null, tidy_review = null, tidy_removed = null, reviewed_by = v_actor, reviewed_at = now()
     where client_id = c.id and name_key = customer.name_key(v_name);
  end if;
  perform customer.refresh_primary_name(c.id);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (c.tenant_id, v_actor, case when v_name is null or v_name = n.name then 'customer_name_kept' else 'customer_name_corrected' end, 'customer', c.id,
          jsonb_build_object('name', n.name, 'reason', n.tidy_review), jsonb_build_object('name', coalesce(v_name, n.name)));
  return jsonb_build_object('client_code', c.client_code, 'name', (select primary_name from customer.clients where id = c.id));
end $$;

revoke all on function public.customer_name_review(text, integer), public.customer_name_decide(uuid, text) from public, anon;
grant execute on function public.customer_name_review(text, integer), public.customer_name_decide(uuid, text) to authenticated;
revoke all on function customer.name_tidy(text), customer.name_place_word(text), customer.on_client_name_tidy() from public, anon, authenticated;
