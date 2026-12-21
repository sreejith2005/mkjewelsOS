-- 0595: the interaction form linked from the Forms Library, and recordings that arrive after the call is logged
-- (owner 2026-12-21, docs/CALLING.md "The interaction form at once").
--
--   * "Link the interaction form" (calls.link_form, Super Admin by default and given to anyone in Permission
--     management): one Forms Library form opens in every call's after-call sheet, under the sheet's own outcome. A
--     calling list's own form still comes first for that list's calls.
--   * The phone reports a call as soon as Android has written it, so its sheet opens at once, and keeps looking for
--     the recording for up to three minutes (`recording_wait`). A recording found later, also after "not found", is
--     still uploaded to the same call.
--   * The report says which calls are a colleague's number, so the app knows which numbers are clients.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0595: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('calls.link_form', 'action', null, '{super_admin}', 1680);
-- permission-catalog:end

-- 1. The linked form -------------------------------------------------------------------------------------------------
create table customer.call_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  interaction_form_id uuid references public.form_templates (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table customer.call_settings enable row level security;
-- Read and written only through the calling functions below.
revoke all on customer.call_settings from public, anon, authenticated;

-- The form the tenant linked, while it is published.
create function customer.call_interaction_form(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.name)
    from customer.call_settings s join public.form_templates t on t.id = s.interaction_form_id
   where s.tenant_id = p_tenant and t.tenant_id = p_tenant and t.lifecycle = 'published' and t.archived_at is null;
$$;

create function public.crm_call_link_form__v2(p_form_template_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); v_old uuid;
begin
  if not public.has_permission('calls.link_form') then raise exception 'You cannot link the interaction form' using errcode = '42501'; end if;
  if p_form_template_id is not null and not exists (select 1 from public.form_templates t where t.id = p_form_template_id and t.tenant_id = v_me.tenant_id
                                                       and t.lifecycle = 'published' and t.archived_at is null) then
    raise exception 'Choose a published form' using errcode = '22023';
  end if;
  select s.interaction_form_id into v_old from customer.call_settings s where s.tenant_id = v_me.tenant_id;
  insert into customer.call_settings (tenant_id, interaction_form_id, updated_by, updated_at) values (v_me.tenant_id, p_form_template_id, v_me.id, now())
  on conflict (tenant_id) do update set interaction_form_id = excluded.interaction_form_id, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_form_linked', 'crm', v_me.tenant_id, jsonb_build_object('form_template_id', v_old),
          jsonb_build_object('form_template_id', p_form_template_id));
  return jsonb_build_object('interaction_form', customer.call_interaction_form(v_me.tenant_id));
end $$;

create or replace function public.crm_call_options__v2()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); v_staff boolean; v_link boolean := public.has_permission('calls.link_form');
begin
  v_staff := public.has_permission('crm.calling_lists') or public.has_permission('crm.review_calls') or public.has_permission('crm.upload_calls');
  return jsonb_build_object(
    'can_make', public.has_permission('crm.make_calls'), 'can_manage', public.has_permission('crm.calling_lists'),
    'can_review', public.has_permission('crm.review_calls'), 'can_upload', public.has_permission('crm.upload_calls'),
    'can_insights', public.has_permission('crm.call_insights'), 'can_export', public.has_permission('crm.export_calls'),
    'can_open_clients', public.has_permission('crm.view'), 'can_link_form', v_link, 'me', v_me.id,
    'interaction_form', customer.call_interaction_form(v_me.tenant_id),
    'staff', case when v_staff then
               (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name, u.id), '[]'::jsonb)
                  from public.user_profiles u where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active')
             else '[]'::jsonb end,
    'forms', case when public.has_permission('crm.calling_lists') or v_link then
               (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb)
                  from public.form_templates t where t.tenant_id = v_me.tenant_id and t.lifecycle = 'published' and t.archived_at is null)
             else '[]'::jsonb end,
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.created_at desc), '[]'::jsonb)
                 from customer.call_offers o where o.tenant_id = v_me.tenant_id and o.active));
end $$;

-- A call says which form its sheet opens: the list's, else the linked one.
select pg_temp.swap('customer.call_json(customer.calls_all)',
$a$    'list_item_id', c.list_item_id, 'form_submission_id', c.form_submission_id)$a$,
$b$    'interaction_form', case when c.client_id is not null then customer.call_interaction_form(c.tenant_id) end,
    'list_item_id', c.list_item_id, 'form_submission_id', c.form_submission_id)$b$);

-- 2. Recordings found after the call was logged ---------------------------------------------------------------------
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$    if c.recording_status = 'none' and not v_later then$a$,
$b$    if c.recording_status in ('none', 'not_found') and not v_later then$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$      elsif coalesce(c.answered, false) then
        update customer.calls_all set recording_status = 'not_found', updated_at = now() where id = c.id returning * into c;$a$,
$b$      elsif coalesce(c.answered, false) and c.recording_status = 'none' and not coalesce((e ->> 'recording_wait')::boolean, false) then
        update customer.calls_all set recording_status = 'not_found', updated_at = now() where id = c.id returning * into c;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$                                                 'needs_outcome', c.status <> 'saved' and c.client_id is not null);$a$,
$b$                                                 'needs_outcome', c.status <> 'saved' and c.client_id is not null,
                                                 'colleague', c.client_id is null and customer.call_staff_name(c.tenant_id, c.phone) is not null);$b$);

-- 3. Entries ----------------------------------------------------------------------------------------------------------
do $$
declare r record; v_args text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_call_link_form__v2' loop
    v_args := (select coalesce(string_agg('$' || g, ', ' order by g), '') from generate_series(1, r.pronargs) g);
    foreach v_store in array array['v2', 'v1'] loop
      v_name := 'crm_' || v_store || '_call_' || substring(r.proname from '^crm_call_(.+)__v2$');
      v_switch := case when v_store = 'v2' then E'  perform set_config(''customer.book'', ''v2'', true);\n'
                       else E'  perform set_config(''customer.crm'', ''v1'', true); perform set_config(''customer.book'', ''main'', true);\n' end;
      v_back := 'perform set_config(''customer.book'', coalesce(v_book, ''''), true);'
             || case when v_store = 'v1' then ' perform set_config(''customer.crm'', '''', true);' else '' end;
      v_body := 'declare v_book text := current_setting(''customer.book'', true); v_result jsonb;' || E'\nbegin\n'
        || v_switch
        || E'  begin\n'
        || format(E'    perform customer.count_access(%L);\n', v_name)
        || format(E'    v_result := public.%I(%s);\n', r.proname, v_args)
        || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n'
        || '    ' || v_back || E'\n'
        || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n', v_name)
        || E'  end;\n'
        || '  ' || v_back || E'\n'
        || E'  return customer.mask_out(v_result, customer.typed_phones(array[]::text[]));\n'
        || 'end';
      execute format('create function public.%I(%s) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L',
                     v_name, r.args, v_body);
      execute format('revoke all on function public.%I(%s) from public, anon', v_name, r.idargs);
      execute format('grant execute on function public.%I(%s) to authenticated', v_name, r.idargs);
      n := n + 1;
    end loop;
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.proname, r.idargs);
  end loop;
  if n <> 2 then raise exception '0595: % calling entries were made, expected 2', n; end if;
end $$;

revoke all on function customer.call_interaction_form(uuid), customer.call_json(customer.calls_all) from public, anon, authenticated, service_role;
revoke all on function public.crm_call_options__v2(), public.crm_call_report__v2(jsonb) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
