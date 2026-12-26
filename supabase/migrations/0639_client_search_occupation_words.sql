-- 0639: the proposed occupation words (owner approval needed before use, 2026-12-26).
-- This migration only stores the proposal. Nothing changes in the search or the clean-up until
--   select customer.occupation_words_apply();
-- is run after the owner approves the list in the PR. Undo: select customer.occupation_words_undo();
-- It extends the one occupation list (customer.ref_values, ref_aliases); there is no second vocabulary.

create table customer.occupation_word_proposals (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_-]{0,80}$'),
  label text not null,
  parent_code text,
  words text[] not null default '{}',
  value_created boolean not null default false,
  parent_set boolean not null default false,
  aliases_created text[] not null default '{}',
  applied_at timestamptz
);
alter table customer.occupation_word_proposals enable row level security;
revoke all on customer.occupation_word_proposals from public, anon, authenticated;

insert into customer.occupation_word_proposals (code, label, parent_code, words) values
  -- Groups
  ('accounts-and-finance', 'Accounts and Finance', null, '{}'),
  ('health', 'Health', null, '{}'),
  ('education', 'Education', null, '{}'),
  ('property', 'Property and Construction', null, '{}'),
  -- Accounts and finance. CFA and CS are not spellings of CA: each is its own value.
  ('chartered-accountant', 'Chartered Accountant', 'accounts-and-finance', '{ca,c a,chartered accountants,chartered accountancy,chartered acountant,charted accountant}'),
  ('chartered-financial-analyst', 'Chartered Financial Analyst (CFA)', 'accounts-and-finance', '{cfa,chartered financial analyst}'),
  ('company-secretary', 'Company Secretary (CS)', 'accounts-and-finance', '{cs,company secretary}'),
  ('accountant', 'Accountant', 'accounts-and-finance', '{accountants,accounts manager}'),
  ('tax-consultant', 'Tax Consultant', 'accounts-and-finance', '{tax consultants,gst consultant}'),
  ('banker', 'Banker', 'accounts-and-finance', '{bankers,bank manager,bank employee}'),
  ('finance', 'Finance', 'accounts-and-finance', '{financier,financial advisor,stock broker}'),
  -- Health
  ('doctor', 'Doctor', 'health', '{dr,doctors,surgeon,physician,gynaecologist,dermatologist}'),
  ('physiotherapist', 'Physiotherapist', 'health', '{physiotherapy}'),
  ('pharmacist', 'Pharmacist', 'health', '{chemist,medical store}'),
  ('nurse', 'Nurse', 'health', '{nursing}'),
  -- Education
  ('teacher', 'Teacher', 'education', '{teachers,teaching,school teacher}'),
  ('professor', 'Professor', 'education', '{prof,lecturer}'),
  ('school-principal', 'School Principal', 'education', '{}'),
  -- Law
  ('lawyer', 'Lawyer', null, '{adv,advocate,advocates,lawyers,solicitor}'),
  -- Property and construction
  ('builder', 'Builder', 'property', '{builders,developers,builders and developers}'),
  ('contractor', 'Contractor', 'property', '{contractors}'),
  ('architect', 'Architect', 'property', '{architects,architecture}'),
  ('real-estate', 'Real Estate', 'property', '{realtor,realtors,estate agent,property dealer}'),
  -- Trade
  ('jewellery-business', 'Jewellery Business', 'business', '{jeweller,jewellers,jeweler,jewelers,jwellers,jweller,jewelry,jewellery,jwellery,jewels,goldsmith,gold smith,bullion}'),
  ('engineer', 'Engineer', null, '{engineers,er}'),
  ('fashion-designer', 'Fashion Designer', 'designer', '{fashion designers}'),
  ('garments', 'Garments', 'business', '{garment,textile,textiles,saree shop}'),
  ('housewife', 'Housewife', null, '{house maker,homemaker}'),
  ('police', 'Police', 'salaried', '{police officer,police inspector}');

create function customer.occupation_words_apply() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p customer.occupation_word_proposals; v_id uuid; v_parent uuid; w text; v_added text[]; v_new boolean; v_set boolean; n_values integer := 0; n_words integer := 0; n_parents integer := 0;
begin
  -- Values first (groups included), then parents and words.
  for p in select * from customer.occupation_word_proposals where applied_at is null loop
    insert into customer.ref_values (domain, code, label) values ('occupation', p.code, p.label)
    on conflict (domain, code) do update set active = true where not customer.ref_values.active and p.value_created returning id into v_id;
    if v_id is not null then
      insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind) values (v_id, 'occupation', p.label, customer.std_key(p.label), 'label') on conflict do nothing;
      update customer.occupation_word_proposals set value_created = true where code = p.code;
      n_values := n_values + 1;
    end if;
  end loop;
  for p in select * from customer.occupation_word_proposals where applied_at is null loop
    select id into v_id from customer.ref_values where domain = 'occupation' and code = p.code;
    v_set := false; v_added := '{}';
    if p.parent_code is not null then
      select id into v_parent from customer.ref_values where domain = 'occupation' and code = p.parent_code;
      update customer.ref_values set parent_id = v_parent, updated_at = now() where id = v_id and parent_id is null and v_parent is not null and v_parent <> v_id;
      v_set := found; if v_set then n_parents := n_parents + 1; end if;
    end if;
    foreach w in array p.words loop
      -- A word that already names another occupation stays with it.
      if not exists (select 1 from customer.ref_aliases a where a.domain = 'occupation' and a.alias_key = customer.std_key(w)) then
        insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind) values (v_id, 'occupation', w, customer.std_key(w), 'spelling') on conflict do nothing;
        v_added := v_added || customer.std_key(w); n_words := n_words + 1;
      end if;
    end loop;
    update customer.occupation_word_proposals set parent_set = v_set, aliases_created = v_added, applied_at = now() where code = p.code;
  end loop;
  return jsonb_build_object('values', n_values, 'words', n_words, 'parents', n_parents);
end $$;

create function customer.occupation_words_undo() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p customer.occupation_word_proposals; n integer := 0;
begin
  for p in select * from customer.occupation_word_proposals where applied_at is not null loop
    delete from customer.ref_aliases a using customer.ref_values v where v.id = a.value_id and v.domain = 'occupation' and v.code = p.code and a.alias_key = any (p.aliases_created) and a.kind <> 'label';
    if p.parent_set then update customer.ref_values set parent_id = null, updated_at = now() where domain = 'occupation' and code = p.code; end if;
    -- A value the clean-up already uses is switched off, not deleted.
    if p.value_created then update customer.ref_values set active = false, updated_at = now() where domain = 'occupation' and code = p.code; end if;
    update customer.occupation_word_proposals set applied_at = null, parent_set = false, aliases_created = '{}' where code = p.code;
    n := n + 1;
  end loop;
  return jsonb_build_object('undone', n);
end $$;
revoke all on function customer.occupation_words_apply(), customer.occupation_words_undo() from public, anon, authenticated;
