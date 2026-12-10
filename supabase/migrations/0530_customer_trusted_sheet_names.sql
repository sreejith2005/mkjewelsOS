-- 0530 Trusted sheets list the real spreadsheet and tab (owner, 2026-12-10:
-- "i am not seeing all the sheets ... 'MK CENTRALIZED CLIENT DATABASE' with a
-- tab called 'MASTER DATABASE'").
--
-- Every tab was listed, but by its customer-facing source name: four tabs of
-- MK CENTRALIZED CLIENT DATABASE (MASTER DATABASE, ALL OLD FINAL DATA,
-- NO NAME, NO NUMBER) are all called "Source not recorded" there (0434), so
-- MASTER DATABASE could not be told apart. customer.source_tables now keeps
-- the spreadsheet and the tab as the sheet sync reads them
-- (supabase/functions/customer-sheets-sync, which names the spreadsheets by
-- secret only; the titles below are the ones the owner uses), and
-- customer_trusted_sources returns them, sorted by spreadsheet and tab.
-- Labels shown elsewhere are unchanged.

alter table customer.source_tables add column sheet_name text, add column tab_name text;

update customer.source_tables t set sheet_name = v.sheet, tab_name = v.tab
  from (values
  ('runo', 'LIVE RUNO INTERACTION_13-08-2026', 'Interactions'),
  ('runo_live', 'LIVE RUNO 26-11-2026', 'INTERACTION'),
  ('runo_call_log', 'LIVE RUNO 26-11-2026', 'CALL LOG'),
  ('runo_call_log_old', 'LIVE RUNO INTERACTION_13-08-2026', 'Call logs'),
  ('runo_old', 'Runo old data', '25-26'),
  ('instagram_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'INSTAGRAM FMS'),
  ('instagram_ads_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'INSTAGRAM ADDS FMS'),
  ('doubletick_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'DOUBLE TICK FMS'),
  ('website_chat_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'WEBSITE CHAT FMS'),
  ('not_bought_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'NOT BOUGHT FMS'),
  ('references_calling_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'REFERENCES CALLING FMS'),
  ('order_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'ORDER FMS'),
  ('repair_fms', 'FMS sheet (Instagram, DoubleTick, website chat, not bought, references, orders, repairs)', 'REPAIR FMS'),
  ('zoho', 'Zoho CRM export', 'ZOHO DATA'),
  ('exhibition', 'Exhibition sheet', 'Master'),
  ('exhibition_old', 'Old exhibition sheet', 'UNIQUE MASTER'),
  ('customer_data', 'Customer data sheet', 'Masterdata'),
  ('customer_data_abroad', 'Customer data sheet', 'Abroad'),
  ('master_sheet', 'MK CENTRALIZED CLIENT DATABASE', 'MASTER DATABASE'),
  ('master_wrong_number', 'MK CENTRALIZED CLIENT DATABASE', 'WRONG NUMBER'),
  ('master_dont_contact', 'MK CENTRALIZED CLIENT DATABASE', 'DONT CONTACT ANYMORE'),
  ('master_buyer_list', 'MK CENTRALIZED CLIENT DATABASE', 'ALL BUYER LIST'),
  ('master_buyer_soft', 'MK CENTRALIZED CLIENT DATABASE', 'BUYER / NON BUYER SOFT'),
  ('master_old_final', 'MK CENTRALIZED CLIENT DATABASE', 'ALL OLD FINAL DATA'),
  ('master_no_name', 'MK CENTRALIZED CLIENT DATABASE', 'NO NAME'),
  ('master_no_number', 'MK CENTRALIZED CLIENT DATABASE', 'NO NUMBER'),
  ('master_bangalore_buyers', 'MK CENTRALIZED CLIENT DATABASE', 'BANGALORE BUYER LIST'),
  ('master_scot', 'MK CENTRALIZED CLIENT DATABASE', 'SCOT'),
  ('master_chirayu_app', 'MK CENTRALIZED CLIENT DATABASE', 'CHIRAYU APP'),
  ('software_account_list', 'MK CENTRALIZED CLIENT DATABASE', 'Account List'),
  ('ahd_contact_list', 'MK CENTRALIZED CLIENT DATABASE', 'AHEMDABAD list'),
  ('walkin', 'Walk-in sheet (Mumbai)', 'WALKIN DATASET'),
  ('walkin_family', 'Walk-in sheet (Mumbai)', 'FAMILY DATA'),
  ('ahd_walkin', 'Walk-in sheet (Ahmedabad)', 'WALKIN DATASET'),
  ('ahd_walkin_family', 'Walk-in sheet (Ahmedabad)', 'FAMILY DATA'),
  ('ahd_referral', 'Walk-in sheet (Ahmedabad)', 'REFERRALS'),
  ('referral', 'Walk-in sheet (Mumbai)', 'REFERRALS'),
  ('sales_mumbai_2020_2024', 'DATA FOR SREEJIT S DATA', '01-12-2020 TO 14-01-2024'),
  ('sales_mumbai_2024_2025', 'DATA FOR SREEJIT S DATA', '15-01-2024 TO 31-03-2025'),
  ('sales_mumbai_2025_2026', 'DATA FOR SREEJIT S DATA', '01-04-2025 TO 31-03-2026'),
  ('sales_mumbai_2026_2027', 'DATA FOR SREEJIT S DATA', '01-04-2026 TO 31-03-2027'),
  ('scot_mumbai', 'DATA FOR SREEJIT S DATA', 'SCOT'),
  ('sales_ahd_2023_2024', 'DATA FOR SREEJIT S DATA', 'A-01-04-2023 TO 31-03-2024'),
  ('sales_ahd_2024_2025', 'DATA FOR SREEJIT S DATA', 'A-01-04-2024 TO 31-03-2025'),
  ('sales_ahd_2025_2026', 'DATA FOR SREEJIT S DATA', 'A-01-04-2025 TO 31-03-2026'),
  ('sales_ahd_2026_2027', 'DATA FOR SREEJIT S DATA', 'A-01-04-2026 TO 31-03-2027'),
  ('scot_ahd', 'DATA FOR SREEJIT S DATA', 'A-SCOT')
  ) as v(source, sheet, tab)
 where t.source = v.source;

do $$
declare body text;
  v_old text := $o$          'source', st.source, 'label', st.label, 'one_time', st.one_time, 'franchise_code', st.franchise_code,$o$;
  v_new text := $n$          'source', st.source, 'label', st.label, 'one_time', st.one_time, 'franchise_code', st.franchise_code,
          'sheet', st.sheet_name, 'tab', st.tab_name,$n$;
  v_old2 text := $o$        order by (t.id is null), st.label), '[]'::jsonb)$o$;
  v_new2 text := $n$        order by (t.id is null), st.sheet_name nulls last, st.tab_name, st.label), '[]'::jsonb)$n$;
begin
  body := replace(pg_get_functiondef('public.customer_trusted_sources()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0530: customer_trusted_sources has changed';
  end if;
  execute replace(replace(body, v_old, v_new), v_old2, v_new2);
end $$;

-- The tab's own name wherever a trusted sheet is named: Trusted sheets history,
-- "Trusted sheet: …" on a customer's page, and Verified by trusted sheets.
do $$
declare body text; f text; v_old text; v_new text;
begin
  for f, v_old, v_new in values
    ('public.customer_trusted_sources()', $o$'source', t.source, 'label', st.label,$o$, $n$'source', t.source, 'label', coalesce(st.tab_name, st.label),$n$),
    ('customer.client_verification_json(uuid)', $o$'source_label', coalesce(st.label, ft.name),$o$, $n$'source_label', coalesce(st.tab_name, st.label, ft.name),$n$),
    ('public.customer_verification_overview(jsonb)', $o$jsonb_build_object('source', t.source, 'label', st.label, 'customers', t.n)$o$, $n$jsonb_build_object('source', t.source, 'label', coalesce(st.tab_name, st.label), 'customers', t.n)$n$)
  loop
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0530: % has changed', f; end if;
    execute replace(body, v_old, v_new);
  end loop;
end $$;
