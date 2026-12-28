-- 0659: What a visit row says besides its columns (owner 2026-12-28): the client's phone, what kind of contact it was, who
-- entered it and who attended, the reason and the remark, and the photos. Lists ask once for the visits on the screen, so the
-- big list functions stay as they are and a screen works without this one. Read only; nothing stored changes.
--
-- Photos of the app's own walk-ins are private files: only those the person may already open (can_read_form_submission) are
-- named, and they are opened through get_form_upload_path. Visits from the sheets hold links to Google Drive instead.

create function public.crm_visit_extras__v2(p_codes text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_view uuid[]; v_codes text[];
begin
  perform customer.crm_assert_view();
  v_codes := array(select distinct upper(btrim(x)) from unnest(coalesce(p_codes, '{}')) x where btrim(x) <> '');
  if cardinality(v_codes) > 200 then raise exception 'Ask for at most 200 visits' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view('all');
  return (
    select coalesce(jsonb_object_agg(i.interaction_code, jsonb_strip_nulls(jsonb_build_object(
        'phone', ph.phone, 'channel', i.channel, 'purpose', i.purpose,
        'branch', coalesce(b.name, nullif(btrim(i.store_name), '')),
        'crm', coalesce(cu.employee_name, nullif(btrim(i.recorded_by_name), '')),
        'salesperson', coalesce(su.employee_name, nullif(btrim(i.staff_name), '')),
        'reason', rs.reasons, 'remark', left(nullif(btrim(i.notes), ''), 1000),
        'files', nullif(coalesce(own.files, '[]'::jsonb) || coalesce(sheet.files, '[]'::jsonb), '[]'::jsonb)))), '{}'::jsonb)
      from customer.interactions i
      join customer.clients c on c.id = i.client_id
      left join public.branches b on b.id = i.branch_id
      left join public.user_profiles cu on cu.id = i.recorded_by_user_id
      left join public.user_profiles su on su.id = i.staff_user_id
      left join lateral (select p.phone from customer.client_phones_shown p where p.client_id = c.id
                          order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true
      left join lateral (select string_agg(distinct fv.value, '; ') as reasons from customer.client_field_values_shown fv
                          where fv.interaction_id = i.id and fv.field_key = 'not_bought_reasons') rs on true
      -- The submission behind it: a walk-in's saved form, or the form itself.
      left join lateral (select case when i.external_ref ~ '^[0-9a-f-]{36}$' then
                            case when i.source = 'crm_walkin' then (select q.form_submission_id from customer.walkin_queue q where q.id = i.external_ref::uuid and q.tenant_id = v_tenant)
                                 else i.external_ref::uuid end end as id) s on true
      left join lateral (select jsonb_agg(jsonb_build_object('id', f.id, 'field', f.field_key, 'name', f.original_filename, 'mime', f.mime_type)
                                          order by (f.field_key = 'remark_photos') desc, f.created_at, f.id) as files
                           from public.form_submission_files f
                          where s.id is not null and f.form_submission_id = s.id and f.tenant_id = v_tenant and f.removed_at is null
                            and (f.mime_type like 'image/%' or f.mime_type like 'video/%') and public.can_read_form_submission(s.id)) own on true
      -- The sheet row a visit came from, as it was sent. Only links to Google's own file pages: a cell can hold anything.
      left join lateral (select jsonb_agg(jsonb_build_object('field', w.field, 'url', w.url) order by w.ord) as files
                           from customer.ingest_rows r
                           cross join lateral (select k.ord, k.field, btrim(r.payload ->> k.title) as url from (values
                              (1, 'upload', 'UPLOAD'), (2, 'thank_you_note', 'THANK-YOU NOTE - PHOTO URL'), (3, 'google_review', 'GOOGLE REVIEW - SCREENSHOT URL'),
                              (4, 'testimonial', 'TESTIMONIAL - MEDIA URL'), (5, 'feedback_form', 'FEEDBACK FORM - SCREENSHOT URL'),
                              (6, 'instagram', 'INSTAGRAM FOLLOW - PROOF URL'), (7, 'referrals', 'REFERRALS - PROOF URL')) k(ord, field, title)) w
                          where r.id = i.source_row and i.source in ('walkin', 'ahd_walkin') and r.tenant_id = v_tenant
                            and w.url ~ '^https://(drive|docs)\.google\.com/[^[:space:]"<>]+$') sheet on true
     where i.tenant_id = v_tenant and i.interaction_code = any (v_codes) and i.archived_at is null
       and (v_view is null or c.franchise_group_id = any (v_view)));
end $$;
revoke all on function public.crm_visit_extras__v2(text[]) from public, anon, authenticated;

-- The two entries, shaped like every CRM entry (0535, 0557, 0558, 0566).
create function public.crm_visit_extras(p_codes text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_visit_extras');
    v_result := public.crm_visit_extras__v2($1);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_visit_extras', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, '{}'::text[]);
end $$;

create function public.crm_v1_visit_extras(p_codes text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.crm', 'v1', true); perform set_config('customer.book', 'main', true);
  begin
    perform customer.count_access('crm_v1_visit_extras');
    v_result := public.crm_visit_extras__v2($1);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);
    return customer.refuse('crm_v1_visit_extras', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);
  return customer.mask_out(v_result, '{}'::text[]);
end $$;

do $$
declare fn regprocedure;
begin
  foreach fn in array array['public.crm_visit_extras(text[])'::regprocedure, 'public.crm_v1_visit_extras(text[])'::regprocedure] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end $$;

notify pgrst, 'reload schema';
