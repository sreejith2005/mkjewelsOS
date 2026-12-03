-- Recount timeouts were in the single-value observation lookup. Live plans
-- performed thousands of interpretation index probes for a common spelling.
-- Look up the matching observations once and fetch their interpretations with
-- one array index condition so Postgres can batch the index and heap work.
do $$
declare
  v_body text := replace(pg_get_functiondef('customer.recount_std_value(text,text)'::regprocedure), E'\r', '');
  v_old text := $old$    insert into std_one
    select v.client_id, v.value, v.source, coalesce(i.status, 'pending'), i.candidates
      from customer.client_field_values v
      left join customer.value_interpretations i on i.field_value_id = v.id and i.output_field = coalesce(f.output_field, f.key)
     where v.field_key = p_field and customer.std_key(v.value) = p_key;$old$;
  v_new text := $new$    insert into std_one
    with matching as materialized (
      select v.id, v.client_id, v.value, v.source
        from customer.client_field_values v
       where v.field_key = p_field and customer.std_key(v.value) = p_key
    ), interpretations as materialized (
      select i.field_value_id, i.status, i.candidates
        from customer.value_interpretations i
       where i.field_value_id = any(array(select id from matching))
         and i.output_field = coalesce(f.output_field, f.key)
    )
    -- Every interpretation belongs to matching. FULL JOIN has the same result
    -- as LEFT JOIN here and keeps the final join hash- or merge-based.
    select v.client_id, v.value, v.source, coalesce(i.status, 'pending'), i.candidates
      from matching v full join interpretations i on i.field_value_id = v.id;$new$;
begin
  if (length(v_body) - length(replace(v_body, v_old, ''))) <> length(v_old) then
    raise exception 'Expected one single-value interpretation lookup';
  end if;
  execute replace(v_body, v_old, v_new);
end $$;

-- Spelling frequencies vary widely. Let the outer lookup plan for the actual
-- field and normalized key on each pass.
alter function customer.recount_std_value(text, text)
  set plan_cache_mode = 'force_custom_plan';
