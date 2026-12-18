-- DRAFT, NOT A MIGRATION YET. Company interface (Classic / Focus).
--
-- Numbering step (AGENTS.md rule 4): read the production `schema_migrations`
-- ledger and `origin/main`, take the next free number NNNN, then move this file
-- to `supabase/migrations/NNNN_company_interface.sql` and its test
-- (`company_interface.test.sql`) to `supabase/tests/NNNN_company_interface.test.sql`,
-- run `supabase.cmd db reset`, `supabase.cmd test db`, and regenerate
-- `packages/api-client/src/database.types.ts` (the two RPC entries were added
-- by hand to match this file until then).
--
-- What it does
-- * Two columns on the existing `tenant_section_controls` row (one per tenant,
--   already classified for retirement, already emitting the `settings`
--   realtime topic to every active member of the tenant, and with no direct
--   grants to any client role). No new table, no broad JSON settings write.
-- * `get_company_interface()`: active staff of the tenant read only the
--   effective choice and its revision. No actor details are returned.
-- * `set_company_interface_with_audit(...)`: only the actual Super Admin
--   (the assigned `user_profiles.user_role`, not dashboard authority, a
--   delegated permission or anything the client sends) may change it. Compares
--   the expected revision, changes only the interface columns, writes
--   `audit_logs` in the same transaction, and replays a duplicate request key.

set search_path = public, extensions;

alter table tenant_section_controls
  add column if not exists company_interface text not null default 'classic',
  add column if not exists company_interface_revision integer not null default 0;

alter table tenant_section_controls
  add constraint tenant_section_controls_company_interface check (company_interface in ('classic', 'focus')),
  add constraint tenant_section_controls_company_interface_revision check (company_interface_revision >= 0);

-- The caller's own profile row as assigned (never the dashboard-authority view
-- that current_profile() presents), resolved through current_profile().
create function company_interface_actor()
returns user_profiles
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_actor user_profiles;
begin
  v_id := (current_profile()).id;
  if v_id is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into v_actor from user_profiles where id = v_id;
  if v_actor.id is null
     or v_actor.is_login_enabled is not true
     or v_actor.working_status = 'resigned'
     or v_actor.account_status <> 'active'::user_account_status then
    raise exception 'Account is not active' using errcode = '42501';
  end if;
  return v_actor;
end $$;

create function get_company_interface()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_actor user_profiles; c tenant_section_controls;
begin
  v_actor := company_interface_actor();
  select * into c from tenant_section_controls where tenant_id = v_actor.tenant_id;
  if c.tenant_id is null then
    return jsonb_build_object('interface', 'classic', 'revision', 0);
  end if;
  return jsonb_build_object('interface', c.company_interface, 'revision', c.company_interface_revision);
end $$;

create function set_company_interface_with_audit(
  p_interface text,
  p_expected_revision integer,
  p_request_key uuid
)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_actor user_profiles; c tenant_section_controls; v_old jsonb; v_result jsonb; v_replay jsonb;
begin
  v_actor := company_interface_actor();
  if v_actor.user_role <> 'super_admin'::user_role then
    raise exception 'Only the Super Admin can change the company interface' using errcode = '42501';
  end if;
  if p_interface is null or p_interface not in ('classic', 'focus') then
    raise exception 'Choose Classic or Focus' using errcode = '22023';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 or p_request_key is null then
    raise exception 'Revision and request key are required' using errcode = '22023';
  end if;

  -- A repeated tap or a retried request returns the first answer unchanged.
  select result into v_replay from settings_mutation_keys
    where tenant_id = v_actor.tenant_id and actor_id = v_actor.id
      and operation = 'company_interface' and request_key = p_request_key;
  if v_replay is not null then return v_replay; end if;

  insert into tenant_section_controls(tenant_id) values (v_actor.tenant_id) on conflict (tenant_id) do nothing;
  select * into c from tenant_section_controls where tenant_id = v_actor.tenant_id for update;

  if c.company_interface_revision <> p_expected_revision then
    raise exception 'The company interface changed; refresh and confirm again' using errcode = '40001';
  end if;

  v_old := jsonb_build_object('interface', c.company_interface, 'revision', c.company_interface_revision);
  if c.company_interface = p_interface then
    v_result := v_old;
  else
    -- Only the interface columns: Developer Mode, section switches and their
    -- settings_version (and its open drafts) are untouched.
    update tenant_section_controls
      set company_interface = p_interface,
          company_interface_revision = company_interface_revision + 1
      where tenant_id = v_actor.tenant_id
      returning * into c;
    v_result := jsonb_build_object('interface', c.company_interface, 'revision', c.company_interface_revision);
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
      values (v_actor.tenant_id, v_actor.id, 'company_interface_changed', 'settings', v_actor.tenant_id,
              v_old, v_result || jsonb_build_object('request_key', p_request_key));
  end if;

  insert into settings_mutation_keys(tenant_id, actor_id, operation, request_key, result)
    values (v_actor.tenant_id, v_actor.id, 'company_interface', p_request_key, v_result);
  return v_result;
end $$;

alter function company_interface_actor() owner to postgres;
alter function get_company_interface() owner to postgres;
alter function set_company_interface_with_audit(text, integer, uuid) owner to postgres;
revoke all on function company_interface_actor() from public, anon, authenticated, service_role;
revoke all on function get_company_interface() from public, anon, authenticated, service_role;
revoke all on function set_company_interface_with_audit(text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function get_company_interface() to authenticated;
grant execute on function set_company_interface_with_audit(text, integer, uuid) to authenticated;

notify pgrst, 'reload schema';
