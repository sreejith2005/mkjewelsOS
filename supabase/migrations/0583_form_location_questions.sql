-- One read contract for the global place catalogue, shared by Forms Library, Tasks, FMS and CRM.
create function public.list_form_locations(p_kind text, p_country text default '', p_state text default '', p_query text default '')
returns table(label text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  phrase text := btrim(left(coalesce(p_query,''),100));
  needle text := customer.std_key(phrase);
begin
  if not coalesce(public.current_profile_is_active(),false) then
    raise exception 'An active account is required' using errcode='42501';
  end if;
  if p_kind not in ('country','state','city','district') then return; end if;
  return query
    select place.label from customer.form_geo_places place
    where place.kind=p_kind and place.country=coalesce(p_country,'') and place.state=coalesce(p_state,'')
      and (phrase='' or strpos(customer.std_key(place.label),needle)>0
           or strpos(place.aliases,needle)>0 or strpos(lower(place.label),lower(phrase))>0)
    order by (customer.std_key(place.label)=needle) desc,
             (starts_with(customer.std_key(place.label),needle)) desc, place.label
    limit 40;
end $$;
revoke all on function public.list_form_locations(text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.list_form_locations(text,text,text,text) to authenticated;

create function public.assert_form_location_configuration(p_fields jsonb)
returns void language plpgsql immutable set search_path = ''
as $$
declare field record; setting jsonb; kind text; parent_kind text;
begin
  for field in select item, ord from jsonb_array_elements(p_fields) with ordinality as f(item,ord)
    where item->'validation' ? 'location' loop
    setting:=field.item#>'{validation,location}';
    kind:=setting->>'kind';
    parent_kind:=case kind when 'state' then 'country' when 'city' then 'state' when 'district' then 'state' end;
    if field.item->>'type' is distinct from 'text' or jsonb_typeof(setting) is distinct from 'object'
       or setting-array['kind','parentKey']<>'{}' or coalesce(kind,'') not in ('country','state','city','district','india_pin')
       or (parent_kind is null and setting ? 'parentKey')
       or (parent_kind is not null and not exists (
         select 1 from jsonb_array_elements(p_fields) with ordinality as p(item,ord)
         where p.ord < field.ord and p.item->>'key'=setting->>'parentKey'
           and p.item#>>'{validation,location,kind}'=parent_kind
           and coalesce((p.item->>'shown')::boolean,true)
       )) then
      raise exception 'Field % has an invalid location setting', field.item->>'key' using errcode='22023';
    end if;
  end loop;
end $$;
revoke all on function public.assert_form_location_configuration(jsonb) from public, anon, authenticated, service_role;

create function public.assert_form_location_answers(p_template uuid, p_answers jsonb)
returns void language plpgsql stable set search_path = ''
as $$
declare field record; v_kind text; v_answer text; v_country text; v_state text;
begin
  for field in select question.field_key, question.validation->'location' as setting
    from public.form_fields question
    where question.form_template_id=p_template and question.validation ? 'location'
      and p_answers ? question.field_key loop
    v_kind:=field.setting->>'kind';
    v_answer:=p_answers->>field.field_key;
    if v_kind='india_pin' then
      if v_answer !~ '^[1-9][0-9]{5}$' then
        raise exception 'Field % requires a six-digit Indian PIN code', field.field_key using errcode='22023';
      end if;
      continue;
    end if;
    v_country:=''; v_state:='';
    if v_kind='state' then
      v_country:=p_answers->>(field.setting->>'parentKey');
    elsif v_kind in ('city','district') then
      v_state:=p_answers->>(field.setting->>'parentKey');
      select p_answers->>(parent.validation#>>'{location,parentKey}') into v_country
      from public.form_fields parent
      where parent.form_template_id=p_template and parent.field_key=field.setting->>'parentKey';
    end if;
    if not exists (select 1 from customer.form_geo_places place
      where place.kind=v_kind and place.country=v_country and place.state=v_state and place.label=v_answer) then
      raise exception 'Field % must use a listed place for its selected location', field.field_key using errcode='22023';
    end if;
  end loop;
end $$;
revoke all on function public.assert_form_location_answers(uuid,jsonb) from public, anon, authenticated, service_role;

do $$
declare body text; amended text; marker text;
begin
  body:=replace(pg_get_functiondef('public.normalize_form_fields_legacy_0362(jsonb,jsonb)'::regprocedure),E'\r','');
  marker:=$m$'allowOther','width','repeat','crm','prefill'$m$;
  if (length(body)-length(replace(body,marker,'')))/length(marker)<>2 then
    raise exception 'Review form validation allowlist markers';
  end if;
  execute replace(body,marker,marker||$m$,'location'$m$);

  body:=replace(pg_get_functiondef('public.normalize_form_fields(jsonb,jsonb)'::regprocedure),E'\r','');
  marker:=' return result;';
  amended:=replace(body,marker,E' perform public.assert_form_location_configuration(result);\n'||marker);
  if amended=body then raise exception 'Review form definition return marker'; end if;
  execute amended;

  body:=replace(pg_get_functiondef('public.fms_validate_candidate_form(uuid,jsonb,text,uuid)'::regprocedure),E'\r','');
  marker:=$m$  return jsonb_build_object('answers',v_normalized,'fileIds',to_jsonb(v_file_ids));$m$;
  amended:=replace(body,marker,E'  perform public.assert_form_location_answers(p_form_template_id,v_normalized);\n'||marker);
  if amended=body then raise exception 'Review form submission validation marker'; end if;
  execute amended;
end $$;
