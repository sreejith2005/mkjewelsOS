-- 0653: saved filters of the Client database (owner 2026-12-28). docs/architecture/client-saved-filters.md.
--
-- A saved filter keeps the question, never a list of clients: the list request as it was asked. Choosing it asks again
-- through customer.matching_sql, so it cannot differ from the search it came from. A shared filter can also keep its
-- clients out of All clients; every page of the list then has to know them, so they are stored as well
-- (customer.saved_filter_members_all) and each client is checked again after it changed or was indexed. CRM V1 only.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.manage_saved_filters', 'action', null, '{super_admin}', 1770);
-- permission-catalog:end

create table customer.saved_filters_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  owner_id uuid not null references public.user_profiles(id),
  name text not null check (length(btrim(name)) between 1 and 60),
  rule jsonb not null check (jsonb_typeof(rule) = 'object'),
  shared boolean not null default false,
  -- Its clients are missing from All clients; those who bought may stay there too.
  keep_out boolean not null default false,
  keep_buyers boolean not null default false,
  -- Uses a sensitive field; depends on today's date.
  sensitive boolean not null default false,
  dated boolean not null default false,
  -- Why it is switched off (a field that no longer exists).
  problem text,
  version integer not null default 1,
  history jsonb not null default '[]',
  -- The members in force, and those being counted: the old ones stay until the new count is complete.
  gen bigint,
  counted_at timestamptz,
  next_gen bigint,
  next_cursor uuid,
  next_done integer not null default 0,
  next_total integer,
  -- Places and spellings known when it was counted, so that a client who joins through another one is noticed.
  known text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  book text not null default 'main' check (book in ('main', 'v2')),
  check (shared or not keep_out)
);
create index saved_filters_owner_idx on customer.saved_filters_all (tenant_id, owner_id) where deleted_at is null;
create index saved_filters_out_idx on customer.saved_filters_all (tenant_id) where keep_out and deleted_at is null;
create sequence customer.saved_filter_gen;

create table customer.saved_filter_members_all (
  gen bigint not null,
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  filter_id uuid not null references customer.saved_filters_all(id) on delete cascade,
  -- false: bought from us and stays in All clients too.
  is_out boolean not null default true,
  -- Where the match was, and whether a place or spelling is new since the count.
  via text[] not null default '{}',
  fresh boolean not null default false,
  joined_at timestamptz not null default now(),
  book text not null default 'main' check (book in ('main', 'v2')),
  primary key (client_id, gen)
);
create index saved_filter_members_gen_idx on customer.saved_filter_members_all (gen, client_id);

-- What a person decided about one client. It wins over the rule and stays with the client's record, so merging and
-- separating carry it (customer.saved_filter_hand).
create table customer.saved_filter_choices_all (
  filter_id uuid not null references customer.saved_filters_all(id) on delete cascade,
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  added boolean not null,
  chosen_by uuid references public.user_profiles(id),
  chosen_at timestamptz not null default clock_timestamp(),
  book text not null default 'main' check (book in ('main', 'v2')),
  primary key (filter_id, client_id)
);
create index saved_filter_choices_client_idx on customer.saved_filter_choices_all (client_id);

create table customer.saved_filter_queue (client_id uuid primary key references customer.clients_all(id) on delete cascade, queued_at timestamptz not null default clock_timestamp());
-- A count for the whole company runs with fixed rights: a value only the database knows says so.
create table customer.company_run_key (id boolean primary key default true check (id), key uuid not null default gen_random_uuid());
insert into customer.company_run_key default values;

do $$ declare t text; begin
  foreach t in array array['saved_filters_all', 'saved_filter_members_all', 'saved_filter_choices_all', 'saved_filter_queue', 'company_run_key'] loop
    execute format('alter table customer.%I enable row level security', t); execute format('revoke all on customer.%I from public, anon, authenticated', t);
  end loop;
  foreach t in array array['saved_filters', 'saved_filter_members', 'saved_filter_choices'] loop
    execute format('create view customer.%1$I with (check_option = local) as select * from customer.%1$I_all where book = (select customer.current_book())', t);
    execute format('revoke all on customer.%I from public, anon, authenticated', t);
  end loop;
end $$;
revoke all on sequence customer.saved_filter_gen from public, anon, authenticated;

-- ---------------------------------------------------------------- counting for the company
create function customer.company_run() returns uuid language sql stable security definer set search_path to '' as $$
  select split_part(s, ':', 1)::uuid from (select coalesce(current_setting('customer.company_run', true), '') as s) x
   where s <> '' and split_part(s, ':', 2) = (select key::text from customer.company_run_key); $$;
create function customer.run_tenant() returns uuid language sql stable security definer set search_path to '' as $$ select coalesce(customer.company_run(), public.current_tenant_id()); $$;
create function customer.run_may(p_permission text) returns boolean language sql stable security definer set search_path to '' as $$ select customer.company_run() is not null or public.has_permission(p_permission); $$;

-- One push runs every waiting file in one session, where 0652 has already made this helper.
drop function if exists pg_temp.edit(text, text, text);
create function pg_temp.edit(p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v text; w text;
begin
  v := pg_get_functiondef(p_name::regproc); w := replace(v, p_from, p_to);
  if w = v then raise exception '0653: % has changed; review the patch (%)', p_name, left(p_from, 80); end if;
  execute w;
end $$;
select pg_temp.edit(n, 'public.current_tenant_id()', 'customer.run_tenant()') from unnest(array['customer.search_own_name', 'customer.search_like_words', 'customer.search_plan', 'customer.search_client_ids', 'customer.matching_sql']) n;
select pg_temp.edit('customer.can_see_field', 'public.has_permission(', 'customer.run_may(');
select pg_temp.edit('customer.search_hidden_places', 'public.has_permission(', 'customer.run_may(');
select pg_temp.edit('customer.search_hits_sql', 'public.has_permission(', 'customer.run_may(');
select pg_temp.edit('customer.matching_sql', 'public.has_permission(', 'customer.run_may(');

-- ---------------------------------------------------------------- country of the number
-- Total digits with the country code. `starts`: what a mobile there begins with, where lengths alone would let a
-- mistyped number of another country through (98 and ten digits is Iran only when a 9 follows).
create table customer.dial_codes (prefix text primary key check (prefix ~ '^[1-9][0-9]{0,3}$'), country text not null, digits integer[] not null, starts text);
alter table customer.dial_codes enable row level security;
revoke all on customer.dial_codes from public, anon, authenticated;
insert into customer.dial_codes (prefix, country, digits, starts) values
  ('91', 'India', '{12}', '^91[2-9]'), ('1', 'United States or Canada', '{11}', '^1[2-9][0-9]{2}[2-9]'), ('7', 'Russia or Kazakhstan', '{11}', '^7[3-9]'), ('20', 'Egypt', '{12}', '^201'), ('27', 'South Africa', '{11}', '^27[1-8]'),
  ('30', 'Greece', '{12}', null), ('31', 'Netherlands', '{11}', null), ('32', 'Belgium', '{10,11}', null), ('33', 'France', '{11}', '^33[1-9]'), ('34', 'Spain', '{11}', '^34[6-9]'), ('36', 'Hungary', '{10,11}', null),
  ('39', 'Italy', '{11,12}', '^39[03]'), ('40', 'Romania', '{11}', '^40[2-7]'), ('41', 'Switzerland', '{11}', '^41[2-9]'), ('43', 'Austria', '{11,12,13}', null), ('44', 'United Kingdom', '{12}', '^44[1-9]'), ('45', 'Denmark', '{10}', null),
  ('46', 'Sweden', '{11}', '^46[1-9]'), ('47', 'Norway', '{10}', null), ('48', 'Poland', '{11}', null), ('49', 'Germany', '{12,13}', '^49[1-9]'), ('51', 'Peru', '{11}', '^519'), ('52', 'Mexico', '{12}', null), ('54', 'Argentina', '{12,13}', null),
  ('55', 'Brazil', '{12,13}', null), ('56', 'Chile', '{11}', null), ('57', 'Colombia', '{12}', null), ('60', 'Malaysia', '{11,12}', '^601'), ('61', 'Australia', '{11}', '^61[2-478]'), ('62', 'Indonesia', '{11,12,13}', '^628'),
  ('63', 'Philippines', '{12}', '^639'), ('64', 'New Zealand', '{10,11,12}', '^64[2-9]'), ('65', 'Singapore', '{10}', '^65[3689]'), ('66', 'Thailand', '{11}', '^66[689]'), ('81', 'Japan', '{12}', '^81[7-9]0'), ('82', 'South Korea', '{11,12}', '^821'),
  ('84', 'Vietnam', '{11}', '^84[35789]'), ('86', 'China', '{13}', '^861'), ('90', 'Turkey', '{12}', '^905'), ('92', 'Pakistan', '{12}', '^923'), ('93', 'Afghanistan', '{11}', '^937'), ('94', 'Sri Lanka', '{11}', '^947'), ('95', 'Myanmar', '{11,12}', '^959'),
  ('98', 'Iran', '{12}', '^989'), ('211', 'South Sudan', '{12}', null), ('212', 'Morocco', '{12}', '^212[5-7]'), ('213', 'Algeria', '{12}', '^213[5-7]'), ('216', 'Tunisia', '{11}', null), ('218', 'Libya', '{12}', '^2189'), ('220', 'Gambia', '{10}', null),
  ('221', 'Senegal', '{12}', '^2217'), ('225', 'Ivory Coast', '{13}', null), ('228', 'Togo', '{11}', null), ('229', 'Benin', '{11,13}', null), ('230', 'Mauritius', '{11}', '^2305'), ('231', 'Liberia', '{11,12}', null), ('232', 'Sierra Leone', '{11}', null),
  ('233', 'Ghana', '{12}', '^233[25]'), ('234', 'Nigeria', '{13}', '^234[789]'), ('237', 'Cameroon', '{12}', '^2376'), ('243', 'DR Congo', '{12}', '^243[89]'), ('244', 'Angola', '{12}', '^2449'), ('248', 'Seychelles', '{10}', null), ('249', 'Sudan', '{12}', '^249[19]'),
  ('250', 'Rwanda', '{12}', '^2507'), ('251', 'Ethiopia', '{12}', '^251[79]'), ('252', 'Somalia', '{11,12}', null), ('254', 'Kenya', '{12}', '^254[17]'), ('255', 'Tanzania', '{12}', '^255[67]'), ('256', 'Uganda', '{12}', '^2567'), ('258', 'Mozambique', '{12}', '^2588'),
  ('260', 'Zambia', '{12}', '^260[79]'), ('261', 'Madagascar', '{12}', '^2613'), ('262', 'Reunion', '{12}', null), ('263', 'Zimbabwe', '{12}', '^2637'), ('264', 'Namibia', '{12}', '^2648'), ('265', 'Malawi', '{12}', null), ('267', 'Botswana', '{11}', '^2677'),
  ('268', 'Eswatini', '{11}', '^2687'), ('351', 'Portugal', '{12}', '^3519'), ('352', 'Luxembourg', '{12}', '^3526'), ('353', 'Ireland', '{12}', '^3538'), ('354', 'Iceland', '{10}', null), ('356', 'Malta', '{11}', null), ('357', 'Cyprus', '{11}', '^3579'),
  ('358', 'Finland', '{12}', '^358[45]'), ('359', 'Bulgaria', '{12}', '^3598'), ('370', 'Lithuania', '{11}', '^3706'), ('371', 'Latvia', '{11}', '^3712'), ('372', 'Estonia', '{10,11}', '^3725'), ('374', 'Armenia', '{11}', null), ('375', 'Belarus', '{12}', null),
  ('380', 'Ukraine', '{12}', null), ('381', 'Serbia', '{11,12}', '^3816'), ('385', 'Croatia', '{11,12}', '^3859'), ('386', 'Slovenia', '{11}', null), ('420', 'Czech Republic', '{12}', null), ('421', 'Slovakia', '{12}', '^4219'), ('501', 'Belize', '{10}', null),
  ('591', 'Bolivia', '{11}', null), ('592', 'Guyana', '{10}', null), ('593', 'Ecuador', '{12}', '^5939'), ('597', 'Suriname', '{10}', null), ('670', 'Timor-Leste', '{11}', null), ('673', 'Brunei', '{10}', null), ('675', 'Papua New Guinea', '{11}', null),
  ('679', 'Fiji', '{10}', null), ('852', 'Hong Kong', '{11}', '^852[4-9]'), ('853', 'Macau', '{11}', '^8536'), ('855', 'Cambodia', '{11,12}', null), ('856', 'Laos', '{12,13}', '^85620'), ('880', 'Bangladesh', '{13}', '^8801'), ('886', 'Taiwan', '{12}', '^8869'),
  ('960', 'Maldives', '{10}', '^960[79]'), ('961', 'Lebanon', '{10,11}', null), ('962', 'Jordan', '{12}', '^9627'), ('963', 'Syria', '{12}', '^9639'), ('964', 'Iraq', '{13}', '^9647'), ('965', 'Kuwait', '{11}', '^965[4569]'), ('966', 'Saudi Arabia', '{12}', '^9665'),
  ('967', 'Yemen', '{12}', '^9677'), ('968', 'Oman', '{11}', '^968[79]'), ('970', 'Palestine', '{12}', '^9705'), ('971', 'United Arab Emirates', '{12}', '^9715'), ('972', 'Israel', '{12}', '^9725'), ('973', 'Bahrain', '{11}', '^973[36]'), ('974', 'Qatar', '{11}', '^974[3567]'),
  ('975', 'Bhutan', '{11}', '^975[17]'), ('976', 'Mongolia', '{11}', null), ('977', 'Nepal', '{13}', '^9779'), ('992', 'Tajikistan', '{12}', null), ('993', 'Turkmenistan', '{11}', '^9936'), ('994', 'Azerbaijan', '{12}', null), ('995', 'Georgia', '{12}', '^9955'),
  ('996', 'Kyrgyzstan', '{12}', null), ('998', 'Uzbekistan', '{12}', null);
create function customer.phone_country(p_phone text) returns text language sql stable security definer set search_path to '' as $$
  -- The longest code that fits wins; a number that fits none says nothing.
  select d.country from customer.dial_codes d where p_phone ~ '^[0-9]{8,15}$' and d.prefix in (left(p_phone, 1), left(p_phone, 2), left(p_phone, 3), left(p_phone, 4))
     and length(p_phone) = any (d.digits) and (d.starts is null or p_phone ~ d.starts) order by length(d.prefix) desc limit 1; $$;

-- "Is none of" says nothing about a client whose country nobody knows.
alter table customer.field_catalog add column empty_is_unknown boolean not null default false;
comment on column customer.field_catalog.empty_is_unknown is '0653: "is none of" leaves out clients without a value.';
insert into customer.field_catalog (key, label, card, data_type, kind, expr, set_sql, sort_order, filterable, sortable, search_kind, meaning, place, empty_is_unknown) values
  ('phone_country', 'Country of the number', 'Contact', 'text', 'computed',
   'customer.phone_country((select ph.phone from customer.client_phones ph where ph.client_id = c.id and ph.kind = ''primary'' limit 1))',
   'select ph.client_id as id, customer.phone_country(ph.phone) as v from customer.client_phones ph where ph.kind = ''primary''',
   (select sort_order from customer.field_catalog where key = 'phone'), true, false, 'off',
   'The country the main number belongs to. Empty when the number does not have the length of a number there, so a mistyped number has none.', 'phone', true);
update customer.field_catalog set empty_is_unknown = true where key = 'country';
select pg_temp.edit('customer.table_condition', $a$    return case when p_node ->> 'op' in ('is_any_of', 'has_any_of') then '(' || v_part || ')' else 'not (' || v_part || ')' end;$a$,
$b$    return case when p_node ->> 'op' in ('is_any_of', 'has_any_of') then '(' || v_part || ')' else 'not (' || v_part || ')' || case when f.empty_is_unknown then format(' and nullif(btrim(%s), '''') is not null', f.expr) else '' end end;$b$);
select pg_temp.edit('customer.table_condition', $a$    return case when v_neg then 'not (' || v_part || ')' else v_part end;$a$,
$b$    return case when v_neg then 'not (' || v_part || ')' || case when f.empty_is_unknown and v_op in ('is_none_of', 'has_none_of') then format(' and c.id in (select s.id from (%s) s where nullif(btrim(s.v), '''') is not null)', f.set_sql) else '' end else v_part end;$b$);
select pg_temp.edit('customer.table_condition', $a$      when 'is_none_of' then format('(%s is null or lower(btrim(%s)) <> all (%L::text[]))', v_e, v_e, v_text)$a$,
$b$      when 'is_none_of' then case when f.empty_is_unknown then format('(nullif(btrim(%s), '''') is not null and lower(btrim(%s)) <> all (%L::text[]))', v_e, v_e, v_text) else format('(%s is null or lower(btrim(%s)) <> all (%L::text[]))', v_e, v_e, v_text) end$b$);

-- Birthdays and anniversaries: the day and month, whatever the year.
create function customer.next_occurrence(p_date date, p_from date) returns date language sql immutable set search_path to '' as $$
  -- 29 February is kept on 28 February in a year without one.
  select case when d >= p_from then d else (p_date + make_interval(years => extract(year from p_from)::integer - extract(year from p_date)::integer + 1))::date end
    from (select (p_date + make_interval(years => extract(year from p_from)::integer - extract(year from p_date)::integer))::date as d) x; $$;
select pg_temp.edit('customer.table_condition', $a$  if f.data_type = 'boolean' and v_op in ('is_true', 'is_false') then$a$,
$b$  if f.data_type = 'date' and v_op in ('in_this_month', 'in_next_month') then
    return format('extract(month from %s) = extract(month from (date_trunc(''month'', now() at time zone ''Asia/Kolkata'') + interval ''%s month''))', v_e, case v_op when 'in_this_month' then 0 else 1 end);
  end if;
  if f.data_type = 'date' and v_op = 'comes_in_days' then
    if coalesce(v_val #>> '{}', '') !~ '^\d{1,3}$' or (v_val #>> '{}')::integer > 366 then raise exception 'Give a number of days up to 366' using errcode = '22023'; end if;
    return format('customer.next_occurrence(%1$s, (now() at time zone ''Asia/Kolkata'')::date) <= (now() at time zone ''Asia/Kolkata'')::date + %2$s', v_e, (v_val #>> '{}')::integer);
  end if;
  if f.data_type = 'boolean' and v_op in ('is_true', 'is_false') then$b$);

-- ---------------------------------------------------------------- the rule
-- Every condition of a rule, at any depth.
create function customer.saved_rule_conditions(p_rule jsonb) returns table(field text, op text, value jsonb) language sql immutable set search_path to '' as $$
  select x ->> 'field', x ->> 'op', x -> 'value' from jsonb_path_query(p_rule, '$.** ? (@.type() == "object" && exists(@.field) && exists(@.op))') x; $$;
create function customer.saved_rule_terms(p_rule jsonb) returns setof jsonb language sql immutable set search_path to '' as $$
  select t from jsonb_path_query(p_rule, '$.** ? (@.type() == "object" && exists(@.data)).data') d cross join lateral jsonb_array_elements(case when jsonb_typeof(d) = 'array' then d else '[]' end) t; $$;
create function customer.saved_rule_sensitive(p_rule jsonb) returns boolean language sql stable set search_path to '' as $$
  select exists (select 1 from customer.saved_rule_conditions(p_rule) r join customer.field_catalog f on f.key = r.field and f.sensitive)
      or jsonb_path_exists(p_rule, '$.**.communities ? (@.size() > 0)')
      or exists (select 1 from customer.saved_rule_terms(p_rule) t join customer.field_catalog f on f.sensitive and f.ref_domain = split_part(t ->> 'value', ':', 1)); $$;
create function customer.saved_rule_dated(p_rule jsonb) returns boolean language sql immutable set search_path to '' as $$
  select jsonb_path_exists(p_rule, '$.** ? (exists(@.not_contacted_days) || exists(@.contacted_within_days) || @.follow_up_due == true)')
      or exists (select 1 from customer.saved_rule_conditions(p_rule) r where r.op in ('in_last_days', 'more_than_days_ago', 'in_next_days', 'in_this_month', 'in_next_month', 'comes_in_days')); $$;

-- What a rule cannot do any more, in plain words; null when it works. A rule whose field or value is gone must not
-- quietly find everyone or nobody.
create function customer.saved_rule_problem(p_rule jsonb) returns text language plpgsql stable security definer set search_path to '' as $$
declare r record; v text; v_before text := coalesce(current_setting('customer.company_run', true), '');
begin
  for r in select * from customer.saved_rule_conditions(p_rule) loop
    if not exists (select 1 from customer.field_catalog f where f.key = r.field and f.filterable) then return format('The field "%s" no longer exists.', replace(r.field, '_', ' ')); end if;
    if jsonb_typeof(r.value) = 'array' and exists (select 1 from customer.field_catalog f where f.key = r.field and f.code_expr is not null) then
      select x into v from jsonb_array_elements_text(r.value) x where x ~ '^[a-z][a-z0-9_]*:[a-z0-9]' and customer.ref_by_code(x) is null limit 1;
      if v is not null then return format('The value "%s" no longer exists.', replace(split_part(v, ':', 2), '-', ' ')); end if;
    end if;
  end loop;
  for r in select t from customer.saved_rule_terms(p_rule) t loop
    if r.t ->> 'mode' = 'value' and customer.ref_by_code(r.t ->> 'value') is null then return format('The value "%s" no longer exists.', coalesce(r.t ->> 'label', r.t ->> 'q', split_part(r.t ->> 'value', ':', 2))); end if;
    select o.place into v from customer.search_term_off(r.t) o where not exists (select 1 from customer.search_places p where p.key = o.place) limit 1;
    if v is not null then return format('The place "%s" that was switched off no longer exists.', replace(v, '_', ' ')); end if;
  end loop;
  begin
    perform set_config('customer.company_run', customer.run_tenant()::text || ':' || (select key::text from customer.company_run_key), true);
    perform customer.matching_sql(p_rule || '{"_sub": 1}');
    perform set_config('customer.company_run', v_before, true);
  exception when others then return left(sqlerrm, 200); end;
  return null;
end $$;

-- A person's choice about a client, and about the records merged into it: the newest one counts.
create function customer.saved_filter_hand(p_filter uuid) returns table(client_id uuid, added boolean) language sql stable security definer set search_path to '' as $$
  with recursive up as (
    select x.client_id as at, x.added, x.chosen_at, 0 as depth from customer.saved_filter_choices x where x.filter_id = p_filter
    union all select c.merged_into_client_id, u.added, u.chosen_at, u.depth + 1 from up u join customer.clients_all c on c.id = u.at where c.merged_into_client_id is not null and u.depth < 20)
  select distinct on (u.at) u.at, u.added from up u join customer.clients_all c on c.id = u.at and c.merged_into_client_id is null order by u.at, u.chosen_at desc; $$;

-- One saved filter this person may use, or a refusal that says why.
create function customer.saved_filter_for(p_id uuid, p_any boolean default false) returns customer.saved_filters language plpgsql stable security definer set search_path to '' as $$
declare f customer.saved_filters;
begin
  select * into f from customer.saved_filters s where s.id = p_id and s.tenant_id = customer.run_tenant() and (p_any or s.deleted_at is null);
  if f.id is null or (customer.company_run() is null and not f.shared and f.owner_id is distinct from (public.current_profile()).id) then raise exception 'This saved filter no longer exists' using errcode = '22023'; end if;
  if f.sensitive and not customer.run_may('customers.view_sensitive') then raise exception 'This saved filter uses a field you may not see' using errcode = '42501'; end if;
  return f;
end $$;

-- ---------------------------------------------------------------- one rule for who is shown
-- search_data_match can be asked about some clients only.
drop function customer.search_data_match(jsonb, text[], text[]);
create function customer.search_data_match(p_terms jsonb, p_scopes text[] default null, p_strengths text[] default null, p_client_ids uuid[] default null)
returns table(client_id uuid, level text, scopes text[], strength smallint) language sql stable security definer set search_path to '' as $$
  select m.client_id, case when m.strength <= 2 or m.strength in (4, 6) then 'confirmed' when m.strength = 3 then 'similar' when m.strength = 5 then 'related' else 'possible' end, m.scopes, m.strength
    from (select g.client_id, min(g.strength) as strength, array_agg(g.scope order by g.scope) as scopes
            from (select h.client_id, h.scope, min(h.strength) as strength from customer.search_data_hits(p_terms, p_scopes, p_client_ids, false, true) h group by h.client_id, h.scope) g group by g.client_id) m
   where p_strengths is null or customer.search_strength_key(m.strength) = any (p_strengths);
$$;

-- The members in force of the filters that keep clients out.
create function customer.kept_out_gens(p_without uuid default null) returns bigint[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(f.gen), '{}') from customer.saved_filters f where f.tenant_id = customer.run_tenant() and f.keep_out and f.deleted_at is null and f.problem is null and f.gen is not null and f.id is distinct from p_without; $$;

select pg_temp.edit('customer.matching_sql', $a$  v_has_problems boolean := jsonb_typeof(r -> 'data_problems')$a$, $b$  v_sub integer := coalesce((r ->> '_sub')::integer, 0); v_ids uuid[]; v_gens bigint[]; v_saved customer.saved_filters; v_each record; v_any text[] := '{}'; v_problems_too boolean := false;
  v_has_problems boolean := jsonb_typeof(r -> 'data_problems')$b$);
select pg_temp.edit('customer.matching_sql', $a$  if v_view is not null then v_where := v_where || format(' and c.franchise_group_id = any (%L::uuid[])', v_view); end if;$a$,
$b$  if v_sub > 0 and customer.company_run() is not null then v_view := null; end if;
  if v_view is not null then v_where := v_where || format(' and c.franchise_group_id = any (%L::uuid[])', v_view); end if;
  -- 0653: inside a saved filter a chosen franchise is that franchise, whoever looks.
  if v_sub > 0 and r ->> 'franchise' ~ '^[0-9a-f-]{36}$' then v_where := v_where || format(' and c.franchise_group_id = %L', r ->> 'franchise'); end if;
  if v_sub > 5 then raise exception 'A saved filter is nested too deeply' using errcode = '22023'; end if;
  -- Only some clients (a check of those that changed, one step of a count).
  if jsonb_typeof(r -> '_ids') = 'array' then
    v_ids := array(select z::uuid from jsonb_array_elements_text(r -> '_ids') z); v_where := v_where || format(' and c.id = any (%L::uuid[])', v_ids); end if;$b$);
select pg_temp.edit('customer.matching_sql', $a$format(' join customer.search_data_match(%L::jsonb, %L::text[], %L::text[]) mr on mr.client_id = c.id',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'), customer.search_strengths(r -> 'search_strengths'));$a$,
$b$format(' join customer.search_data_match(%L::jsonb, %L::text[], %L::text[], %L::uuid[]) mr on mr.client_id = c.id',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'), customer.search_strengths(r -> 'search_strengths'), v_ids);$b$);
select pg_temp.edit('customer.matching_sql', $a$  -- Data problems: only the kind asked for,$a$,
$b$  -- 0653: searches inside this one, and saved filters. Each is the whole rule asked again.
  for v_each in select k, s from unnest(array['all', 'none']) k cross join lateral jsonb_array_elements(case when jsonb_typeof(r -> k) = 'array' then r -> k else '[]' end) s loop
    v_where := v_where || case v_each.k when 'none' then ' and c.id not in ' else ' and c.id in ' end || '(select c.id from ' || customer.matching_sql(v_each.s || jsonb_build_object('_sub', v_sub + 1) || case when v_ids is null then '{}'::jsonb else jsonb_build_object('_ids', r -> '_ids') end) || ')';
    v_problems_too := v_problems_too or (v_each.k = 'all' and customer.saved_rule_with_problems(v_each.s));
  end loop;
  if jsonb_typeof(r -> 'any') = 'array' and jsonb_array_length(r -> 'any') > 0 then
    for v_each in select s from jsonb_array_elements(r -> 'any') s loop
      v_any := v_any || ('c.id in (select c.id from ' || customer.matching_sql(v_each.s || jsonb_build_object('_sub', v_sub + 1) || case when v_ids is null then '{}'::jsonb else jsonb_build_object('_ids', r -> '_ids') end) || ')');
      v_problems_too := v_problems_too or customer.saved_rule_with_problems(v_each.s);
    end loop;
    v_where := v_where || ' and (' || array_to_string(v_any, ' or ') || ')'; v_any := '{}';
  end if;
  for v_each in select k, z::uuid as id from unnest(array['saved', 'saved_not']) k cross join lateral jsonb_array_elements_text(case when jsonb_typeof(r -> k) = 'array' then r -> k else '[]' end) z loop
    v_saved := customer.saved_filter_for(v_each.id);
    if v_saved.problem is not null or customer.saved_rule_problem(v_saved.rule) is not null then raise exception 'The saved filter "%" does not work any more: %', v_saved.name, coalesce(v_saved.problem, customer.saved_rule_problem(v_saved.rule)) using errcode = '22023'; end if;
    -- The question asked again, with what people decided about single clients.
    v_filter := format('((c.id in (select c.id from %s) or c.id in (select h.client_id from customer.saved_filter_hand(%L) h where h.added)) and c.id not in (select h.client_id from customer.saved_filter_hand(%L) h where not h.added))',
      customer.matching_sql(v_saved.rule || jsonb_build_object('_sub', v_sub + 1)), v_saved.id, v_saved.id);
    if v_each.k = 'saved' then v_any := v_any || v_filter; v_problems_too := v_problems_too or customer.saved_rule_with_problems(v_saved.rule); else v_where := v_where || ' and not ' || v_filter; end if;
  end loop;
  if cardinality(v_any) > 0 then v_where := v_where || ' and (' || array_to_string(v_any, ' or ') || ')'; end if;
  -- Clients kept out of All clients by a saved filter: shown when that is asked for, when a saved filter is chosen, and to
  -- anyone who looks for one exactly (a number, a client ID).
  if v_sub = 0 and cardinality(v_any) = 0 and not coalesce((r ->> 'show_kept_out')::boolean, false) and not customer.search_is_lookup(v_q) then
    v_gens := customer.kept_out_gens(nullif(r ->> '_without', '')::uuid);
    if cardinality(v_gens) > 0 then v_where := v_where || format(' and not exists (select 1 from customer.saved_filter_members m where m.client_id = c.id and m.gen = any (%L::bigint[]) and m.is_out)', v_gens); end if;
  end if;

  -- Data problems: only the kind asked for,$b$);
select pg_temp.edit('customer.matching_sql', $a$  elsif v_q = '' and not coalesce((r ->> 'include_data_problems')::boolean, false)$a$, $b$  elsif v_q = '' and not v_problems_too and not coalesce((r ->> 'include_data_problems')::boolean, false)$b$);
-- Whether a rule asks for clients with data problems too.
create function customer.saved_rule_with_problems(p_rule jsonb) returns boolean language sql immutable set search_path to '' as $$
  select coalesce((p_rule ->> 'include_data_problems')::boolean, false) or btrim(coalesce(p_rule ->> 'q', '')) <> '' or (jsonb_typeof(p_rule -> 'data_problems') = 'array' and jsonb_array_length(p_rule -> 'data_problems') > 0)
      or customer.filter_mentions(p_rule -> 'filter', 'data_problems') or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_rule -> 'all') = 'array' then p_rule -> 'all' else '[]' end || case when jsonb_typeof(p_rule -> 'any') = 'array' then p_rule -> 'any' else '[]' end) s where customer.saved_rule_with_problems(s)); $$;

-- The strength counts follow the same clients.
do $$ declare v text; w text; begin
  v := pg_get_functiondef('public.customer_search_data_counts__unmasked(jsonb,text,boolean)'::regprocedure);
  w := replace(v, 'p_include_data_problems boolean DEFAULT false)', 'p_include_data_problems boolean DEFAULT false, p_request jsonb DEFAULT NULL::jsonb)');
  w := replace(w, 'v_view := customer.franchises_in_view(p_franchise);', 'v_view := customer.franchises_in_view(coalesce(p_request ->> ''franchise'', p_franchise));
  -- 0653: with a request, the clients its other filters leave; clients kept out of All clients are not counted either way.
  execute ''select coalesce(array_agg(c.id), ''''{}'''') from '' || customer.matching_sql(coalesce(p_request - ''data'' - ''search_scopes'' - ''search_strengths'', ''{}'') || jsonb_build_object(''franchise'', coalesce(p_request ->> ''franchise'', p_franchise, ''''), ''include_data_problems'', true)) into v_base;');
  w := replace(w, 'v_matched uuid[];', 'v_matched uuid[]; v_base uuid[];');
  w := replace(w, 'and c.id in (select s.client_id from s)', 'and c.id in (select s.client_id from s) and c.id in (select b from unnest(v_base) b)');
  w := replace(w, '           where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view))
             and customer.data_problem_shown', '           where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view)) and c.id in (select z from unnest(v_base) z)
             and customer.data_problem_shown');
  if (length(w) - length(replace(w, 'v_base', ''))) / 6 <> 4 then raise exception '0653: customer_search_data_counts has changed; review the patch'; end if;
  drop function public.customer_search_data_counts(jsonb, text, boolean); drop function public.customer_search_data_counts__unmasked(jsonb, text, boolean);
  execute w;
  -- The list's header and filter lists: without the clients kept out, unless everyone is asked for.
  v := pg_get_functiondef('public.customer_list_filters__unmasked(text)'::regprocedure);
  w := replace(v, 'p_franchise text DEFAULT NULL::text)', 'p_franchise text DEFAULT NULL::text, p_everyone boolean DEFAULT false)');
  w := replace(w, 'declare v_tenant uuid;', 'declare v_gens bigint[] := customer.kept_out_gens(); v_tenant uuid;');
  w := replace(w, 'from customer.clients where tenant_id = v_tenant and archived_at is null and (v_view is null or franchise_group_id = any (v_view))),',
    'from customer.clients c where tenant_id = v_tenant and archived_at is null and (v_view is null or franchise_group_id = any (v_view))
       and (p_everyone or cardinality(v_gens) = 0 or not exists (select 1 from customer.saved_filter_members m where m.client_id = c.id and m.gen = any (v_gens) and m.is_out))),');
  w := replace(w, 'return (with customer_list_base', 'return customer.kept_out_summary(v_view) || (with customer_list_base');
  if (length(w) - length(replace(w, 'v_gens', ''))) / 6 <> 3 or strpos(w, 'kept_out_summary') = 0 then raise exception '0653: customer_list_filters has changed; review the patch'; end if;
  drop function public.customer_list_filters(text); drop function public.customer_list_filters__unmasked(text);
  execute w;
end $$;

-- "703 clients from 2 saved filters are kept out of this list." A filter with a sensitive field is not named to people without
-- that permission, and its clients are not counted for them.
create function customer.kept_out_summary(p_view uuid[]) returns jsonb language sql stable security definer set search_path to '' as $$
  with f as (select s.id, s.name, s.gen from customer.saved_filters s where s.gen = any (customer.kept_out_gens()) and (not s.sensitive or customer.run_may('customers.view_sensitive'))),
  m as (select x.client_id, x.gen from customer.saved_filter_members x join customer.clients c on c.id = x.client_id where x.gen in (select gen from f) and x.is_out and c.archived_at is null and (p_view is null or c.franchise_group_id = any (p_view)))
  select case when cardinality(customer.kept_out_gens()) = 0 then '{}'::jsonb else jsonb_build_object('kept_out', jsonb_build_object('clients', (select count(distinct client_id) from m),
    'filters', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'clients', (select count(*) from m where m.gen = f.gen)) order by f.name), '[]') from f),
    'hidden', cardinality(customer.kept_out_gens()) - (select count(*) from f))) end; $$;

-- ---------------------------------------------------------------- members of the filters that keep clients out
-- Runs something with company-wide rights and puts back what was set.
create function customer.saved_filter_matches(p_filter customer.saved_filters, p_ids uuid[]) returns table(client_id uuid, is_out boolean, by_rule boolean)
language plpgsql volatile security definer set search_path to '' as $$
declare v_before text := coalesce(current_setting('customer.company_run', true), '');
begin
  perform set_config('customer.company_run', p_filter.tenant_id::text || ':' || (select k.key::text from customer.company_run_key k), true);
  return query execute format($q$
    with rule as (select c.id, c.segment = 'buyer' as bought from %s), hand as (select h.client_id, h.added from customer.saved_filter_hand(%L) h where %s)
    select r.id, not (%L::boolean and r.bought) or exists (select 1 from hand h where h.client_id = r.id and h.added), true from rule r where r.id not in (select h.client_id from hand h where not h.added)
    union all select h.client_id, true, false from hand h join customer.clients c on c.id = h.client_id and c.archived_at is null and c.merged_into_client_id is null and c.tenant_id = %L where h.added and h.client_id not in (select r.id from rule r) $q$,
    customer.matching_sql(p_filter.rule || jsonb_build_object('_sub', 1) || case when p_ids is null then '{}'::jsonb else jsonb_build_object('_ids', to_jsonb(p_ids)) end), p_filter.id,
    case when p_ids is null then 'true' else format('h.client_id = any (%L::uuid[])', p_ids) end, p_filter.keep_buyers, p_filter.tenant_id);
  perform set_config('customer.company_run', v_before, true);
end $$;

-- Where the rule matched these clients: "place: Email, Runo calling", "word: expo".
create function customer.saved_filter_via(p_filter customer.saved_filters, p_ids uuid[]) returns table(client_id uuid, via text[])
language plpgsql volatile security definer set search_path to '' as $$
declare v_before text := coalesce(current_setting('customer.company_run', true), ''); v_terms jsonb := (select jsonb_agg(t) from customer.saved_rule_terms(p_filter.rule) t); v_places text; v_words text;
begin
  if v_terms is null or coalesce(cardinality(p_ids), 0) = 0 then return; end if;
  perform set_config('customer.company_run', p_filter.tenant_id::text || ':' || (select k.key::text from customer.company_run_key k), true);
  select string_agg(x, ' union all ') into v_words from customer.search_hits_sql(v_terms, null, true, false, 'facts') x;
  if v_words is not null then
    return query execute format($q$
      with h(client_id, fact_id, scope, strength, how, plan_no, words) as (%s),
      f as (select h.client_id, h.words, f.words as fact_words, f.sources, ps.places, coalesce(fp.place, case when f.scope = 'sheet' then 'sheet' else 'other' end) as place
              from h join customer.search_facts_all f on f.id = h.fact_id left join customer.search_place_sets ps on ps.id = f.place_set left join customer.search_field_places fp on fp.key = f.field_key),
      v as (
        select f.client_id, 'place|' || p.place || '|' || coalesce((select string_agg(distinct coalesce(s.label, z), ', ') from unnest(f.sources) z left join customer.sources s on s.source = z), customer.search_profile_label()) as v
          from f cross join lateral (select f.places[i] as place from generate_series(1, 4) i where f.places is not null and f.places[i] is not null
                                        and exists (select 1 from unnest(f.words) w where f.fact_words @@ (quote_literal(w) || ':' || chr(64 + i))::tsquery)
                                     union all select f.place where f.places is null) p
        union all select f.client_id, 'word|' || w from f cross join lateral unnest(f.words) w where w ~ '[a-z]')
      select v.client_id, array_agg(distinct v.v) from v group by v.client_id $q$, v_words) using p_ids;
  end if;
  perform set_config('customer.company_run', v_before, true);
end $$;

-- Puts some clients right in one set of members. p_count: part of a full count, so everything it finds is known.
create function customer.saved_filter_put(p_filter customer.saved_filters, p_gen bigint, p_ids uuid[], p_count boolean) returns integer
language plpgsql volatile security definer set search_path to '' as $$
declare v_all uuid[]; v_out uuid[]; v_ruled uuid[]; v_in uuid[]; v_known text[];
begin
  select coalesce(array_agg(n.client_id), '{}'), coalesce(array_agg(n.client_id) filter (where n.is_out), '{}'), coalesce(array_agg(n.client_id) filter (where n.by_rule), '{}') into v_all, v_out, v_ruled from customer.saved_filter_matches(p_filter, p_ids) n;
  delete from customer.saved_filter_members_all m where m.gen = p_gen and (p_ids is null or m.client_id = any (p_ids)) and m.client_id not in (select unnest(v_all));
  update customer.saved_filter_members_all m set is_out = not m.is_out where m.gen = p_gen and m.client_id in (select unnest(v_all)) and m.is_out <> (m.client_id in (select unnest(v_out)));
  v_in := array(select x from unnest(v_all) x where not exists (select 1 from customer.saved_filter_members_all m where m.gen = p_gen and m.client_id = x));
  if cardinality(v_in) > 0 then
    insert into customer.saved_filter_members_all (gen, client_id, filter_id, is_out, via, fresh)
    select p_gen, n.client_id, p_filter.id, n.client_id in (select unnest(v_out)), coalesce(w.via, '{}'), not p_count and n.client_id in (select unnest(v_ruled)) and exists (select 1 from unnest(w.via) x where x <> all (p_filter.known))
      from unnest(v_in) n(client_id) left join customer.saved_filter_via(p_filter, v_in) w on w.client_id = n.client_id
    on conflict do nothing;
    if p_count then
      select array_agg(distinct x) into v_known from customer.saved_filter_members_all m cross join lateral unnest(m.via) x where m.gen = p_gen and m.client_id = any (v_in);
      update customer.saved_filters_all set known = array(select distinct x from unnest(known || coalesce(v_known, '{}')) x) where id = p_filter.id;
    end if;
  end if;
  return cardinality(v_all);
end $$;

-- Starts a count; the members in force stay until it is done. `p_fresh_start`: the rule changed, so what is known starts again.
create function customer.saved_filter_count_start(p_id uuid, p_fresh_start boolean) returns void language sql security definer set search_path to '' as $$
  update customer.saved_filters_all f set next_gen = nextval('customer.saved_filter_gen'), next_cursor = null, next_done = 0,
         next_total = (select count(*) from customer.clients_all c where c.tenant_id = f.tenant_id and c.book = f.book and c.archived_at is null and c.merged_into_client_id is null),
         known = case when p_fresh_start then '{}' else known end
   where f.id = p_id and f.keep_out and f.deleted_at is null and f.problem is null; $$;

create function customer.saved_filter_count_step(p_id uuid, p_size integer) returns boolean language plpgsql security definer set search_path to '' as $$
declare f customer.saved_filters; v_ids uuid[];
begin
  select * into f from customer.saved_filters_all where id = p_id for update;
  if f.next_gen is null then return true; end if;
  v_ids := array(select c.id from customer.clients_all c where c.tenant_id = f.tenant_id and c.book = f.book and c.archived_at is null and c.merged_into_client_id is null and (f.next_cursor is null or c.id > f.next_cursor) order by c.id limit p_size);
  if cardinality(v_ids) > 0 then
    perform customer.saved_filter_put(f, f.next_gen, v_ids, true);
    update customer.saved_filters_all set next_cursor = v_ids[cardinality(v_ids)], next_done = next_done + cardinality(v_ids) where id = p_id;
  end if;
  if cardinality(v_ids) < p_size then
    -- All counted: the new members take over at once.
    update customer.saved_filters_all set gen = next_gen, next_gen = null, next_cursor = null, counted_at = now() where id = p_id;
    return true;
  end if;
  return false;
end $$;

-- Clients that changed: they join or leave.
create function customer.saved_filters_check(p_ids uuid[]) returns void language plpgsql security definer set search_path to '' as $$
declare f customer.saved_filters; g bigint;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return; end if;
  for f in select * from customer.saved_filters where keep_out and deleted_at is null and problem is null loop
    foreach g in array array_remove(array[f.gen, f.next_gen], null) loop perform customer.saved_filter_put(f, g, p_ids, false); end loop;
  end loop;
end $$;

create function customer.saved_filter_notice() returns trigger language plpgsql security definer set search_path to '' as $$
declare v uuid; n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end; o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end; k text := case when tg_table_name = 'clients_all' then 'id' else 'client_id' end;
begin
  if tg_op = 'UPDATE' and (n - 'updated_at') = (o - 'updated_at') then return null; end if;
  if not exists (select 1 from customer.saved_filters_all where keep_out and deleted_at is null) then return null; end if;
  for v in select distinct x::uuid from unnest(array[n ->> k, case when tg_op = 'UPDATE' and tg_table_name <> 'clients_all' then o ->> k end, case when tg_op = 'DELETE' and tg_table_name <> 'clients_all' then o ->> k end,
                                                    case when tg_table_name = 'clients_all' then o ->> 'merged_into_client_id' end, case when tg_table_name = 'clients_all' then n ->> 'merged_into_client_id' end]) x where x is not null loop
    insert into customer.saved_filter_queue (client_id) select v where exists (select 1 from customer.clients_all c where c.id = v) on conflict (client_id) do update set queued_at = clock_timestamp();
  end loop;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['clients_all', 'client_answers_all', 'client_phones_all', 'client_names_all', 'follow_ups_all'] loop
    execute format('create trigger saved_filter_notice after insert or update or delete on customer.%I for each row execute function customer.saved_filter_notice()', t);
  end loop;
end $$;
-- A client that was just indexed is checked against its new words.
select pg_temp.edit('customer.search_build', '  delete from customer.search_queue where id = any (v_done);', '  delete from customer.search_queue where id = any (v_done);
  if exists (select 1 from customer.saved_filters_all where keep_out and deleted_at is null) then
    insert into customer.saved_filter_queue (client_id) select c.id from customer.clients_all c where c.id = any (p_ids) on conflict (client_id) do update set queued_at = clock_timestamp();
  end if;');
-- A person''s own change is seen at once.
create or replace function customer.search_index_now(p_client_id uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_client_id is null then return; end if;
  perform customer.search_build(array[p_client_id]);
  perform customer.saved_filters_check(array[p_client_id]);
  delete from customer.saved_filter_queue where client_id = p_client_id;
end $$;

-- A filter that cannot work any more is switched off; its clients come back and its people are told.
create function customer.saved_filter_off(p_id uuid, p_problem text) returns void language plpgsql security definer set search_path to '' as $$
declare f customer.saved_filters;
begin
  update customer.saved_filters_all set problem = p_problem, next_gen = null, updated_at = now() where id = p_id and problem is null returning * into f;
  if f.id is null then return; end if;
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  select f.tenant_id, u, 'customer_saved_filter_off', 'Saved filter switched off', left(format('"%s" does not work any more: %s%s', f.name, p_problem, case when f.keep_out then ' Its clients are back in All clients.' else '' end), 500), '/crm/master'
    from (select f.owner_id as u union select h.by::uuid from (select x ->> 'by' as by from jsonb_array_elements(f.history) x) h where h.by is not null) z join public.user_profiles p on p.id = z.u and p.account_status = 'active';
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value) values (f.tenant_id, null, 'customer_saved_filter_switched_off', 'customer', f.id, jsonb_build_object('name', f.name, 'problem', p_problem));
end $$;

-- Every minute, for at most 15 seconds: changed clients first, then one filter''s count a step at a time, then old members.
create function public.customer_saved_filters_pass() returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_until timestamptz := clock_timestamp() + interval '15 seconds'; v_ids uuid[]; f record; v_problem text; v_checked integer := 0; v_steps integer := 0; v_seen timestamptz; v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not customer.search_jobs_may_run() then return jsonb_build_object('skipped', 'paused or read-only'); end if;
  if not pg_try_advisory_xact_lock(653, 1) then return jsonb_build_object('skipped', 'busy'); end if;
  perform set_config('lock_timeout', '2s', true);
  if not exists (select 1 from customer.saved_filters where keep_out and deleted_at is null) then
    delete from customer.saved_filter_queue;
  end if;
  for f in select * from customer.saved_filters where deleted_at is null and problem is null and (keep_out or updated_at < now() - interval '1 day') order by keep_out desc, updated_at limit 40 loop
    v_problem := customer.saved_filter_problem_for(f.tenant_id, f.rule);
    if v_problem is not null then perform customer.saved_filter_off(f.id, v_problem); end if;
  end loop;
  -- A rule about dates is counted again once a day.
  for f in select id from customer.saved_filters where keep_out and dated and deleted_at is null and problem is null and next_gen is null and (counted_at at time zone 'Asia/Kolkata')::date < v_day loop
    perform customer.saved_filter_count_start(f.id, false);
  end loop;
  while clock_timestamp() < v_until loop
    -- Clients queued again while they are checked stay queued.
    v_seen := clock_timestamp();
    v_ids := array(select q.client_id from customer.saved_filter_queue q order by q.queued_at limit 200);
    exit when cardinality(v_ids) = 0;
    perform customer.saved_filters_check(v_ids);
    delete from customer.saved_filter_queue q where q.client_id = any (v_ids) and q.queued_at <= v_seen;
    v_checked := v_checked + cardinality(v_ids);
  end loop;
  while clock_timestamp() < v_until loop
    select id into f from customer.saved_filters where next_gen is not null and deleted_at is null order by next_done desc, id limit 1;
    exit when f.id is null;
    perform customer.saved_filter_count_step(f.id, 2000); v_steps := v_steps + 1;
  end loop;
  delete from customer.saved_filter_members_all m where m.ctid in (
    select x.ctid from customer.saved_filter_members_all x where not exists (select 1 from customer.saved_filters_all s where s.id = x.filter_id and x.gen in (s.gen, s.next_gen)) limit 5000);
  return jsonb_build_object('checked', v_checked, 'steps', v_steps);
end $$;
create function customer.saved_filter_problem_for(p_tenant uuid, p_rule jsonb) returns text language plpgsql volatile security definer set search_path to '' as $$
declare v_before text := coalesce(current_setting('customer.company_run', true), ''); v text;
begin
  perform set_config('customer.company_run', p_tenant::text || ':' || (select k.key::text from customer.company_run_key k), true);
  v := customer.saved_rule_problem(p_rule);
  perform set_config('customer.company_run', v_before, true);
  return v;
end $$;

-- ---------------------------------------------------------------- what people do
create function customer.saved_filter_actor() returns public.user_profiles language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  a := public.current_profile();
  if a.id is null then raise exception 'Section access denied' using errcode = '42501'; end if;
  return a;
end $$;

-- What is kept of a request: what was asked, not how it was shown. Chosen saved filters become part of the rule.
create function customer.saved_rule_from(p_request jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb := coalesce(p_request, '{}') - array['sort', 'columns', 'codes', 'except_codes', 'limit', 'offset', 'show_kept_out', 'skip_do_not_call', 'only_with_phone', 'saved', 'saved_not', '_ids', '_sub', '_without'];
  k text; v_rules jsonb; v_home uuid;
begin
  foreach k in array array['saved', 'saved_not'] loop
    if jsonb_typeof(p_request -> k) = 'array' and jsonb_array_length(p_request -> k) > 0 then
      select jsonb_agg((customer.saved_filter_for(x::uuid)).rule) into v_rules from jsonb_array_elements_text(p_request -> k) x;
      if k = 'saved_not' then r := r || jsonb_build_object('none', coalesce(r -> 'none', '[]') || v_rules);
      elsif jsonb_array_length(v_rules) = 1 then r := r || jsonb_build_object('all', coalesce(r -> 'all', '[]') || v_rules);
      else r := r || jsonb_build_object('all', coalesce(r -> 'all', '[]') || jsonb_build_array(jsonb_build_object('franchise', 'all', 'any', v_rules))); end if;
    end if;
  end loop;
  -- "My franchise" is a different one for everybody.
  if coalesce(r ->> 'franchise', '') !~ '^([0-9a-f-]{36}|all)$' then
    select b.franchise_group_id into v_home from public.current_profile() p join public.branches b on b.id = p.branch_id;
    r := r || jsonb_build_object('franchise', coalesce(v_home::text, 'all'));
  end if;
  if (r - 'franchise' - 'include_data_problems') = '{}'::jsonb and r ->> 'franchise' = 'all' then raise exception 'Search or filter something first' using errcode = '22023'; end if;
  if length(r::text) > 60000 then raise exception 'This search is too long to save' using errcode = '22023'; end if;
  return r;
end $$;

create function customer.saved_filter_json(f customer.saved_filters, p_me uuid, p_manage boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'shared', f.shared, 'mine', f.owner_id = p_me, 'owner', (select employee_name from public.user_profiles where id = f.owner_id), 'keep_out', f.keep_out, 'version', f.version,
      'locked', f.sensitive and not public.has_permission('customers.view_sensitive'))
    || case when f.sensitive and not public.has_permission('customers.view_sensitive') then '{}'::jsonb else jsonb_build_object('rule', f.rule, 'keep_buyers', f.keep_buyers, 'dated', f.dated, 'problem', f.problem,
      'can_change', case when f.shared then p_manage else f.owner_id = p_me end,
      'counting', case when f.next_gen is not null then jsonb_build_object('done', f.next_done, 'total', f.next_total, 'first', f.gen is null) end,
      'fresh', case when f.keep_out and f.gen is not null and p_manage then (select count(*) from customer.saved_filter_members m where m.gen = f.gen and m.fresh) else 0 end) end; $$;

create function public.customer_saved_filters__unmasked() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); v_manage boolean := public.has_permission('customers.manage_saved_filters');
begin
  return jsonb_build_object('can_manage', v_manage, 'filters', coalesce((select jsonb_agg(customer.saved_filter_json(f, a.id, v_manage) order by f.shared desc, lower(f.name)) from customer.saved_filters f
    where f.tenant_id = a.tenant_id and f.deleted_at is null and (f.shared or f.owner_id = a.id)), '[]'),
    'deleted', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'version', f.version, 'at', f.deleted_at) order by f.deleted_at desc) from customer.saved_filters f
      where f.tenant_id = a.tenant_id and f.deleted_at > now() - interval '30 days' and case when f.shared then v_manage else f.owner_id = a.id end), '[]'));
end $$;

-- Today's counts of a few saved filters, for this person and franchise.
create function public.customer_saved_filter_counts__unmasked(p_ids uuid[], p_franchise text default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_id uuid; v_n bigint; v_out jsonb := '{}';
begin
  perform customer.saved_filter_actor();
  if coalesce(cardinality(p_ids), 0) > 5 then raise exception 'Ask for up to 5 at a time' using errcode = '22023'; end if;
  foreach v_id in array p_ids loop
    begin
      execute 'select count(*) from ' || customer.matching_sql(jsonb_build_object('franchise', p_franchise, 'saved', jsonb_build_array(v_id))) into v_n;
      v_out := v_out || jsonb_build_object(v_id::text, v_n);
    -- One that does not work any more has no count; the list says why.
    exception when sqlstate '22023' or insufficient_privilege then v_out := v_out || jsonb_build_object(v_id::text, null); end;
  end loop;
  return v_out;
end $$;

-- What saving would do, before it is done.
create function public.customer_saved_filter_preview__unmasked(p_request jsonb, p_id uuid default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_rule jsonb; v_clients bigint; v_bought bigint; v_main bigint; v_leave bigint; v_leave_lead bigint; v_hand text := 'false'; v_not text := 'true'; v_problem text; v_everyone jsonb := jsonb_build_object('franchise', coalesce(p_request ->> 'franchise', 'all'));
begin
  perform customer.saved_filter_actor();
  v_rule := customer.saved_rule_from(p_request); v_problem := customer.saved_rule_problem(v_rule);
  if v_problem is not null then return jsonb_build_object('problem', v_problem); end if;
  if p_id is not null then
    perform customer.saved_filter_for(p_id);
    v_hand := format('c.id in (select h.client_id from customer.saved_filter_hand(%L) h where h.added)', p_id); v_not := format('c.id not in (select h.client_id from customer.saved_filter_hand(%L) h where not h.added)', p_id);
  end if;
  execute format('with rule as materialized (select c.id from %s), found as materialized (select c.id, c.segment = ''buyer'' as bought from customer.clients c where (c.id in (select id from rule) or %s) and %s and c.archived_at is null and c.merged_into_client_id is null),
                       main as materialized (select c.id from %s)
                  select (select count(*) from found), (select count(*) from found where bought), (select count(*) from main), (select count(*) from main where id in (select id from found)), (select count(*) from main where id in (select id from found where not bought))',
    customer.matching_sql(v_rule || '{"_sub": 1}'), v_hand, v_not, customer.matching_sql(v_everyone || jsonb_strip_nulls(jsonb_build_object('_without', p_id)))) into v_clients, v_bought, v_main, v_leave, v_leave_lead;
  return jsonb_build_object('clients', v_clients, 'bought', v_bought, 'all_clients', v_main, 'after', v_main - v_leave, 'after_keeping_buyers', v_main - v_leave_lead,
    'sensitive', customer.saved_rule_sensitive(v_rule), 'dated', customer.saved_rule_dated(v_rule));
end $$;

create function customer.saved_filter_write(p_filter customer.saved_filters_all, p_change text, p_actor public.user_profiles, p_recount boolean, p_fresh_start boolean) returns void language plpgsql security definer set search_path to '' as $$
declare v_n integer; f customer.saved_filters;
begin
  update customer.saved_filters_all set name = p_filter.name, rule = p_filter.rule, shared = p_filter.shared, keep_out = p_filter.keep_out, keep_buyers = p_filter.keep_buyers, deleted_at = p_filter.deleted_at, problem = p_filter.problem,
         sensitive = customer.saved_rule_sensitive(p_filter.rule), dated = customer.saved_rule_dated(p_filter.rule), version = p_filter.version, updated_at = now(),
         history = history || jsonb_build_object('version', p_filter.version, 'at', now(), 'by', p_actor.id, 'change', p_change, 'name', p_filter.name, 'rule', p_filter.rule, 'shared', p_filter.shared, 'keep_out', p_filter.keep_out, 'keep_buyers', p_filter.keep_buyers, 'deleted', p_filter.deleted_at is not null),
         gen = case when p_filter.keep_out and p_filter.deleted_at is null then gen end, next_gen = case when p_filter.keep_out and p_filter.deleted_at is null and not p_recount then next_gen end
   where id = p_filter.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (p_filter.tenant_id, p_actor.id, 'customer_saved_filter_' || p_change, 'customer', p_filter.id, jsonb_build_object('name', p_filter.name, 'shared', p_filter.shared, 'keep_out', p_filter.keep_out, 'keep_buyers', p_filter.keep_buyers, 'rule', p_filter.rule, 'version', p_filter.version));
  if p_recount and p_filter.keep_out and p_filter.deleted_at is null then perform customer.saved_filter_count_start(p_filter.id, p_fresh_start); end if;
end $$;

create function customer.saved_filter_limits(p_filter customer.saved_filters_all) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if p_filter.shared and (select count(*) from customer.saved_filters_all s where s.tenant_id = p_filter.tenant_id and s.shared and s.deleted_at is null and s.id <> p_filter.id) >= 100 then raise exception 'There are already 100 saved filters for everyone. Delete one first.' using errcode = '22023'; end if;
  if not p_filter.shared and (select count(*) from customer.saved_filters_all s where s.owner_id = p_filter.owner_id and not s.shared and s.deleted_at is null and s.id <> p_filter.id) >= 100 then raise exception 'You already have 100 saved filters. Delete one first.' using errcode = '22023'; end if;
  if p_filter.keep_out and (select count(*) from customer.saved_filters_all s where s.tenant_id = p_filter.tenant_id and s.keep_out and s.deleted_at is null and s.id <> p_filter.id) >= 20 then raise exception 'At most 20 saved filters can keep clients out of All clients. Switch one off first.' using errcode = '22023'; end if;
  if exists (select 1 from customer.saved_filters_all s where s.tenant_id = p_filter.tenant_id and s.deleted_at is null and s.id <> p_filter.id and lower(s.name) = lower(p_filter.name) and s.shared = p_filter.shared and (s.shared or s.owner_id = p_filter.owner_id)) then
    raise exception 'There is already a saved filter called "%"', p_filter.name using errcode = '22023'; end if;
end $$;

-- Saves a new filter or a change to one: {id, version, name, request, shared, keep_out, keep_buyers, expect}. What is not sent
-- stays. A small filter takes effect at once; a large one is counted in the background.
create function public.customer_saved_filter_save__unmasked(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); v_manage boolean := public.has_permission('customers.manage_saved_filters'); f customer.saved_filters_all; o customer.saved_filters_all; v_change text; v_problem text; v_n bigint; v_recount boolean; x customer.saved_filters;
begin
  perform pg_advisory_xact_lock(hashtextextended('customer_saved_filters:' || a.tenant_id::text, 0));
  if p ->> 'id' is not null then
    x := customer.saved_filter_for((p ->> 'id')::uuid);
    select * into f from customer.saved_filters_all where id = x.id for update;
    if (case when f.shared then not v_manage else f.owner_id <> a.id end) then raise exception 'Changing this saved filter is not allowed for you' using errcode = '42501'; end if;
    if (p ->> 'version')::integer is distinct from f.version then raise exception 'Someone changed this saved filter meanwhile. Open it again.' using errcode = 'PT409'; end if;
    o := f;
  else
    insert into customer.saved_filters_all (tenant_id, owner_id, name, rule) values (a.tenant_id, a.id, left(btrim(coalesce(p ->> 'name', '-')) || ' ', 60), customer.saved_rule_from(p -> 'request')) returning * into f;
    f.version := 0;
  end if;
  if p ? 'name' then
    f.name := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g'));
    if length(f.name) not between 1 and 60 then raise exception 'Give it a name of up to 60 characters' using errcode = '22023'; end if;
  end if;
  if p ? 'request' then f.rule := customer.saved_rule_from(p -> 'request'); end if;
  f.shared := coalesce((p ->> 'shared')::boolean, f.shared);
  f.keep_out := f.shared and coalesce((p ->> 'keep_out')::boolean, f.keep_out);
  f.keep_buyers := f.keep_out and coalesce((p ->> 'keep_buyers')::boolean, f.keep_buyers);
  if (f.shared or coalesce(o.shared, false)) and not v_manage then raise exception 'Saving a filter for everyone is not allowed for you' using errcode = '42501'; end if;
  perform customer.saved_filter_limits(f);
  v_problem := customer.saved_rule_problem(f.rule);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  f.problem := null; f.version := f.version + 1;
  v_change := case when o.id is null then 'created' when o.rule <> f.rule then 'changed' when o.shared <> f.shared then case when f.shared then 'shared' else 'unshared' end
                   when o.keep_out <> f.keep_out then case when f.keep_out then 'kept_out' else 'let_in' end when o.keep_buyers <> f.keep_buyers then 'buyers' when o.name <> f.name then 'renamed' else 'saved' end;
  v_recount := f.keep_out and (o.id is null or o.rule <> f.rule or not o.keep_out or o.keep_buyers <> f.keep_buyers or o.problem is not null);
  perform customer.saved_filter_write(f, v_change, a, v_recount, o.id is null or o.rule <> f.rule or not o.keep_out);
  if v_recount then
    select * into x from customer.saved_filters_all where id = f.id;
    -- The person just asked this very question; a small answer is kept straight away, so All clients changes when they save.
    if coalesce((p ->> 'expect')::integer, 100000) <= 5000 then
      perform customer.saved_filter_put(x, x.next_gen, null, true);
      update customer.saved_filters_all set gen = next_gen, next_gen = null, counted_at = now() where id = f.id;
    end if;
  end if;
  select * into x from customer.saved_filters_all where id = f.id;
  return customer.saved_filter_json(x, a.id, v_manage);
end $$;

-- Deletes one, or puts it back as it was at an earlier version. No client is deleted.
create function public.customer_saved_filter_revert__unmasked(p_id uuid, p_version integer, p_to integer default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); v_manage boolean := public.has_permission('customers.manage_saved_filters'); f customer.saved_filters_all; x customer.saved_filters; h jsonb; v_was_out boolean; v_problem text;
begin
  perform pg_advisory_xact_lock(hashtextextended('customer_saved_filters:' || a.tenant_id::text, 0));
  x := customer.saved_filter_for(p_id, true);
  select * into f from customer.saved_filters_all where id = x.id for update;
  if (case when f.shared then not v_manage else f.owner_id <> a.id end) then raise exception 'Changing this saved filter is not allowed for you' using errcode = '42501'; end if;
  if p_version is distinct from f.version then raise exception 'Someone changed this saved filter meanwhile. Open it again.' using errcode = 'PT409'; end if;
  v_was_out := f.keep_out and f.deleted_at is null and f.gen is not null;
  f.version := f.version + 1;
  if p_to is null then
    if f.deleted_at is not null then raise exception 'This saved filter is already deleted' using errcode = '22023'; end if;
    f.deleted_at := now(); perform customer.saved_filter_write(f, 'deleted', a, false, false);
  else
    select e into h from jsonb_array_elements(f.history) e where (e ->> 'version')::integer = p_to;
    if h is null then raise exception 'That version is not kept' using errcode = '22023'; end if;
    if (h ->> 'shared')::boolean and not v_manage then raise exception 'Saving a filter for everyone is not allowed for you' using errcode = '42501'; end if;
    f.name := h ->> 'name'; f.rule := h -> 'rule'; f.shared := (h ->> 'shared')::boolean; f.keep_out := (h ->> 'keep_out')::boolean; f.keep_buyers := (h ->> 'keep_buyers')::boolean; f.deleted_at := case when (h ->> 'deleted')::boolean then now() end;
    if f.deleted_at is null then
      perform customer.saved_filter_limits(f); v_problem := customer.saved_rule_problem(f.rule);
      if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
      f.problem := null;
    end if;
    perform customer.saved_filter_write(f, 'restored', a, f.keep_out, true);
  end if;
  select * into x from customer.saved_filters_all where id = p_id;
  return customer.saved_filter_json(x, a.id, v_manage) || jsonb_build_object('deleted', x.deleted_at is not null);
end $$;

-- One filter's own page: its history, what people decided by hand, and what joined through something new.
create function public.customer_saved_filter_page__unmasked(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); v_manage boolean := public.has_permission('customers.manage_saved_filters'); f customer.saved_filters := customer.saved_filter_for(p_id);
begin
  return customer.saved_filter_json(f, a.id, v_manage) || jsonb_build_object(
    'history', (select jsonb_agg((e - 'rule' - 'by') || jsonb_build_object('by', (select employee_name from public.user_profiles u where u.id = (e ->> 'by')::uuid), 'rule', e -> 'rule') order by (e ->> 'version')::integer desc) from jsonb_array_elements(f.history) e),
    'by_hand', coalesce((select jsonb_agg(z.x order by z.at desc) from (select jsonb_build_object('client_code', c.client_code, 'name', c.primary_name, 'added', x.added, 'at', x.chosen_at, 'by', (select employee_name from public.user_profiles u where u.id = x.chosen_by)) as x, x.chosen_at as at
        from customer.saved_filter_choices x join customer.clients c on c.id = x.client_id where x.filter_id = f.id and customer.franchise_visible(c.franchise_group_id) order by x.chosen_at desc limit 200) z), '[]'),
    'joined', case when f.keep_out and f.gen is not null then coalesce((select jsonb_agg(jsonb_build_object('kind', split_part(z.v, '|', 1), 'what', case split_part(z.v, '|', 1) when 'place' then coalesce((select label from customer.search_places p where p.key = split_part(z.v, '|', 2)), split_part(z.v, '|', 2)) else split_part(z.v, '|', 2) end,
          'source', nullif(split_part(z.v, '|', 3), ''), 'clients', z.n) order by z.n desc)
        from (select v, count(*) as n from customer.saved_filter_members m cross join lateral unnest(m.via) v where m.gen = f.gen and m.fresh and v <> all (f.known) group by v) z), '[]') else '[]'::jsonb end);
end $$;

-- "That is right": the new places and spellings are known from now on.
create function public.customer_saved_filter_accept__unmasked(p_id uuid) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); f customer.saved_filters := customer.saved_filter_for(p_id);
begin
  if not public.has_permission('customers.manage_saved_filters') then raise exception 'Changing this saved filter is not allowed for you' using errcode = '42501'; end if;
  update customer.saved_filters_all set known = array(select distinct x from (select unnest(known) as x union all select unnest(m.via) from customer.saved_filter_members_all m where m.gen = f.gen and m.fresh) z) where id = f.id;
  update customer.saved_filter_members_all set fresh = false where gen = f.gen and fresh;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value) values (a.tenant_id, a.id, 'customer_saved_filter_places_accepted', 'customer', f.id, jsonb_build_object('name', f.name));
  return jsonb_build_object('ok', true);
end $$;

-- "Add to ..." and "Remove from ...": a person's word about single clients. Null takes it back.
create function public.customer_saved_filter_choose__unmasked(p_id uuid, p_codes text[], p_added boolean) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.saved_filter_actor(); f customer.saved_filters := customer.saved_filter_for(p_id); v_ids uuid[];
begin
  if not public.has_permission('customers.manage_saved_filters') then raise exception 'Adding or removing clients by hand is not allowed for you' using errcode = '42501'; end if;
  if not f.keep_out then raise exception 'Only a saved filter that keeps clients out has clients added by hand' using errcode = '22023'; end if;
  if coalesce(cardinality(p_codes), 0) not between 1 and 1000 then raise exception 'Choose 1 to 1,000 clients at a time' using errcode = '22023'; end if;
  v_ids := array(select c.id from customer.clients c where c.tenant_id = a.tenant_id and c.client_code = any (select upper(btrim(x)) from unnest(p_codes) x) and customer.franchise_visible(c.franchise_group_id) and c.merged_into_client_id is null);
  if cardinality(v_ids) = 0 then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if p_added is null then
    -- Also what was decided on records merged into this one, or it would come back.
    delete from customer.saved_filter_choices_all x where x.filter_id = f.id and x.client_id in (with recursive d as (select unnest(v_ids) as id union all select c.id from customer.clients_all c join d on c.merged_into_client_id = d.id) select id from d);
  else
    insert into customer.saved_filter_choices_all (filter_id, client_id, added, chosen_by) select f.id, x, p_added, a.id from unnest(v_ids) x on conflict (filter_id, client_id) do update set added = excluded.added, chosen_by = excluded.chosen_by, chosen_at = clock_timestamp();
  end if;
  perform customer.saved_filter_put(f, g, v_ids, false) from unnest(array_remove(array[f.gen, f.next_gen], null)) g;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (a.tenant_id, a.id, 'customer_saved_filter_by_hand', 'customer', f.id, jsonb_build_object('name', f.name, 'added', p_added, 'clients', cardinality(v_ids), 'codes', to_jsonb(p_codes[1:50])));
  return jsonb_build_object('changed', cardinality(v_ids));
end $$;

-- "163 more are in ...": matches of this search that a saved filter keeps out.
create function public.customer_kept_out_matches__unmasked(p_request jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_gens bigint[] := customer.kept_out_gens(); v jsonb;
begin
  perform customer.saved_filter_actor();
  if cardinality(v_gens) = 0 then return '[]'; end if;
  execute format('with m as materialized (select x.client_id, x.gen from customer.saved_filter_members x where x.gen = any (%L::bigint[]) and x.is_out), hit as (select c.id from %s and c.id in (select client_id from m))
    select coalesce(jsonb_agg(jsonb_build_object(''id'', f.id, ''name'', f.name, ''clients'', z.n) order by z.n desc), ''[]'') from (select m.gen, count(*) as n from m where m.client_id in (select id from hit) group by m.gen) z join customer.saved_filters f on f.gen = z.gen
     where not f.sensitive or public.has_permission(''customers.view_sensitive'')', v_gens, customer.matching_sql((p_request - 'saved' - 'saved_not') || '{"show_kept_out": true}')) into v;
  return v;
end $$;

-- The tag of a kept-out client, wherever it is found.
create function public.customer_kept_out_tags__unmasked(p_codes text[]) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := public.current_profile();
begin
  if a.id is null or not (public.has_permission('crm.view') or public.has_permission('calls.view')) then return '{}'; end if;
  return coalesce((select jsonb_object_agg(z.client_code, z.names) from (
    select c.client_code, jsonb_agg(case when f.sensitive and not public.has_permission('customers.view_sensitive') then null else f.name end order by f.name) as names
      from customer.clients c join customer.saved_filter_members m on m.client_id = c.id and m.is_out join customer.saved_filters f on f.gen = m.gen
     where c.tenant_id = a.tenant_id and c.client_code = any (p_codes[1:200]) and customer.franchise_visible(c.franchise_group_id) and m.gen = any (customer.kept_out_gens()) group by c.client_code) z), '{}');
end $$;

-- ---------------------------------------------------------------- the masked functions people call
do $wrap$ declare r record; begin
  for r in select * from (values
    ('customer_list_filters', 'p_franchise text default null, p_everyone boolean default false', '$1, $2', 'array[$1]::text[]'),
    ('customer_search_data_counts', 'p_terms jsonb, p_franchise text default null, p_include_data_problems boolean default false, p_request jsonb default null', '$1, $2, $3, $4', 'array[$1 ->> ''q'', $1 ->> ''search'', $1 ->> ''phone'', $2]::text[]'),
    ('customer_saved_filters', '', '', '''{}''::text[]'), ('customer_saved_filter_counts', 'p_ids uuid[], p_franchise text default null', '$1, $2', '''{}''::text[]'),
    ('customer_saved_filter_preview', 'p_request jsonb, p_id uuid default null', '$1, $2', '''{}''::text[]'), ('customer_saved_filter_save', 'p_filter jsonb', '$1', '''{}''::text[]'),
    ('customer_saved_filter_revert', 'p_id uuid, p_version integer, p_to integer default null', '$1, $2, $3', '''{}''::text[]'), ('customer_saved_filter_page', 'p_id uuid', '$1', '''{}''::text[]'),
    ('customer_saved_filter_accept', 'p_id uuid', '$1', '''{}''::text[]'), ('customer_saved_filter_choose', 'p_id uuid, p_codes text[], p_added boolean', '$1, $2, $3', '''{}''::text[]'),
    ('customer_kept_out_matches', 'p_request jsonb', '$1', '''{}''::text[]'), ('customer_kept_out_tags', 'p_codes text[]', '$1', '''{}''::text[]')) v(name, args, pass, typed) loop
    execute format($f$create function public.%1$I(%2$s) returns jsonb language plpgsql security definer set search_path to '' as $body$
declare v_result jsonb;
begin
  begin
    perform customer.count_access(%1$L);
    v_result := public.%3$I(%4$s);
  exception when insufficient_privilege or sqlstate '53400' then return customer.refuse(%1$L, sqlstate, sqlerrm); end;
  return customer.mask_out(v_result, customer.typed_phones(%5$s));
end $body$$f$, r.name, r.args, r.name || '__unmasked', r.pass, r.typed);
  end loop;
  for r in select p.oid::regprocedure as f, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'public' and (p.proname like 'customer\_saved\_filter%' or p.proname like 'customer\_kept\_out%' or p.proname like 'customer\_list\_filters%' or p.proname like 'customer\_search\_data\_counts%'))
               or (n.nspname = 'customer' and (p.proname like 'saved\_%' or p.proname in ('company_run', 'run_tenant', 'run_may', 'phone_country', 'next_occurrence', 'kept_out_gens', 'kept_out_summary', 'search_data_match', 'search_index_now'))) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
    if r.nspname = 'public' and r.proname !~ '(__unmasked|_pass)$' then execute format('grant execute on function %s to authenticated', r.f); end if;
  end loop;
end $wrap$;
grant execute on function public.customer_list_filters(text, boolean) to service_role;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('customer-saved-filters', '* * * * *', $j$set statement_timeout = '40s'; select public.customer_saved_filters_pass();$j$);
  end if;
end $$;
