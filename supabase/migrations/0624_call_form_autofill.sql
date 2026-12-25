-- 0624: the call's interaction form opens filled in (owner request 2026-12-25, docs/CALLING.md "The form fills itself").
--
-- When the after-call sheet opens the linked Forms Library form, four questions open already answered and stay
-- editable: the other person's number from the call, the client's name the call already shows, the signed-in person's
-- store and the signed-in person ("Attended By"). Nothing here supplies or authorizes an answer on the server: the
-- submitted answers go through the same form validation as any other form.
--
--   * Forms Library question settings ("Autofill from" in Advanced settings) take the new sources: call_phone (a phone
--     question or a text question), call_client_name (a text question), profile_user (a Users question), and
--     profile_branch now also for a Branch question or a dropdown with its own choices. current_datetime as before.
--   * Calls > Settings > Interaction form keeps, for the linked form only, which question each source fills
--     (customer.call_settings.autofill: {"form_template_id", "mapping": {source: field key | null}}). A field key
--     chooses the question, null means "None" (no autofill for that source). Sources not set use the app's safe
--     suggestion. Saved through calls_save_form_autofill (calls.link_form, audited); linking another form clears it.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0624: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Question settings: the new sources, each only on a question type it can fill ----------------------------------
select pg_temp.swap('public.normalize_form_fields_legacy_0362(jsonb,jsonb)',
$o$           when 'profile_branch' then v_type = 'select' and v_option_source is not null$o$,
$n$           when 'profile_branch' then v_type in ('select','branch_dropdown')
           when 'profile_user' then v_type = 'user_dropdown'
           when 'call_phone' then v_type in ('phone','text')
           when 'call_client_name' then v_type = 'text'$n$);

-- Which question type each source can fill (shared by the link settings below).
create function customer.call_autofill_type_ok(p_source text, p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_source
    when 'call_phone' then p_type in ('phone','text')
    when 'call_client_name' then p_type = 'text'
    when 'profile_branch' then p_type in ('select','branch_dropdown')
    when 'profile_user' then p_type = 'user_dropdown'
    else false end;
$$;

-- 2. The linked form's choices ---------------------------------------------------------------------------------------
alter table customer.call_settings add column autofill jsonb not null default '{}'::jsonb
  check (jsonb_typeof(autofill) = 'object' and pg_column_size(autofill) <= 4096);

create or replace function customer.call_interaction_form(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.name,
           -- Only the choices saved for this exact form version.
           'autofill', case when s.autofill ->> 'form_template_id' = t.id::text then coalesce(s.autofill -> 'mapping', '{}'::jsonb) else '{}'::jsonb end)
    from customer.call_settings s join public.form_templates t on t.id = s.interaction_form_id
   where s.tenant_id = p_tenant and t.tenant_id = p_tenant and t.lifecycle = 'published' and t.archived_at is null;
$$;

-- Linking another form (or none) drops the choices made for the old one.
select pg_temp.swap('public.crm_call_link_form__v2(uuid)',
$o$  on conflict (tenant_id) do update set interaction_form_id = excluded.interaction_form_id, updated_by = excluded.updated_by, updated_at = now();$o$,
$n$  on conflict (tenant_id) do update set interaction_form_id = excluded.interaction_form_id, updated_by = excluded.updated_by, updated_at = now(),
    autofill = case when customer.call_settings.interaction_form_id is not distinct from excluded.interaction_form_id then customer.call_settings.autofill else '{}'::jsonb end;$n$);

create function public.calls_save_form_autofill(p_form_template_id uuid, p_mapping jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); v_old jsonb; v_linked uuid; v_source text; v_key text; v_type text;
begin
  perform public.assert_module_enabled('calls');
  if v_me.id is null or not public.current_profile_is_active() then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not public.has_permission('calls.link_form') then raise exception 'You cannot change the interaction form' using errcode = '42501'; end if;
  select s.interaction_form_id, s.autofill into v_linked, v_old from customer.call_settings s where s.tenant_id = v_me.tenant_id;
  if p_form_template_id is null or v_linked is distinct from p_form_template_id then
    raise exception 'Link this form as the interaction form first' using errcode = '22023';
  end if;
  if jsonb_typeof(p_mapping) is distinct from 'object' then raise exception 'Autofill choices must be an object' using errcode = '22023'; end if;
  for v_source, v_key in select key, case when jsonb_typeof(value) = 'null' then null else value #>> '{}' end from jsonb_each(p_mapping) loop
    if v_source not in ('call_phone', 'call_client_name', 'profile_branch', 'profile_user') then
      raise exception 'Unknown autofill source %', v_source using errcode = '22023';
    end if;
    if jsonb_typeof(p_mapping -> v_source) not in ('null', 'string') then raise exception 'Choose a question or None' using errcode = '22023'; end if;
    if v_key is not null then
      select f.field_type into v_type from public.form_fields f where f.form_template_id = p_form_template_id and f.field_key = v_key;
      if v_type is null then raise exception 'The question % is not in this form', v_key using errcode = '22023'; end if;
      if not customer.call_autofill_type_ok(v_source, v_type) then
        raise exception 'The question % cannot be filled from %', v_key, v_source using errcode = '22023';
      end if;
    end if;
  end loop;
  update customer.call_settings set autofill = jsonb_build_object('form_template_id', p_form_template_id, 'mapping', p_mapping),
         updated_by = v_me.id, updated_at = now()
   where tenant_id = v_me.tenant_id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_me.tenant_id, v_me.id, 'calls_form_autofill_saved', 'crm', p_form_template_id, coalesce(v_old, '{}'::jsonb),
          jsonb_build_object('form_template_id', p_form_template_id, 'mapping', p_mapping));
  return customer.call_interaction_form(v_me.tenant_id);
end $$;
revoke all on function public.calls_save_form_autofill(uuid, jsonb) from public, anon;
grant execute on function public.calls_save_form_autofill(uuid, jsonb) to authenticated;
comment on function public.calls_save_form_autofill(uuid, jsonb) is 'Migration 0624: which question of the linked interaction form each call source fills (calls.link_form, audited).';
