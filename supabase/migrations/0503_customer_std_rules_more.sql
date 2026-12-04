-- 0503: Clean up data, more done by rules (owner, 2026-12-04, after 0502:
-- "much better now but it can be even better ... even simple things like
-- country pakistan and bought categories REPAIR or referral").
--
-- Seen in the table: Country "PAKISTAN", "RUSSIAN FEDERATION"; State "NEW SOUTH
-- WALES", "FLORIDA"; City "Nellore", "KADAPA", "Bagalkot", "BRAMPTON"; How they
-- came "Call", "Web-site"; Bought categories "REPAIR" all waited for the AI;
-- Buyer status "6414236111" (a phone number) waited for a person.
--
-- 1. Places by rule:
--    - every country of the world, with common other names ("Russian
--      Federation", "Pakistan", "USA", "Holland");
--    - the states and provinces of the countries customers write most (United
--      States, Canada, Australia, United Kingdom, South Africa; UAE cities), and the
--      cities abroad where customers live (Brampton, Dubai, Leicester ...);
--    - Indian cities whose district has another official name (Nellore in SPSR
--      Nellore, Kadapa in YSR, Bagalkot in Bagalkote, Mangaluru in Dakshina
--      Kannada ...) and the cities of the owner's Apps Script (AiAudit.gs);
--    - a city and its district with the same name ("Thane" the city, in Thane
--      district) are one line, not two meanings: the field decides (City ->
--      the city).
--    A value that exists only gains spellings; no spelling gets a second meaning.
-- 2. How they came: "Call", "Web-site", "Ref", "Insta", "FB", "Walkin" ...
-- 3. Categories: Repair, Polishing, Resizing and the common pieces (Anklet,
--    Toe Ring, Maang Tikka, Kada, Jhumka, Choker, Solitaire, Gold Coin ...).
-- 4. Rules for any list field:
--    - a number of 6 or more digits (a phone number) is "not a real value"
--      (in a place field, any answer without letters, as when answers are read);
--    - another form of one word ("Call" -> Calling, "Repairs" -> Repair), when
--      exactly one value fits.
-- 5. Rule engine version 4: every spelling is looked at again.
--
-- Nothing here is one-time: the starter spellings stay in the lists, the rule
-- engine runs every minute on every new spelling an import brings (new ones
-- first), and with "Apply all N rule fixes" on, what it resolves is applied by
-- itself.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- A place of a kind: found by its name or a spelling, else created (only when no other place uses the name).
create function customer.std_place_seed(p_label text, p_kind text, p_parent uuid, p_aliases text[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_alias text; v_key text;
begin
  if p_label is null then return null; end if;
  v_id := customer.std_seed_find('place', p_label, array[p_kind]);
  if v_id is null then
    select customer.std_seed_find('place', x, array[p_kind]) into v_id from unnest(p_aliases) x
     where customer.std_seed_find('place', x, array[p_kind]) is not null limit 1;
  end if;
  if v_id is null then
    -- A name another place already uses is not created again (Georgia, Punjab ...), except under its own parent line.
    if exists (select 1 from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
                where a.domain = 'place' and a.alias_key = customer.std_key(p_label) and v.active
                  and (p_parent is null or v.id <> p_parent)) then
      return null;
    end if;
    v_id := customer.create_ref_value('place', p_label, p_kind, p_parent, null);
  end if;
  foreach v_alias in array p_aliases loop
    v_key := customer.std_key(v_alias);
    continue when v_key is null or exists (select 1 from customer.ref_aliases where domain = 'place' and alias_key = v_key);
    insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
    values (v_id, 'place', v_alias, v_key, case when length(replace(v_key, ' ', '')) <= 3 then 'abbreviation' else 'spelling' end)
    on conflict do nothing;
  end loop;
  return v_id;
end $$;

-- The one active district known by one of these names.
create function customer.std_district_find(p_names text[]) returns uuid
language sql stable set search_path = '' as $$
  select case when count(distinct v.id) = 1 then min(v.id::text)::uuid end
    from customer.ref_values v
   where v.domain = 'place' and v.kind = 'district' and v.active
     and (customer.std_key(v.label) = any (select customer.std_key(x) from unnest(p_names) x)
          or exists (select 1 from customer.ref_aliases a where a.value_id = v.id
                       and a.alias_key = any (select customer.std_key(x) from unnest(p_names) x)));
$$;

-- An Indian city under its district; the city may share its district's name.
create function customer.std_india_city(p_city text, p_districts text[], p_aliases text[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_district uuid; v_id uuid; v_alias text; v_key text;
begin
  v_district := customer.std_district_find(p_districts);
  v_id := customer.std_seed_find('place', p_city, array['city', 'locality']);
  if v_id is null and v_district is null then return null; end if;
  if v_id is null then
    -- Only the district itself may already use the name.
    if exists (select 1 from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
                where a.domain = 'place' and a.alias_key = customer.std_key(p_city) and v.active and v.id <> v_district) then
      return null;
    end if;
    v_id := customer.create_ref_value('place', p_city, 'city', v_district, null);
  end if;
  foreach v_alias in array p_aliases loop
    v_key := customer.std_key(v_alias);
    continue when v_key is null or exists (select 1 from customer.ref_aliases where domain = 'place' and alias_key = v_key);
    insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind) values (v_id, 'place', v_alias, v_key, 'spelling') on conflict do nothing;
  end loop;
  return v_id;
end $$;

-- Several places with one name that are one line (Thane city in Thane district): the field's own kind, else the most specific.
create function customer.std_place_one_line(p_ids uuid[], p_out text) returns uuid
language sql stable set search_path = '' as $$
  with p as (select v.id, v.kind from customer.ref_values v where v.id = any (p_ids))
  select case when exists (select 1 from p a, p b where a.id <> b.id
                             and customer.ref_ancestor(a.id, b.kind) is distinct from b.id
                             and customer.ref_ancestor(b.id, a.kind) is distinct from a.id)
              then null
              else (select p.id from p order by (customer.place_output(p.kind) = p_out) desc,
                      case p.kind when 'locality' then 1 when 'city' then 2 when 'district' then 3 when 'state' then 4 else 5 end limit 1) end;
$$;
revoke all on function customer.std_place_seed(text, text, uuid, text[]), customer.std_district_find(text[]),
  customer.std_india_city(text, text[], text[]), customer.std_place_one_line(uuid[], text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Places
-- ---------------------------------------------------------------------------
do $$
declare v_country uuid; v_state uuid; r record;
begin
  -- Countries.
  perform customer.std_place_seed(x.label, 'country', null, x.aliases) from (values
    ('Afghanistan', '{}'::text[]), ('Albania', '{}'), ('Algeria', '{}'), ('Andorra', '{}'), ('Angola', '{}'), ('Argentina', '{}'), ('Armenia', '{}'),
    ('Australia', array['aus', 'aussie']), ('Austria', '{}'), ('Azerbaijan', '{}'), ('Bahamas', array['the bahamas']), ('Bahrain', array['kingdom of bahrain']),
    ('Bangladesh', array['bangla desh']), ('Barbados', '{}'), ('Belarus', '{}'), ('Belgium', '{}'), ('Belize', '{}'), ('Benin', '{}'), ('Bhutan', '{}'),
    ('Bolivia', '{}'), ('Bosnia and Herzegovina', array['bosnia']), ('Botswana', '{}'), ('Brazil', array['brasil']), ('Brunei', array['brunei darussalam']),
    ('Bulgaria', '{}'), ('Cambodia', '{}'), ('Cameroon', '{}'), ('Canada', array['canda']), ('Chile', '{}'), ('China', array['prc', 'peoples republic of china']),
    ('Colombia', '{}'), ('Costa Rica', '{}'), ('Croatia', '{}'), ('Cuba', '{}'), ('Cyprus', '{}'), ('Czech Republic', array['czechia']),
    ('Denmark', '{}'), ('Djibouti', '{}'), ('Dominican Republic', '{}'), ('Ecuador', '{}'), ('Egypt', '{}'), ('Estonia', '{}'), ('Ethiopia', '{}'),
    ('Fiji', '{}'), ('Finland', '{}'), ('France', '{}'), ('Gabon', '{}'), ('Georgia', '{}'), ('Germany', array['deutschland']), ('Ghana', '{}'),
    ('Greece', '{}'), ('Guatemala', '{}'), ('Guyana', '{}'), ('Honduras', '{}'), ('Hong Kong', array['hongkong', 'hk']), ('Hungary', '{}'),
    ('Iceland', '{}'), ('Indonesia', '{}'), ('Iran', '{}'), ('Iraq', '{}'), ('Ireland', array['republic of ireland', 'eire']), ('Israel', '{}'),
    ('Italy', array['italia']), ('Jamaica', '{}'), ('Japan', '{}'), ('Jordan', '{}'), ('Kazakhstan', '{}'), ('Kenya', '{}'), ('Kuwait', '{}'),
    ('Kyrgyzstan', '{}'), ('Laos', '{}'), ('Latvia', '{}'), ('Lebanon', '{}'), ('Libya', '{}'), ('Lithuania', '{}'), ('Luxembourg', '{}'),
    ('Macau', array['macao']), ('Madagascar', '{}'), ('Malawi', '{}'), ('Malaysia', '{}'), ('Maldives', '{}'), ('Mali', '{}'), ('Malta', '{}'),
    ('Mauritius', '{}'), ('Mexico', '{}'), ('Moldova', '{}'), ('Monaco', '{}'), ('Mongolia', '{}'), ('Montenegro', '{}'), ('Morocco', '{}'),
    ('Mozambique', '{}'), ('Myanmar', array['burma']), ('Namibia', '{}'), ('Nepal', '{}'), ('Netherlands', array['holland', 'the netherlands']),
    ('New Zealand', array['nz']), ('Nicaragua', '{}'), ('Nigeria', '{}'), ('North Macedonia', array['macedonia']), ('Norway', '{}'), ('Oman', array['sultanate of oman']),
    ('Pakistan', array['pak']), ('Panama', '{}'), ('Papua New Guinea', '{}'), ('Paraguay', '{}'), ('Peru', '{}'), ('Philippines', array['phillipines', 'philipines']),
    ('Poland', '{}'), ('Portugal', '{}'), ('Qatar', '{}'), ('Romania', '{}'), ('Russia', array['russian federation']), ('Rwanda', '{}'),
    ('Saudi Arabia', array['kingdom of saudi arabia']), ('Senegal', '{}'), ('Serbia', '{}'), ('Seychelles', '{}'), ('Singapore', array['sg']),
    ('Slovakia', '{}'), ('Slovenia', '{}'), ('Somalia', '{}'), ('South Africa', array['rsa']), ('South Korea', array['korea', 'republic of korea']),
    ('Spain', array['espana']), ('Sri Lanka', array['srilanka', 'ceylon']), ('Sudan', '{}'), ('Suriname', '{}'), ('Sweden', '{}'),
    ('Switzerland', array['swiss']), ('Syria', '{}'), ('Taiwan', '{}'), ('Tajikistan', '{}'), ('Tanzania', '{}'), ('Thailand', '{}'),
    ('Trinidad and Tobago', array['trinidad']), ('Tunisia', '{}'), ('Turkey', array['turkiye']), ('Turkmenistan', '{}'), ('Uganda', '{}'),
    ('Ukraine', '{}'), ('United Arab Emirates', array['emirates', 'u a e']), ('United Kingdom', array['britain', 'great britain', 'uk']),
    ('United States', array['usa', 'us', 'america', 'united states of america', 'u s a']), ('Uruguay', '{}'), ('Uzbekistan', '{}'),
    ('Venezuela', '{}'), ('Vietnam', array['viet nam']), ('Yemen', '{}'), ('Zambia', '{}'), ('Zimbabwe', '{}')) as x(label, aliases);

  -- States and provinces abroad.
  for r in select * from (values
    ('United States', array['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Hawaii', 'Idaho',
      'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi',
      'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio',
      'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia',
      'Washington', 'West Virginia', 'Wisconsin', 'Wyoming']),
    ('Canada', array['Ontario', 'Quebec', 'British Columbia', 'Alberta', 'Manitoba', 'Saskatchewan', 'Nova Scotia', 'New Brunswick',
      'Newfoundland and Labrador', 'Prince Edward Island']),
    ('Australia', array['New South Wales', 'Victoria', 'Queensland', 'Western Australia', 'South Australia', 'Tasmania', 'Northern Territory',
      'Australian Capital Territory']),
    ('United Kingdom', array['England', 'Scotland', 'Wales', 'Northern Ireland']),
    ('South Africa', array['Western Cape', 'Eastern Cape', 'Northern Cape', 'Gauteng', 'KwaZulu-Natal', 'Free State', 'Limpopo', 'Mpumalanga', 'North West'])
  ) as t(country, states) loop
    v_country := customer.std_seed_find('place', r.country, array['country']);
    continue when v_country is null;
    perform customer.std_place_seed(s, 'state', v_country, '{}') from unnest(r.states) s;
  end loop;
  v_state := customer.std_seed_find('place', 'New South Wales', array['state']);
  if v_state is not null then perform customer.std_place_seed('New South Wales', 'state', null, array['nsw']); end if;
  v_state := customer.std_seed_find('place', 'Queensland', array['state']);
  if v_state is not null then perform customer.std_place_seed('Queensland', 'state', null, array['qld']); end if;
  v_state := customer.std_seed_find('place', 'KwaZulu-Natal', array['state']);
  if v_state is not null then perform customer.std_place_seed('KwaZulu-Natal', 'state', null, array['kzn', 'natal']); end if;

  -- Cities abroad, under their state or country.
  for r in select * from (values
    ('Brampton', 'Ontario', 'state', '{}'::text[]), ('Toronto', 'Ontario', 'state', '{}'), ('Mississauga', 'Ontario', 'state', '{}'),
    ('Ottawa', 'Ontario', 'state', '{}'), ('Hamilton', 'Ontario', 'state', '{}'), ('Montreal', 'Quebec', 'state', '{}'),
    ('Vancouver', 'British Columbia', 'state', '{}'), ('Surrey', 'British Columbia', 'state', '{}'), ('Calgary', 'Alberta', 'state', '{}'),
    ('Edmonton', 'Alberta', 'state', '{}'), ('Winnipeg', 'Manitoba', 'state', '{}'),
    ('New York City', 'New York', 'state', array['nyc', 'new york city', 'manhattan']), ('Jersey City', 'New Jersey', 'state', '{}'),
    ('Edison', 'New Jersey', 'state', '{}'), ('Chicago', 'Illinois', 'state', '{}'), ('Houston', 'Texas', 'state', '{}'), ('Dallas', 'Texas', 'state', '{}'),
    ('Austin', 'Texas', 'state', '{}'), ('San Francisco', 'California', 'state', '{}'), ('San Jose', 'California', 'state', '{}'),
    ('Los Angeles', 'California', 'state', '{}'), ('Fremont', 'California', 'state', '{}'), ('Seattle', 'Washington', 'state', '{}'),
    ('Atlanta', 'Georgia', 'state', '{}'), ('Boston', 'Massachusetts', 'state', '{}'), ('Miami', 'Florida', 'state', '{}'), ('Orlando', 'Florida', 'state', '{}'),
    ('Philadelphia', 'Pennsylvania', 'state', '{}'), ('Detroit', 'Michigan', 'state', '{}'), ('Phoenix', 'Arizona', 'state', '{}'),
    ('Sydney', 'New South Wales', 'state', '{}'), ('Melbourne', 'Victoria', 'state', '{}'), ('Brisbane', 'Queensland', 'state', '{}'),
    ('Perth', 'Western Australia', 'state', '{}'), ('Adelaide', 'South Australia', 'state', '{}'),
    ('London', 'England', 'state', '{}'), ('Leicester', 'England', 'state', '{}'), ('Birmingham', 'England', 'state', '{}'),
    ('Manchester', 'England', 'state', '{}'), ('Wembley', 'England', 'state', '{}'), ('Harrow', 'England', 'state', '{}'),
    ('Edinburgh', 'Scotland', 'state', '{}'), ('Glasgow', 'Scotland', 'state', '{}'),
    ('Dubai', 'United Arab Emirates', 'country', '{}'), ('Abu Dhabi', 'United Arab Emirates', 'country', '{}'),
    ('Sharjah', 'United Arab Emirates', 'country', '{}'), ('Ajman', 'United Arab Emirates', 'country', '{}'),
    ('Ras Al Khaimah', 'United Arab Emirates', 'country', array['rak']), ('Fujairah', 'United Arab Emirates', 'country', '{}'),
    ('Cape Town', 'Western Cape', 'state', array['capetown']), ('Johannesburg', 'Gauteng', 'state', array['joburg']), ('Durban', 'KwaZulu-Natal', 'state', '{}'),
    ('Muscat', 'Oman', 'country', '{}'), ('Doha', 'Qatar', 'country', '{}'), ('Kuwait City', 'Kuwait', 'country', '{}'), ('Manama', 'Bahrain', 'country', '{}'),
    ('Riyadh', 'Saudi Arabia', 'country', '{}'), ('Jeddah', 'Saudi Arabia', 'country', array['jedda']), ('Dammam', 'Saudi Arabia', 'country', '{}'),
    ('Auckland', 'New Zealand', 'country', '{}'), ('Wellington', 'New Zealand', 'country', '{}'), ('Nairobi', 'Kenya', 'country', '{}'),
    ('Mombasa', 'Kenya', 'country', '{}'), ('Kampala', 'Uganda', 'country', '{}'), ('Dar es Salaam', 'Tanzania', 'country', '{}'),
    ('Kathmandu', 'Nepal', 'country', '{}'), ('Dhaka', 'Bangladesh', 'country', '{}'), ('Karachi', 'Pakistan', 'country', '{}'),
    ('Lahore', 'Pakistan', 'country', '{}'), ('Colombo', 'Sri Lanka', 'country', '{}'), ('Bangkok', 'Thailand', 'country', '{}'),
    ('Kuala Lumpur', 'Malaysia', 'country', '{}'), ('Jakarta', 'Indonesia', 'country', '{}'), ('Tokyo', 'Japan', 'country', '{}'),
    ('Shanghai', 'China', 'country', '{}'), ('Paris', 'France', 'country', '{}'), ('Frankfurt', 'Germany', 'country', '{}'),
    ('Berlin', 'Germany', 'country', '{}'), ('Munich', 'Germany', 'country', '{}'), ('Amsterdam', 'Netherlands', 'country', '{}'),
    ('Antwerp', 'Belgium', 'country', '{}'), ('Brussels', 'Belgium', 'country', '{}'), ('Zurich', 'Switzerland', 'country', '{}'),
    ('Geneva', 'Switzerland', 'country', '{}'), ('Milan', 'Italy', 'country', '{}'), ('Rome', 'Italy', 'country', '{}'),
    ('Madrid', 'Spain', 'country', '{}'), ('Barcelona', 'Spain', 'country', '{}'), ('Dublin', 'Ireland', 'country', '{}'),
    ('Moscow', 'Russia', 'country', '{}'), ('Istanbul', 'Turkey', 'country', '{}'), ('Lagos', 'Nigeria', 'country', '{}'),
    ('Port Louis', 'Mauritius', 'country', '{}')
  ) as c(city, parent, parent_kind, aliases) loop
    v_state := customer.std_seed_find('place', r.parent, array[r.parent_kind]);
    continue when v_state is null;
    perform customer.std_place_seed(r.city, 'city', v_state, r.aliases);
  end loop;

  -- Indian cities: renamed districts and the owner's Apps Script list (AiAudit.gs).
  perform customer.std_india_city(x.city, x.districts, x.aliases) from (values
    ('Nellore', array['spsr nellore', 'sri potti sriramulu nellore', 'nellore'], '{}'::text[]),
    ('Kadapa', array['y s r', 'ysr', 'ysr kadapa', 'y s r kadapa', 'kadapa', 'cuddapah'], array['cuddapah']),
    ('Bagalkot', array['bagalkote', 'bagalkot'], '{}'), ('Belagavi', array['belagavi', 'belgaum'], array['belgaum']),
    ('Kalaburagi', array['kalaburagi', 'gulbarga', 'kalaburgi'], array['gulbarga']), ('Vijayapura', array['vijayapura', 'bijapur'], array['bijapur']),
    ('Shivamogga', array['shivamogga', 'shimoga'], array['shimoga']), ('Ballari', array['ballari', 'bellary'], array['bellary']),
    ('Tumakuru', array['tumakuru', 'tumkur'], array['tumkur']), ('Chikkamagaluru', array['chikkamagaluru', 'chikmagalur'], array['chikmagalur']),
    ('Mangaluru', array['dakshina kannada', 'dakshin kannad'], array['mangalore']), ('Hubballi', array['dharwad'], array['hubli', 'hubli dharwad']),
    ('Thoothukudi', array['thoothukudi', 'tuticorin'], array['tuticorin']),
    ('Tiruchirappalli', array['tiruchirappalli', 'tiruchirapalli', 'trichy'], array['trichy', 'tiruchirapalli', 'tiruchi']),
    ('Bathinda', array['bathinda', 'bhatinda'], array['bhatinda']), ('Mohali', array['s a s nagar', 'sas nagar', 'sahibzada ajit singh nagar', 'mohali'], '{}'),
    ('Ayodhya', array['ayodhya', 'faizabad'], array['faizabad']), ('Kanpur', array['kanpur nagar'], '{}'), ('Noida', array['gautam buddha nagar', 'gautambuddha nagar'], array['greater noida']),
    ('Bhuj', array['kachchh', 'kutch'], '{}'), ('Gandhidham', array['kachchh', 'kutch'], '{}'), ('Silvassa', array['dadra nagar haveli', 'dadra and nagar haveli'], '{}'),
    ('Vapi', array['valsad'], '{}'), ('Nadiad', array['kheda'], '{}'), ('Rajahmundry', array['east godavari'], array['rajamahendravaram', 'rajamundry']),
    ('Vijayawada', array['krishna', 'ntr'], array['bezawada']), ('Hosur', array['krishnagiri'], '{}'),
    ('Kozhikode', array['kozhikode', 'calicut'], array['calicut']), ('Thrissur', array['thrissur', 'trichur'], array['trichur']),
    ('Alappuzha', array['alappuzha', 'alleppey'], array['alleppey']), ('Kollam', array['kollam', 'quilon'], array['quilon']),
    ('Kannur', array['kannur', 'cannanore'], array['cannanore']), ('Bhubaneswar', array['khordha', 'khurda', 'khorda'], array['bhubaneshwar']),
    ('Jamshedpur', array['east singhbhum', 'purbi singhbhum'], '{}'), ('Siliguri', array['darjeeling', 'darjiling'], '{}'), ('Rishikesh', array['dehradun'], '{}'),
    ('Aurangabad', array['aurangabad', 'chhatrapati sambhajinagar'], array['sambhajinagar', 'chhatrapati sambhajinagar']),
    ('Ahmednagar', array['ahmednagar', 'ahmed nagar', 'ahilyanagar'], array['ahilyanagar']), ('Osmanabad', array['osmanabad', 'dharashiv'], '{}'),
    ('Thane', array['thane'], '{}'), ('Kalyan', array['thane'], array['kalyan west', 'kalyan east']), ('Dombivli', array['thane'], '{}'),
    ('Ulhasnagar', array['thane'], '{}'), ('Ambernath', array['thane'], '{}'), ('Bhiwandi', array['thane'], '{}'), ('Mira Road', array['thane'], array['mira', 'mira bhayandar']),
    ('Bhayandar', array['thane'], '{}'), ('Vasai', array['palghar', 'thane'], '{}'), ('Virar', array['palghar', 'thane'], '{}'), ('Panvel', array['raigad', 'raigarh'], '{}'),
    ('Pune', array['pune'], '{}'), ('Pimpri Chinchwad', array['pune'], array['pcmc', 'pimpri', 'chinchwad']), ('Lonavala', array['pune'], '{}'),
    ('Nashik', array['nashik', 'nasik'], array['nasik']), ('Nagpur', array['nagpur'], '{}'), ('Kolhapur', array['kolhapur'], '{}'),
    ('Surat', array['surat'], '{}'), ('Vadodara', array['vadodara'], '{}'), ('Rajkot', array['rajkot'], '{}'), ('Gandhinagar', array['gandhinagar'], '{}'),
    ('Bhavnagar', array['bhavnagar'], '{}'), ('Jamnagar', array['jamnagar'], '{}'), ('Udaipur', array['udaipur'], '{}'), ('Jaipur', array['jaipur'], '{}'),
    ('Indore', array['indore'], '{}'), ('Bhopal', array['bhopal'], '{}'), ('Lucknow', array['lucknow'], '{}'), ('Panaji', array['north goa'], array['panjim']),
    ('Margao', array['south goa'], array['madgaon']), ('Coimbatore', array['coimbatore'], '{}'), ('Mysuru', array['mysuru', 'mysore'], array['mysore'])
  ) as x(city, districts, aliases);
end $$;

-- ---------------------------------------------------------------------------
-- 2 and 3. How they came; categories
-- ---------------------------------------------------------------------------
do $$
begin
  perform customer.std_seed('acquisition', x.label, x.aliases, null, null, false) from (values
    ('Calling', array['call', 'calls', 'phone call', 'cold call', 'telecalling', 'tele calling', 'telecall', 'tele call', 'calling']),
    ('Website', array['web site', 'web', 'site', 'through website', 'online website']),
    ('Instagram', array['insta', 'ig', 'instagram ad', 'insta ad', 'instagram ads', 'instagram page']),
    ('Facebook', array['fb', 'face book', 'facebook ad', 'fb ad', 'facebook ads']),
    ('Referral', array['ref', 'reference', 'references', 'referred', 'referance', 'refrence', 'refference', 'referal', 'friend reference', 'family reference']),
    ('Walk-in', array['walkin', 'walk in', 'walking', 'walk in customer', 'walkin customer']),
    ('Exhibition', array['expo', 'exhibitions', 'exibition', 'exhibhition', 'exhibation']),
    ('WhatsApp', array['whatsapp', 'whats app', 'watsapp', 'whatsapp message']),
    ('Google Ads', array['google ad', 'adwords', 'google advertisement']),
    ('Advertisement', array['ad', 'ads', 'advt', 'newspaper ad', 'hoarding', 'advertise'])) as x(label, aliases);

  perform customer.std_seed(d, x.label, x.aliases) from unnest(array['seen_categories', 'bought_categories']) d, (values
    ('Repair', array['repair', 'repairs', 'repairing', 'repair work', 'for repair', 'came for repair']),
    ('Polishing', array['polish', 'polishing', 'repolish', 're polish']), ('Resizing', array['resize', 'size change', 'resizing', 'sizing']),
    ('Anklet', array['anklets', 'payal', 'payals', 'pajeb']), ('Toe Ring', array['toe rings', 'bichiya', 'bichhiya']),
    ('Maang Tikka', array['mang tikka', 'maang tika', 'mang tika', 'tikka', 'tika']), ('Kada', array['kadas', 'kadaa']),
    ('Cufflinks', array['cuff links', 'cufflink']), ('Brooch', array['broach', 'brooches']), ('Solitaire', array['solitaires', 'solitare']),
    ('Gold Coin', array['coin', 'coins', 'gold coins']), ('Watch', array['watches']), ('Nose Ring', array['nath', 'nose rings']),
    ('Pendant Set', array['pendent set', 'pendant sets']), ('Necklace Set', array['necklace sets', 'neckless set'])) as x(label, aliases);
  perform customer.std_seed(d, x.label, x.aliases, x.parent) from unnest(array['seen_categories', 'bought_categories']) d, (values
    ('Jhumka', array['jhumkas', 'jhumki', 'jhumke'], 'Earrings'), ('Tops', array['top'], 'Earrings'),
    ('Choker', array['chokers'], 'Necklace'), ('Band', array['bands'], 'Ring'), ('Engagement Ring', array['engagement rings'], 'Ring'),
    ('Couple Ring', array['couple rings'], 'Ring')) as x(label, aliases, parent);
end $$;

-- ---------------------------------------------------------------------------
-- 4. The rule engine, version 4
-- ---------------------------------------------------------------------------
create or replace function customer.std_engine_version() returns integer language sql immutable as $$ select 4 $$;

do $$
declare body text; k integer;
  v_patches text[][] := array[
    -- A city and its district of the same name are one line.
    [$o$    elsif cardinality(v_ids) > 1 then$o$,
     $n$    elsif cardinality(v_ids) > 1 and f.policy = 'place' and customer.std_place_one_line(v_ids, v_out) is not null then
      return jsonb_build_object('outcome', 'resolved', 'method', 'one_place_line',
        'outputs', jsonb_build_array(customer.std_engine_output(f, customer.std_place_one_line(v_ids, v_out))),
        'evidence', jsonb_build_object('rule', 'same_name_for_a_place_and_its_district', 'matched', customer.ref_brief(customer.std_place_one_line(v_ids, v_out))));
    elsif cardinality(v_ids) > 1 then$n$],
    -- A phone number is not a value.
    [$o$  -- Version 3: a store written with or without "MK" ("Andheri", "MK Andheri").$o$,
     $n$  -- Version 4: a number of 6 or more digits (a phone number) is not a value of a list.
  -- (A place with no letters is never a place, as when answers are read.)
  if v_key !~ '[a-z]' and (f.policy = 'place' or length(regexp_replace(v_key, '[^0-9]', '', 'g')) >= 6) then
    return jsonb_build_object('outcome', 'resolved', 'method', 'number', 'outputs', jsonb_build_array(jsonb_build_object('field', v_out, 'status', 'invalid')),
      'evidence', jsonb_build_object('rule', 'a_number_is_not_a_value'));
  end if;

  -- Version 3: a store written with or without "MK" ("Andheri", "MK Andheri").$n$],
    -- Another form of one word.
    [$o$  -- d. A careful spelling match: one clear winner, same number of words, same first letter.$o$,
     $n$  -- Version 4: another form of one word ("call" -> Calling, "repairs" -> Repair), when exactly one value fits.
  if f.policy <> 'place' and v_key !~ ' ' and v_key !~ '[0-9]' and length(v_key) >= 4 then
    select coalesce(array_agg(distinct x), '{}') into v_ids
      from unnest(array[v_key || 'ing', regexp_replace(v_key, 'ing$', ''), v_key || 's', regexp_replace(v_key, 'e?s$', ''), v_key || 'e',
                        regexp_replace(v_key, 'ed$', '')]) w,
           unnest(customer.ref_lookup(f.ref_domain, w)) x
     where w <> v_key and length(w) >= 3;
    if cardinality(v_ids) = 1 then
      return jsonb_build_object('outcome', 'resolved', 'method', 'word_form', 'outputs', jsonb_build_array(customer.std_engine_output(f, v_ids[1])),
        'evidence', jsonb_build_object('rule', 'another_form_of_the_word', 'matched', customer.ref_brief(v_ids[1])));
    end if;
  end if;

  -- d. A careful spelling match: one clear winner, same number of words, same first letter.$n$]];
begin
  body := replace(pg_get_functiondef('customer.std_engine_eval(text,text)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0503: std_engine_eval has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;
