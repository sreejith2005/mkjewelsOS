-- 0596: delete calls (owner 2026-12-22, docs/CALLING.md "Deleting calls"): Super Admin, and anyone given "Delete
-- calls" in Permission management, removes test and demo calls from Calls.
--
-- A deleted call goes with its Timeline entry (and the follow-up that entry opened); a calling-list client the call
-- finished goes back to its list; its AI reading goes with it. Each call is audited (`crm_call_deleted`) with what
-- identifies it, never the number. The recording file stays in private storage, unreadable without its call
-- (Storage files are removed only through the Storage API).
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('calls.delete', 'action', null, '{super_admin}', 1690);
-- permission-catalog:end

create function public.crm_call_delete__v2(p_call_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor(null);
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_call_ids, '{}'::uuid[])) x where x is not null);
  c customer.calls_all; n integer := 0;
begin
  if not public.has_permission('calls.delete') then raise exception 'You cannot delete calls' using errcode = '42501'; end if;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 200 then raise exception 'Choose 1 to 200 calls' using errcode = '22023'; end if;
  for c in select * from customer.calls x
            where x.id = any (v_ids) and x.tenant_id = v_me.tenant_id and customer.call_visible(x.staff_user_id, x.client_id, v_me)
            order by x.dialed_at for update loop
    update customer.call_list_items_all set status = 'pending', last_call_id = null, attempts = greatest(attempts - 1, 0), updated_at = now()
     where last_call_id = c.id and status = 'done';
    delete from customer.calls_all where id = c.id;
    if c.interaction_id is not null then delete from customer.interactions_all where id = c.interaction_id and tenant_id = v_me.tenant_id; end if;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
    values (v_me.tenant_id, v_me.id, 'crm_call_deleted', 'crm', c.id,
            jsonb_build_object('call_code', c.call_code, 'client_id', c.client_id, 'staff_user_id', c.staff_user_id, 'direction', c.direction,
                               'channel', c.channel, 'dialed_at', c.dialed_at, 'duration_seconds', c.duration_seconds, 'outcome', c.outcome,
                               'interaction_id', c.interaction_id, 'recording_path', c.recording_path, 'book', c.book));
    n := n + 1;
  end loop;
  return jsonb_build_object('deleted', n);
end $$;

-- The options say whether the person may delete calls.
create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0596: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;
select pg_temp.swap('public.crm_call_options__v2()',
$a$'can_link_form', v_link, 'me', v_me.id,$a$,
$b$'can_link_form', v_link, 'can_delete', public.has_permission('calls.delete'), 'me', v_me.id,$b$);

do $$
declare r record; v_args text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_call_delete__v2' loop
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
  if n <> 2 then raise exception '0596: % calling entries were made, expected 2', n; end if;
end $$;

revoke all on function public.crm_call_options__v2() from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
