-- 0494: the part-key lookups of 0493 also work with an index of answers holding a comma.
--
-- Owner, 2026-12-03: building client_field_values_part_keys_idx over every
-- answer online ran the production database out of resources (it restarted:
-- "the database system is starting up") and left the index invalid. On
-- production the index is built instead over answers holding a comma only:
--   create index concurrently client_field_values_part_keys_idx
--     on customer.client_field_values using gin (customer.std_part_keys(field_key, value))
--     where value like '%,%';
-- 0493 accepts it (create index if not exists, then checks it is valid).
--
-- An answer without a comma is found by the existing (field_key,
-- std_key(value)) index, so the lookups of 0493 now ask for
-- std_key(value) = key OR (value like '%,%' AND part keys contain key):
-- Postgres combines both indexes (BitmapOr), with the comma-only index or with
-- the full one a fresh database builds in 0493. The results are the same: the
-- exact part check that follows each lookup is unchanged.

create function customer._patch_0494(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0494: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;

select customer._patch_0494('customer.run_std_job_batch(uuid,integer)'::regprocedure,
  $o$         and customer.std_part_keys(v.field_key, v.value) @> array[j.field_key || ':' || j.input_key]$o$,
  $n$         and (customer.std_key(v.value) = j.input_key
              or (v.value like '%,%' and customer.std_part_keys(v.field_key, v.value) @> array[j.field_key || ':' || j.input_key]))$n$, 1);
select customer._patch_0494('customer.recount_std_value(text,text)'::regprocedure,
  $o$     where v.field_key = p_field and customer.std_part_keys(v.field_key, v.value) @> array[p_field || ':' || p_key]$o$,
  $n$     where v.field_key = p_field
       and (customer.std_key(v.value) = p_key
            or (v.value like '%,%' and customer.std_part_keys(v.field_key, v.value) @> array[p_field || ':' || p_key]))$n$, 1);
drop function customer._patch_0494(regprocedure, text, text, integer);
