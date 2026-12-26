-- 0648: one client profile for CRM V1 (owner 2026-12-26). The page needs what Client 360 reads and the whole client
-- record. One function returns both, so opening a client counts once against the hourly limit (0558), as it should.
-- Nothing is stored differently and the two functions it reads are unchanged.

/** {"overview": crm_v1_client_360, "record": customer_get_client_page}, or {"merged_into": code}. */
create function public.customer_client_profile__unmasked(p_client_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_overview jsonb; v_record jsonb;
begin
  -- The Client 360 body is shared by both CRMs: here it reads CRM V1, the main client database (0566).
  perform set_config('customer.crm', 'v1', true); perform set_config('customer.book', 'main', true);
  v_overview := public.crm_v2_client_360__v2(p_client_code);
  if not v_overview ? 'merged_into' then v_record := public.customer_get_client_page__unmasked(p_client_code); end if;
  perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);
  return case when v_record is null then v_overview else jsonb_build_object('overview', v_overview, 'record', v_record) end;
end $$;

/**
 * When a person last opened a client's profile. Reading the same client again within ten minutes (after a remark, a
 * check or a correction is saved, or coming Back) is the same opening; the limit is about how many clients are opened.
 */
create table customer.profile_openings (
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  client_code text not null,
  opened_at timestamptz not null default now(),
  primary key (user_profile_id, client_code)
);
alter table customer.profile_openings enable row level security;
revoke all on customer.profile_openings from public, anon, authenticated;

create function customer.count_opening(p_function text, p_client_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (public.current_profile()).id;
begin
  if v_me is null then return; end if;
  insert into customer.profile_openings as o (user_profile_id, client_code) values (v_me, left(upper(btrim(coalesce(p_client_code, ''))), 40))
  on conflict (user_profile_id, client_code) do update set opened_at = now() where o.opened_at < now() - interval '10 minutes';
  if not found then return; end if;
  -- Refused at the limit: the refusal undoes the line above, so trying again is refused again.
  perform customer.count_access(p_function);
  delete from customer.profile_openings where user_profile_id = v_me and opened_at < now() - interval '1 day';
end $$;
revoke all on function customer.count_opening(text, text) from public, anon, authenticated;

-- Through the same generated wrapper as every customer function (0557, 0558).
create function public.customer_client_profile(p_client_code text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_opening('customer_client_profile', $1);
    v_result := public.customer_client_profile__unmasked($1);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_client_profile', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$1]::text[]));
end $function$;
revoke all on function public.customer_client_profile__unmasked(text), public.customer_client_profile(text) from public, anon, authenticated;
grant execute on function public.customer_client_profile(text) to authenticated;

do $patch$
declare v text; w text;
begin
  v := pg_get_functiondef('customer.access_kind(text)'::regprocedure);
  w := replace(v, $a$when f in ('customer_get_client_page', $a$, $b$when f in ('customer_client_profile', 'customer_get_client_page', $b$);
  if w = v then raise exception '0648: customer.access_kind has changed; review the patch'; end if;
  execute w;
end $patch$;
