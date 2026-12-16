-- 0567: CRM V1 also gets what CRM V2 collects, and has its own walk-in form (owner, 2026-12-16).
--
--   * One way only, CRM V2 -> CRM V1: a walk-in completed in CRM V2, and every Forms Library / task / FMS form with a
--     customer's number, is saved in both CRMs. Nothing goes from CRM V1 to CRM V2: not its clients, not its walk-ins,
--     and not the steps of an FMS that a CRM V1 walk-in started.
--   * The two client databases stay separate: CRM V1 finds or makes its own client (MKC-) from the same form. No record
--     is shared, moved or merged, and correcting one changes nothing in the other.
--   * Saving in CRM V2 never waits on CRM V1: a copy that fails is logged, listed in Settings and can be retried.
--   * customer.v1_copy_log names every copy, so copies can be told from CRM V1's own records.
--   * Each CRM links its own walk-in form and has its own Not Bought start date. Both start with today's.
--   * Forms and FMS entries already in CRM V2 are copied once here. Its earlier walk-ins are not (they include tests).
set search_path = public, extensions;

-- Change one part of a function's body, or stop if it is not the body this was written for.
create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0567: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. One form, one entry in each CRM -----------------------------------------------------------------------------------
-- The same form (or a day's queue number) may now be in both CRMs, still once in each.
create unique index interactions_source_ref_book_idx on customer.interactions_all (tenant_id, source, external_ref, book) where external_ref is not null;
drop index customer.interactions_source_ref_idx;
select pg_temp.swap('customer.record_interaction(uuid,jsonb)', 'on conflict (tenant_id, source, external_ref) where external_ref is not null do nothing',
  'on conflict (tenant_id, source, external_ref, book) where external_ref is not null do nothing');
alter table customer.walkin_queue drop constraint walkin_queue_branch_id_business_day_token_no_key;
create unique index walkin_queue_token_book_idx on customer.walkin_queue (branch_id, business_day, token_no, book);
alter table customer.walkin_queue add column copied_from uuid unique references customer.walkin_queue (id) on delete set null;

create table customer.v1_copy_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null check (kind in ('form', 'walk_in')),
  form_submission_id uuid not null,
  result text not null check (result in ('copied', 'failed')),
  client_id uuid, interaction_id uuid, error text,
  at timestamptz not null default now());
create index v1_copy_log_submission_idx on customer.v1_copy_log (form_submission_id, id desc);
create index v1_copy_log_tenant_idx on customer.v1_copy_log (tenant_id, at desc);
alter table customer.v1_copy_log enable row level security;
revoke all on customer.v1_copy_log from public, anon, authenticated;

-- 2. Each CRM's own walk-in form and Not Bought start date ----------------------------------------------------------------
-- ("store", not "book": CRM V2's fresh start moves the rows of tables with a book, and must keep its form.)
alter table customer.crm_form_bindings add column store text not null default 'v2' check (store in ('main', 'v2'));
alter table customer.crm_form_bindings drop constraint crm_form_bindings_pkey, add primary key (tenant_id, purpose, store);
insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store)
select tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, 'main' from customer.crm_form_bindings;
alter table customer.crm_settings add column store text not null default 'v2' check (store in ('main', 'v2'));
alter table customer.crm_settings drop constraint crm_settings_pkey, add primary key (tenant_id, store);
insert into customer.crm_settings (tenant_id, not_bought_from, updated_by, updated_at, store)
select tenant_id, not_bought_from, updated_by, updated_at, 'main' from customer.crm_settings;

select pg_temp.swap('public.crm_form_binding__v2()', $a$where tenant_id = v_tenant and purpose = 'walkin'$a$, $b$where tenant_id = v_tenant and purpose = 'walkin' and store = customer.current_book()$b$);
select pg_temp.swap('public.crm_form_binding_save__v2(uuid,jsonb)', $a$(tenant_id, purpose, form_family_id, field_map, updated_by, updated_at)
  values (v_tenant, 'walkin', p_form_family_id, p_field_map, v_actor, now())
  on conflict (tenant_id, purpose)$a$, $b$(tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store)
  values (v_tenant, 'walkin', p_form_family_id, p_field_map, v_actor, now(), customer.current_book())
  on conflict (tenant_id, purpose, store)$b$);
select pg_temp.swap('public.crm_form_binding_save__v2(uuid,jsonb)', $a$jsonb_build_object('purpose', 'walkin', 'field_map'$a$, $b$jsonb_build_object('purpose', 'walkin', 'store', customer.current_book(), 'field_map'$b$);
select pg_temp.swap('public.crm_form_binding_save__v2(uuid,jsonb)', 'return public.crm_form_binding();', 'return public.crm_form_binding__v2();');
select pg_temp.swap(p.oid::regprocedure::text, 'public.crm_form_binding()', 'public.crm_form_binding__v2()')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('crm_walkin_entry__v2', 'crm_workspace__v2');
select pg_temp.swap(p.oid::regprocedure::text, $a$where tenant_id = v_actor.tenant_id and purpose = 'walkin'))$a$, $b$where tenant_id = v_actor.tenant_id and purpose = 'walkin' and store = customer.current_book()))$b$)
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_walkin_entry__v2';
select pg_temp.swap('customer.crm_not_bought_from(uuid)', 'where tenant_id = p_tenant)', 'where tenant_id = p_tenant and store = customer.current_book())');
select pg_temp.swap('public.crm_settings_save__v2(date)', $a$(tenant_id, not_bought_from, updated_by, updated_at) values (v_tenant, p_not_bought_from, v_actor, now())$a$,
  $b$(tenant_id, not_bought_from, updated_by, updated_at, store) values (v_tenant, p_not_bought_from, v_actor, now(), customer.current_book())$b$);
select pg_temp.swap('public.crm_settings_save__v2(date)', 'on conflict (tenant_id) do update', 'on conflict (tenant_id, store) do update');
-- A visit is read with the links of the form it was filled in on: a copy keeps CRM V2's.
select pg_temp.swap('customer.build_visit_facts(uuid)', $a$where b.tenant_id = i.tenant_id and b.purpose = 'walkin';$a$, $b$where b.tenant_id = i.tenant_id and b.purpose = 'walkin'
     order by (b.form_family_id = (select t.family_id from public.form_templates t where t.id = s.form_template_id)) desc nulls last,
              (b.store = case when i.book = 'main' and q.copied_from is null then 'main' else 'v2' end) desc limit 1;$b$);

-- 3. What a completed walk-in form records, in the current CRM ----------------------------------------------------------------
-- This was inside crm_walkin_submit since 0513; unchanged, so that both CRMs record a visit alike.
create function customer.record_walkin_visit(q customer.walkin_queue, p_template_id uuid, v_map jsonb, p_answers jsonb, p_actor uuid) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  v_phone text; v_name text; v_billing text; v_status text; v_classes text[]; v_at timestamptz := now();
  v_client uuid; v_interaction uuid; v_staff uuid; v_staff_name text; v_raw jsonb; v_crm uuid; v_crm_name text;
  v_value text; v_due timestamptz; m record; v_item text;
begin
  v_name := coalesce(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_name'), q.client_name);
  v_phone := coalesce(customer.normalize_phone(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_phone')), q.phone);
  v_billing := customer.walkin_target(p_template_id, v_map, p_answers, 'billing_phone');
  v_status := customer.walkin_target(p_template_id, v_map, p_answers, 'visit_status');
  if v_status is null then raise exception 'Answer "Client bought any product?"' using errcode = '22023'; end if;
  v_classes := customer.visit_status_classes(v_status);
  v_value := customer.walkin_target(p_template_id, v_map, p_answers, 'event_date');
  begin
    -- A date and time without a zone is India time.
    v_at := case when v_value is null then q.registered_at
                 when v_value ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' then v_value::timestamptz
                 else v_value::timestamp at time zone 'Asia/Kolkata' end;
  exception when others then v_at := q.registered_at;
  end;
  if v_at > now() + interval '1 hour' then v_at := now(); end if;

  -- The customer: by number within the branch's franchise (one number is one client).
  perform set_config('customer.current_franchise', coalesce(q.franchise_group_id::text, ''), true);
  v_client := customer.find_or_create_client(q.tenant_id, v_phone, v_name, 'crm_walkin', v_at, '{}'::text[], v_billing, p_actor, null);
  perform set_config('customer.current_franchise', '', true);
  select coalesce(merged_into_client_id, id) into v_client from customer.clients where id = v_client;

  -- People: an answered user question is a person; a typed name is matched as the importers do.
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'salesperson');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = q.tenant_id) then
    v_staff := (v_raw #>> '{}')::uuid;
  end if;
  v_staff_name := customer.walkin_target(p_template_id, v_map, p_answers, 'salesperson');
  if v_staff is null and v_staff_name is not null then v_staff := customer.resolve_staff(q.tenant_id, v_staff_name); end if;
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'crm_name');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = q.tenant_id) then
    v_crm := (v_raw #>> '{}')::uuid;
  end if;
  v_crm := coalesce(v_crm, q.assigned_user_id, p_actor);
  select employee_name into v_crm_name from public.user_profiles where id = v_crm;

  v_interaction := customer.record_interaction(v_client, jsonb_strip_nulls(jsonb_build_object(
    'occurred_at', v_at, 'channel', 'walk_in', 'direction', 'in_person',
    'purpose', case when 'bought' = any (v_classes) then 'purchase' else 'visit' end,
    'source', 'crm_walkin', 'external_ref', q.id::text,
    'outcome', v_status, 'result', case when 'bought' = any (v_classes) then 'positive' else 'neutral' end, 'successful', true,
    'staff_user_id', v_staff, 'staff_name', coalesce(v_staff_name, (select employee_name from public.user_profiles where id = v_staff)),
    'branch_id', q.branch_id, 'store_name', q.branch_name, 'process_name', 'Walk-in form',
    'parent_interaction_id', q.origin_interaction_id,
    'notes', customer.walkin_target(p_template_id, v_map, p_answers, 'remark'))));
  update customer.interactions set recorded_by_user_id = v_crm, recorded_by_name = v_crm_name where id = v_interaction;

  -- Answers kept on the customer (a blank never erases a value; newer facts win by source and time).
  for m in select * from (values
      ('gender', 'gender', null), ('country', 'country', null), ('state', 'state', null), ('city', 'city', 'city_other'),
      ('pincode', 'pincode', null), ('address', 'address', null), ('community', 'community', 'community_other'),
      ('occupation', 'occupation', 'occupation_other'), ('marketing_message_sent', 'marketing_message', null),
      ('communication_preference', 'communication_preference', null), ('beverage', 'beverage', 'beverage_other'),
      ('sugar', 'sugar', 'sugar_other'), ('snack', 'snack', 'snack_other'), ('gift', 'gift_given', 'gift_other'),
      ('source_of_lead', 'lead_source', 'source_of_lead_other'), ('bridal_or_non_bridal', 'bridal', null),
      ('wedding_month', 'wedding_month', null), ('wedding_year', 'wedding_year', null),
      ('client_potential_category', 'potential', null), ('high_potential_reason', 'potential_reason', null),
      ('product_requirement', 'product_requirement', null), ('other_store_client_wants_to_visit', 'other_store_wanted', null),
      ('categories_client_wants_more', 'categories_wanted', null), ('repair_or_order_approach', 'repair_order_approach', null),
      ('new_things_choice', 'new_things_choice', null),
      ('engagement_instagram', 'instagram_follow', null), ('engagement_instagram_reason', 'instagram_follow_no_reason', null),
      ('engagement_google_review', 'google_review', null), ('engagement_google_review_reason', 'google_review_no_reason', null),
      ('engagement_testimonial', 'testimonial', null), ('engagement_testimonial_reason', 'testimonial_no_reason', null),
      ('engagement_feedback_form', 'feedback_form', null), ('engagement_feedback_form_reason', 'feedback_form_no_reason', null),
      ('engagement_thank_you_note', 'thank_you_note', null), ('engagement_thank_you_note_reason', 'thank_you_note_no_reason', null),
      ('engagement_referrals', 'referrals_asked', null), ('engagement_referrals_reason', 'referrals_no_reason', null),
      ('not_bought_reasons', 'not_bought_reasons', 'not_bought_other')) as t(target, field_key, other_target)
  loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    if m.other_target is not null then
      v_value := nullif(concat_ws('; ', v_value, customer.walkin_target(p_template_id, v_map, p_answers, m.other_target)), '');
    end if;
    if v_value is not null then
      perform customer.set_source_field(v_client, m.field_key, v_value, 'crm_walkin', v_at, null, v_interaction);
    end if;
  end loop;
  foreach v_item in array array['dob', 'anniversary'] loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, v_item);
    if v_value is not null then
      begin
        perform customer.set_source_field(v_client, v_item, v_value, 'crm_walkin', v_at, null, v_interaction);
      exception when others then
        perform customer.set_source_field(v_client, v_item || '_as_written', v_value, 'crm_walkin', v_at, null, v_interaction);
      end;
    end if;
  end loop;

  -- Product categories seen, bought and ordered.
  for m in select * from (values ('seen_categories', 'seen'), ('bought_categories', 'bought'), ('order_categories', 'ordered'),
                                 ('new_things_categories', 'ordered')) as t(target, interest) loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    continue when v_value is null;
    for v_item in select distinct btrim(x) from regexp_split_to_table(v_value, '\s*,\s*') x where btrim(x) <> '' loop
      perform customer.add_interaction_product(v_interaction, null, v_item, m.interest);
    end loop;
  end loop;

  -- The next visit the customer gave.
  begin
    v_due := (nullif(customer.walkin_target(p_template_id, v_map, p_answers, 'next_visit_date'), '')::date + time '11:00') at time zone 'Asia/Kolkata';
  exception when others then v_due := null;
  end;
  if v_due is not null and v_due > now() - interval '1 day' then
    perform customer.create_appointment(v_client, 'store', v_due, v_interaction, q.branch_id);
  end if;

  perform customer.refresh_client_stats(v_client);
  perform customer.close_follow_ups(v_client, v_interaction);
  return v_interaction;
end $fn$;

do $$
declare
  v_fn regprocedure := (select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_walkin_submit__v2');
  v_def text := replace(pg_get_functiondef(v_fn), E'\r', ''); a integer; b integer;
begin
  a := position('  v_name := coalesce(customer.walkin_target(' in v_def);
  b := position(E'  update customer.walkin_queue\n     set status = ''completed''' in v_def);
  if a = 0 or b <= a or position('customer.close_follow_ups(v_client, v_interaction);' in substr(v_def, a, b - a)) = 0 then
    raise exception '0567: crm_walkin_submit__v2 has changed';
  end if;
  execute left(v_def, a - 1) || replace($b$  v_interaction := customer.record_walkin_visit(q, p_template_id, v_map, p_answers, v_actor.id);
  select client_id into v_client from customer.interactions where id = v_interaction;
  v_classes := customer.visit_status_classes(customer.walkin_target(p_template_id, v_map, p_answers, 'visit_status'));

$b$, E'\r', '') || substr(v_def, b);
end $$;
select pg_temp.swap('public.crm_walkin_submit__v2(uuid,uuid,jsonb,uuid)', $a$where tenant_id = v_actor.tenant_id and purpose = 'walkin';$a$, $b$where tenant_id = v_actor.tenant_id and purpose = 'walkin' and store = customer.current_book();$b$);
select pg_temp.swap('public.crm_walkin_submit__v2(uuid,uuid,jsonb,uuid)', $a$  return jsonb_build_object('result', 'completed', 'repeated_request', false,$a$, $b$  -- CRM V1 gets it too (0567). CRM V1's own walk-ins go nowhere else.
  if q.book = 'v2' then perform customer.copy_walkin_to_v1(q.id, v_actor.id); end if;

  return jsonb_build_object('result', 'completed', 'repeated_request', false,$b$);

-- 4. CRM V2 -> CRM V1 ------------------------------------------------------------------------------------------------------------
-- One completed CRM V2 walk-in, recorded in CRM V1 from its form. Running it again changes nothing. Never fails the caller.
create function customer.copy_walkin_to_v1(p_queue uuid, p_actor uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_book text := current_setting('customer.book', true); v_crm text := current_setting('customer.crm', true); v_franchise text := current_setting('customer.current_franchise', true);
  q customer.walkin_queue; c customer.walkin_queue; s public.form_submissions; v_map jsonb; v_interaction uuid; v_error text;
begin
  select * into q from customer.walkin_queue where id = p_queue and book = 'v2' and status = 'completed';
  if q.id is null then return jsonb_build_object('result', 'none'); end if;
  if exists (select 1 from customer.walkin_queue where copied_from = q.id) then return jsonb_build_object('result', 'copied'); end if;
  begin
    select * into strict s from public.form_submissions where id = q.form_submission_id and tenant_id = q.tenant_id;
    select field_map into strict v_map from customer.crm_form_bindings where tenant_id = q.tenant_id and purpose = 'walkin' and store = 'v2';
    perform set_config('customer.book', 'main', true);
    -- Not marked as work done in CRM V1's screens: a follow-up stays one task, CRM V2's.
    perform set_config('customer.crm', '', true);
    insert into customer.walkin_queue (tenant_id, franchise_group_id, branch_id, branch_name, business_day, token_no, token, client_name, phone, phone_as_entered, assigned_user_id, assigned_name,
        idempotency_key, registered_by, registered_by_name, registered_at, origin_interaction_id, book, copied_from, is_existing_client)
    values (q.tenant_id, q.franchise_group_id, q.branch_id, q.branch_name, q.business_day, q.token_no, q.token, q.client_name, q.phone, q.phone_as_entered, q.assigned_user_id, q.assigned_name,
        gen_random_uuid(), q.registered_by, q.registered_by_name, q.registered_at,
        -- The earlier visit it continues, as CRM V1 has it.
        (select o.interaction_id from customer.walkin_queue o join customer.walkin_queue v on v.id = o.copied_from where v.interaction_id = q.origin_interaction_id), 'main', q.id,
        exists (select 1 from customer.client_phones_all p where p.tenant_id = q.tenant_id and p.book = 'main' and p.phone = q.phone and p.franchise_group_id is not distinct from q.franchise_group_id))
    returning * into c;
    v_interaction := customer.record_walkin_visit(c, s.form_template_id, v_map, s.data, coalesce(p_actor, q.completed_by));
    update customer.walkin_queue
       set status = 'completed', completed_at = q.completed_at, completed_by = q.completed_by, interaction_id = v_interaction, form_submission_id = s.id,
           client_id = (select client_id from customer.interactions_all where id = v_interaction), updated_at = now()
     where id = c.id returning * into c;
    insert into customer.walkin_queue_events (tenant_id, queue_id, kind, actor_user_id, note) values (c.tenant_id, c.id, 'completed', coalesce(p_actor, q.completed_by), 'From CRM V2');
    insert into customer.v1_copy_log (tenant_id, kind, form_submission_id, result, client_id, interaction_id) values (c.tenant_id, 'walk_in', s.id, 'copied', c.client_id, v_interaction);
  exception when others then v_error := left(sqlerrm, 500);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true), set_config('customer.crm', coalesce(v_crm, ''), true), set_config('customer.current_franchise', coalesce(v_franchise, ''), true);
  if v_error is null then return jsonb_build_object('result', 'copied'); end if;
  insert into customer.v1_copy_log (tenant_id, kind, form_submission_id, result, error) values (q.tenant_id, 'walk_in', coalesce(q.form_submission_id, q.id), 'failed', v_error);
  return jsonb_build_object('result', 'failed', 'error', left(v_error, 300));
end $$;

-- A form or FMS entry, saved in the CRM named (it was CRM V2 only).
do $$
declare
  v_def text := replace(pg_get_functiondef('customer.v2_capture_submission(uuid)'::regprocedure), E'\r', ''); r record;
begin
  for r in select * from (values
      ('FUNCTION customer.v2_capture_submission(p_submission_id uuid)', 'FUNCTION customer.capture_submission(p_submission_id uuid, p_book text)'),
      ($s$set_config('customer.book', 'v2', true)$s$, $s$set_config('customer.book', p_book, true)$s$),
      ($s$    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
    values (s.tenant_id, s.id, s.form_template_id, 'skipped', 'The customer number in the form could not be read');$s$,
       $s$    if p_book = 'v2' then
      insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
      values (s.tenant_id, s.id, s.form_template_id, 'skipped', 'The customer number in the form could not be read');
    end if;$s$),
      ($s$  insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, client_id, interaction_id)
  values (s.tenant_id, s.id, s.form_template_id, 'captured', v_client, v_interaction);$s$,
       $s$  if p_book = 'v2' then
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, client_id, interaction_id)
    values (s.tenant_id, s.id, s.form_template_id, 'captured', v_client, v_interaction);
  elsif (select l.interaction_id from customer.v1_copy_log l where l.form_submission_id = s.id order by l.id desc limit 1) is distinct from v_interaction then
    insert into customer.v1_copy_log (tenant_id, kind, form_submission_id, result, client_id, interaction_id) values (s.tenant_id, 'form', s.id, 'copied', v_client, v_interaction);
  end if;$s$)) x(old_text, new_text) loop
    if (length(v_def) - length(replace(v_def, replace(r.old_text, E'\r', ''), ''))) <> length(replace(r.old_text, E'\r', '')) then
      raise exception '0567: v2_capture_submission has changed (%)', left(r.old_text, 60);
    end if;
    v_def := replace(v_def, replace(r.old_text, E'\r', ''), replace(r.new_text, E'\r', ''));
  end loop;
  execute v_def;
end $$;
create or replace function customer.v2_capture_submission(p_submission_id uuid) returns jsonb
language sql security definer set search_path = '' as $$ select customer.capture_submission(p_submission_id, 'v2') $$;

-- The same form in CRM V1. Never fails the caller.
create function customer.copy_form_to_v1(p_submission_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_book text := current_setting('customer.book', true); v_crm text := current_setting('customer.crm', true); v_franchise text := current_setting('customer.current_franchise', true);
  v_result jsonb; v_error text;
begin
  begin
    perform set_config('customer.crm', '', true);
    v_result := customer.capture_submission(p_submission_id, 'main');
  exception when others then v_error := left(sqlerrm, 500);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true), set_config('customer.crm', coalesce(v_crm, ''), true), set_config('customer.current_franchise', coalesce(v_franchise, ''), true);
  if v_error is null then return v_result; end if;
  insert into customer.v1_copy_log (tenant_id, kind, form_submission_id, result, error) select tenant_id, 'form', id, 'failed', v_error from public.form_submissions where id = p_submission_id;
  return jsonb_build_object('result', 'failed', 'error', left(v_error, 300));
end $$;

-- A step of an FMS that a CRM V1 walk-in started is about a CRM V1 client: CRM V2 does not get it.
create function customer.started_in_v1(p_submission public.form_submissions) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_submission.linked_module = 'fms_stage', false) and exists (
    select 1 from public.fms_instance_stages st join public.fms_instance_trigger_sources o on o.fms_instance_id = st.fms_instance_id
      join customer.walkin_queue w on w.form_submission_id = o.source_record_id and w.book = 'main' and w.copied_from is null
     where st.id = p_submission.linked_record_id);
$$;

create or replace function customer.v2_capture_form() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.form_template_id is null or current_setting('customer.capture', true) is not distinct from 'off' then return null; end if;
  if not customer.started_in_v1(new) then
    begin
      perform customer.v2_capture_submission(new.id);
    exception when others then
      -- The form is saved either way; the failure is listed in Settings and can be retried.
      insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
      values (new.tenant_id, new.id, new.form_template_id, 'failed', left(sqlerrm, 500));
    end;
  end if;
  perform customer.copy_form_to_v1(new.id);
  return null;
end $$;

-- 5. Settings: entries that did not reach a CRM ---------------------------------------------------------------------------------------
create or replace function public.settings_customer_capture_problems(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('submission_id', l.form_submission_id, 'form', t.name, 'at', l.at, 'result', l.result, 'error', l.error, 'crm', l.crm) order by l.at desc)
      from (select * from (
              (select distinct on (form_submission_id) form_submission_id, at, result, error, 'CRM V2' as crm from customer.v2_capture_log where tenant_id = v_me.tenant_id order by form_submission_id, at desc, id desc)
              union all
              (select distinct on (form_submission_id) form_submission_id, at, result, error, 'CRM V1' from customer.v1_copy_log where tenant_id = v_me.tenant_id order by form_submission_id, at desc, id desc)) x
             where x.result in ('failed', 'skipped') order by x.at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) l
      left join public.form_submissions s on s.id = l.form_submission_id left join public.form_templates t on t.id = s.form_template_id), '[]'::jsonb);
end $$;
do $$
declare v_fn constant text := 'public.settings_customer_capture_retry(uuid)';
begin
  perform pg_temp.swap(v_fn, 'v_result jsonb;', 'v_result jsonb; v_queue uuid; v_copy jsonb;');
  perform pg_temp.swap(v_fn, $a$  begin
    v_result := customer.v2_capture_submission(s.id);$a$, $b$  -- A CRM V2 walk-in is already in CRM V2; only its copy can be missing.
  select id into v_queue from customer.walkin_queue where form_submission_id = s.id and book = 'v2';
  begin
    v_result := case when v_queue is not null then customer.copy_walkin_to_v1(v_queue, v_me.id)
                     when customer.started_in_v1(s) then customer.copy_form_to_v1(s.id) else customer.v2_capture_submission(s.id) end;$b$);
  perform pg_temp.swap(v_fn, $a$  insert into public.audit_logs$a$, $b$  if v_queue is null and v_result ->> 'result' = 'captured' then
    v_copy := customer.copy_form_to_v1(s.id);
    if v_copy ->> 'result' = 'failed' then v_result := v_copy; end if;
  elsif v_result ->> 'result' = 'copied' then v_result := jsonb_build_object('result', 'captured');
  end if;
  insert into public.audit_logs$b$);
end $$;

revoke all on function customer.record_walkin_visit(customer.walkin_queue, uuid, jsonb, jsonb, uuid), customer.copy_walkin_to_v1(uuid, uuid), customer.capture_submission(uuid, text),
  customer.copy_form_to_v1(uuid), customer.started_in_v1(public.form_submissions) from public, anon, authenticated;

-- 6. CRM V1's own entries for its workspace, form link and settings -----------------------------------------------------------------------
do $$
declare r record; v_def text; v_new text; n integer := 0;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('crm_workspace', 'crm_form_binding', 'crm_form_binding_save', 'crm_settings_save') loop
    v_def := replace(pg_get_functiondef(r.oid), E'\r', ''); v_new := replace(r.proname, 'crm_', 'crm_v1_');
    if (length(v_def) - length(replace(v_def, $s$set_config('customer.book', 'v2', true)$s$, ''))) <> length($s$set_config('customer.book', 'v2', true)$s$) then
      raise exception '0567: % does not switch to CRM V2 exactly once', r.proname;
    end if;
    v_def := replace(v_def, $s$set_config('customer.book', 'v2', true)$s$, $s$set_config('customer.crm', 'v1', true); perform set_config('customer.book', 'main', true)$s$);
    v_def := replace(v_def, $s$perform set_config('customer.book', coalesce(v_book, ''), true);$s$, $s$perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);$s$);
    v_def := replace(v_def, 'FUNCTION public.' || r.proname || '(', 'FUNCTION public.' || v_new || '(');
    v_def := replace(v_def, quote_literal(r.proname), quote_literal(v_new));
    execute v_def;
    execute format('revoke all on function public.%I(%s) from public, anon', v_new, pg_get_function_identity_arguments(r.oid));
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', v_new, pg_get_function_identity_arguments(r.oid));
    n := n + 1;
  end loop;
  if n <> 4 then raise exception '0567: % of 4 entries were made', n; end if;
end $$;

-- 7. Forms and FMS entries already in CRM V2 ------------------------------------------------------------------------------------------------
-- About 75 a second on a database of CRM V1's size.
set local statement_timeout = '30min';
do $$
declare r record;
begin
  for r in select x.form_submission_id from (select distinct on (l.form_submission_id) l.form_submission_id, l.at from customer.v2_capture_log l
             where l.result = 'captured' order by l.form_submission_id, l.at desc) x order by x.at loop
    perform customer.copy_form_to_v1(r.form_submission_id);
  end loop;
end $$;

notify pgrst, 'reload schema';
