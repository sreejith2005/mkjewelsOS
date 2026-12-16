-- Opt-in opening values are presentation settings on the existing audited form question.
-- A prefill never supplies or authorizes an answer on the server.
do $$
declare
  original text := pg_get_functiondef('public.normalize_form_fields_legacy_0362(jsonb,jsonb)'::regprocedure);
  amended text;
begin
  amended := replace(original,
    $old$v_validation - array['minLength','maxLength','min','max','allowOther','width','repeat','crm'] <> '{}'::jsonb$old$,
    $new$v_validation - array['minLength','maxLength','min','max','allowOther','width','repeat','crm','prefill'] <> '{}'::jsonb$new$);
  if amended = original then
    raise exception 'Review the form validation allowlist';
  end if;

  original := amended;
  amended := replace(original,
    $old$where setting.key not in ('allowOther','width','repeat','crm') and jsonb_typeof(setting.value) <> 'number')$old$,
    $new$where setting.key not in ('allowOther','width','repeat','crm','prefill') and jsonb_typeof(setting.value) <> 'number')
       or (v_validation ? 'prefill' and (
         coalesce((v_item->>'editable')::boolean, true) is false
         or not coalesce(case v_validation->>'prefill'
           when 'current_datetime' then v_type = 'datetime'
           when 'profile_branch' then v_type = 'select' and v_option_source is not null
           else false
         end, false)
       ))$new$);
  if amended = original then
    raise exception 'Review the form validation type checks';
  end if;
  execute amended;
end $$;
