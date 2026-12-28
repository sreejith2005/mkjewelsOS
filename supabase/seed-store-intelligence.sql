-- Sample chats for Store Intelligence. LOCAL DATABASE ONLY: run it with `pnpm seed:store-intelligence` after `pnpm seed:local`.
-- Every name, word and number below is made up. Reviews go in through the worker's own contract, so what the screens show
-- is what a real review has to look like. Running it again replaces the sample chats.
do $seed$
declare
  t uuid; owner_auth uuid; dep uuid; person record; dev uuid; ses uuid; rev uuid; job uuid; worker uuid; lease uuid; auth_id uuid; profile uuid; branch uuid;
  tpl jsonb; line jsonb; n integer := 0; idx integer; chunks integer; at timestamptz; skill numeric; outcome text; d integer; k integer; rubric jsonb; seg text[]; said text[];
  ev jsonb; out jsonb; checks jsonb; dims jsonb; r integer; area jsonb; c jsonb; an uuid; actor uuid; names text[]; one uuid;
  templates jsonb := $json$[
   {"title":"Bridal necklace set for a March wedding","outcome":"follow_up","minutes":26,"summary":"The customer came with her mother to choose a bridal set for a wedding in March. She liked an antique choker set and wants her fiancé to see it before deciding.",
    "tip":"Send the two antique sets on WhatsApp today and offer a weekend appointment for the family.","visit":"first_visit","buying_for":"self","occasion":"wedding","how_found":"referral",
    "products":["Antique gold choker set","Kundan long necklace"],"budget":"Around 6 lakh rupees","needs":["Set that matches a red lehenga","Not too heavy to wear all day"],"likes":["Antique finish","Lightweight"],"questions":["Can the set be made lighter?","How much are the making charges?"],
    "concerns":["Making charges feel high"],"competitor":"Compared with a set seen at another jeweller","blocker":"Family has to see it first","signals":["price_concern","competitor_mention","customer_questions","next_step","upsell_opportunity"],
    "actions":[["Send photos of both antique sets","She asked to show them at home","whatsapp","today"],["Invite the family for Saturday","The decision is with her fiancé","call","this_week"]],
    "lines":[["employee","Welcome to MK Jewels, please have a seat. Would you like some water or tea?"],["customer","Thank you. We are looking for a bridal set, the wedding is in March."],["employee","Congratulations! Is it for you? What colour is the outfit?"],["customer","Yes, mine. It is a red lehenga, my cousin told us to come here."],["employee","Then let me show you our antique gold choker set, it suits red very well."],["customer","This is beautiful. Can the set be made lighter? I have to wear it all day."],["employee","This one is hollow work, so it is thirty grams lighter than it looks."],["customer","How much are the making charges? They feel high to me."],["employee","It is twelve percent, because every bead is set by hand."],["customer","We saw one at another jeweller yesterday, it was a little less."],["employee","I understand. Our price includes the hallmark and lifetime polishing."],["customer","Our budget is around 6 lakh rupees."],["employee","This set is inside that. Shall I keep it aside for you?"],["customer","My fiancé has to see it first. Please send me the photos."],["employee","I will send them today. Please come together on Saturday."]]},
   {"title":"Diamond ring for an engagement","outcome":"converted","minutes":18,"summary":"A returning customer bought a solitaire ring for his engagement after comparing two diamonds and checking the certificate.",
    "tip":"Call in two days about resizing, and show matching earrings before the wedding.","visit":"returning","buying_for":"partner","occasion":"engagement","how_found":"existing_customer",
    "products":["Solitaire diamond ring"],"budget":"Up to 2 lakh rupees","needs":["Round diamond","Certified stone"],"likes":["White gold"],"questions":["Is the diamond certified?","Can the ring be resized later?"],
    "concerns":["Whether the size will fit"],"competitor":null,"blocker":null,"signals":["customer_questions","conversion_signal","next_step"],
    "actions":[["Call about the ring size","He was not sure of the size","call","this_week"]],
    "lines":[["employee","Welcome back sir, good to see you again. How is the chain you bought?"],["customer","Very good. Now I need a diamond ring, I am getting engaged."],["employee","Wonderful! What is your budget, so I can show the right ones?"],["customer","Up to 2 lakh rupees, a round diamond in white gold."],["employee","These two are both half a carat. This one is brighter, colour F and clarity VS."],["customer","Is the diamond certified?"],["employee","Yes, here is the certificate, the number is engraved on the stone."],["customer","Can the ring be resized later? I am not sure about the size."],["employee","Yes, once free within a year. We can also exchange it at full diamond value."],["customer","Good, I will take this one."],["employee","Congratulations! Let me take your number for the resizing."],["customer","Sure, thank you."]]},
   {"title":"Light gold chain for daily wear","outcome":"converted","minutes":9,"summary":"The customer wanted a light chain for daily office wear and chose a ten gram rope chain after trying three.",
    "tip":"Tell her about the matching bracelet when she comes for polishing.","visit":"first_visit","buying_for":"self","occasion":"daily_wear","how_found":"walked_by",
    "products":["Gold rope chain"],"budget":"About 90,000 rupees","needs":["Light and strong"],"likes":["Simple design"],"questions":["Is it hallmarked?"],"concerns":[],"competitor":null,"blocker":null,"signals":["customer_questions","conversion_signal"],
    "actions":[["Send the bill and care card","Promised at the counter","whatsapp","today"]],
    "lines":[["employee","Good evening, welcome to MK Jewels. What are you looking for today?"],["customer","A light gold chain that I can wear to the office every day."],["employee","Here are three, all under twelve grams. The rope design is the strongest."],["customer","Is it hallmarked?"],["employee","Yes, 22 karat with the BIS hallmark, see it under the lens."],["customer","I like this one, simple design. My budget is about 90,000 rupees."],["employee","This is ten grams, it comes to eighty eight thousand with making."],["customer","Okay, please pack it."],["employee","Thank you ma'am. I will send the bill and care card on WhatsApp."]]},
   {"title":"Diamond earrings, left over the price","outcome":"lost","minutes":12,"summary":"The customer liked diamond earrings for an anniversary gift but left because the price was well above what he had planned.",
    "tip":"Ask for the budget first, then show lab-certified pairs inside it.","visit":"first_visit","buying_for":"partner","occasion":"anniversary","how_found":"social_media",
    "products":["Diamond stud earrings"],"budget":"Not more than 50,000 rupees","needs":["Gift for tomorrow"],"likes":[],"questions":["Is there any discount?"],"concerns":["Price is too high","Not sure about resale value"],"competitor":"Said an online store is cheaper","blocker":"Price above budget","signals":["price_concern","objection","competitor_mention","drop_off","customer_questions"],
    "actions":[["Share earrings under 50,000 rupees","He left over the price","whatsapp","today"]],
    "lines":[["employee","Hello sir, please come in."],["customer","I saw your diamond earrings on Instagram, it is for our anniversary tomorrow."],["employee","These are the ones, one lakh ten thousand."],["customer","That is too high for me. Is there any discount?"],["employee","The price is fixed sir."],["customer","An online store is cheaper for the same size."],["employee","Online quality is different."],["customer","And what about resale value? I wanted not more than 50,000 rupees."],["employee","We do not have diamonds in that range on display."],["customer","Okay, then I will think about it."],["employee","Okay sir, thank you."]]},
   {"title":"Bangles for a mother's birthday","outcome":"lost","minutes":15,"summary":"Two sisters wanted plain gold bangles in size 2.8 for their mother. The size was not in stock and they did not want to order.",
    "tip":"Offer to bring the size from another store the same day.","visit":"returning","buying_for":"family","occasion":"birthday","how_found":"existing_customer",
    "products":["Plain gold bangles","Gold kada"],"budget":null,"needs":["Size 2.8","Ready the same day"],"likes":["Plain finish"],"questions":["Do you have size 2.8?","Will you take old gold in exchange?"],"concerns":["Cannot wait for an order"],"competitor":null,"blocker":"Size 2.8 not available","signals":["stock_gap","customer_questions","drop_off"],
    "actions":[["Check size 2.8 at the other stores","They left because it was not in stock","call","today"]],
    "lines":[["employee","Welcome to MK Jewels, please sit. Who are we buying for today?"],["customer","For our mother, her birthday is tomorrow. Plain gold bangles."],["employee","Lovely. These are plain finish, twenty grams a pair."],["customer","Do you have size 2.8?"],["employee","In this design we only have up to 2.6 right now."],["customer","And this kada? Will you take old gold in exchange?"],["employee","Yes, at full value after testing. But the kada is also 2.6."],["customer","We cannot wait for an order, it is tomorrow."],["employee","I can order it in ten days."],["customer","No, that is too late. We will look somewhere else."],["employee","Sorry about that. Please come again."]]},
   {"title":"Gold coins before Diwali","outcome":"converted","minutes":7,"summary":"A regular customer bought two ten gram gold coins as an investment and asked about the buyback rate.",
    "tip":"Tell him the monthly gold plan when he comes for the next coin.","visit":"returning","buying_for":"self","occasion":"investment","how_found":"existing_customer",
    "products":["10 gram gold coin"],"budget":"Nearly 3 lakh rupees","needs":["24 karat"],"likes":[],"questions":["What is the buyback rate?"],"concerns":[],"competitor":null,"blocker":null,"signals":["customer_questions","conversion_signal"],
    "actions":[],
    "lines":[["employee","Namaste sir, welcome. The usual coins today?"],["customer","Yes, two coins of 10 grams, 24 karat."],["employee","Here they are, sealed with the certificate."],["customer","What is the buyback rate?"],["employee","Full gold rate of that day, with this bill."],["customer","Good. It is nearly 3 lakh rupees, right?"],["employee","Yes sir, I will make the bill."]]},
   {"title":"Mangalsutra with a small diamond pendant","outcome":"follow_up","minutes":21,"summary":"A couple looked for a modern mangalsutra. They like a diamond pendant design but want a shorter chain and will come back after salary day.",
    "tip":"Keep the shorter chain ready and call on the 2nd.","visit":"first_visit","buying_for":"partner","occasion":"wedding","how_found":"online_search",
    "products":["Diamond mangalsutra","Gold chain"],"budget":"1 to 1.5 lakh rupees","needs":["Short chain","Can be worn with office clothes"],"likes":["Modern design","Small diamonds"],"questions":["Can the chain be shortened?","Do you have an instalment plan?"],"concerns":["Price is too high","Making charges feel high"],"competitor":null,"blocker":"Waiting for salary day","signals":["price_concern","customer_questions","next_step","upsell_opportunity"],
    "actions":[["Call on the 2nd about the mangalsutra","They come back after salary day","call","this_week"],["Get the chain shortened to 16 inches","They asked for a shorter chain","other","later"]],
    "lines":[["employee","Good afternoon, welcome to MK Jewels. My name is on the badge, please ask me anything."],["customer","We found you on Google. We want a mangalsutra, modern design, small diamonds."],["employee","Is it for daily wear or for functions?"],["customer","Daily, she wears office clothes."],["employee","Then this one, eighteen karat with eleven small diamonds."],["customer","Can the chain be shortened? It is too long."],["employee","Yes, to sixteen inches, in two days."],["customer","How much is it? Our budget is 1 to 1.5 lakh rupees."],["employee","One lakh forty two thousand, with certificate and free cleaning."],["customer","The price is a bit too high. Do you have an instalment plan?"],["employee","Yes, three months without interest. Shall I hold it for you?"],["customer","We will come after salary day."],["employee","I will call you on the 2nd then. May I have your number?"]]}
  ]$json$;
begin
  select u.tenant_id, u.auth_user_id, u.id into t, owner_auth, actor from user_profiles u where u.email = 'admin@mkjewels.local' and u.user_role = 'super_admin';
  if t is null or (select count(*) from user_profiles) > 40 then raise exception 'This is not a local sample database. Nothing was changed.'; end if;
  select id into dep from departments where tenant_id = t and code = 'SALES' limit 1;

  -- Salespeople of three stores; skill sets how well their chats go.
  create temporary table demo_people(id uuid, branch_id uuid, device uuid, skill numeric, ord integer) on commit drop;
  names := array['Asha Mehta|BAN|0.88','Rohan Shah|BAN|0.70','Neha Iyer|BAN|0.52','Imran Khan|ZVB|0.80','Pooja Nair|ZVB|0.62','Karan Joshi|AND|0.74','Divya Rao|AND|0.45'];
  for k in 1..array_length(names, 1) loop
    select id into branch from branches where tenant_id = t and code = split_part(names[k], '|', 2);
    select id into profile from user_profiles where tenant_id = t and employee_code = 'DEMO-' || k;
    if profile is null then
      insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'demo' || k || '@mkjewels.local', 'x', now(), now()) returning id into auth_id;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, is_login_enabled, account_status)
      values (t, auth_id, branch, dep, split_part(names[k], '|', 1), 'DEMO-' || k, 'demo' || k || '@mkjewels.local', 'staff', 'active', true, 'active') returning id into profile;
      insert into user_permission_overrides(user_profile_id, tenant_id, permission_key, effect) values (profile, t, 'module.sales_recording', 'grant'), (profile, t, 'recording.capture', 'grant');
    end if;
    dev := md5('si-demo-device-' || k)::uuid;
    insert into recorder_devices(id, tenant_id, branch_id, employee_id, last_seen_at, label, battery_percent, battery_charging, battery_at)
    values (dev, t, branch, profile, now() - make_interval(mins => (array[1, 4, 2, 7, 190, 3, 1500])[k]), case when k < 4 then 'Counter ' || k || ' phone' end, (array[84, 61, 17, 92, 45, 73, null])[k], k = 4, case when k < 7 then now() - interval '4 minutes' end)
    on conflict (id) do update set last_seen_at = excluded.last_seen_at, battery_at = excluded.battery_at;
    insert into demo_people values (profile, branch, dev, split_part(names[k], '|', 3)::numeric, k);
  end loop;
  insert into recorder_config(tenant_id, enabled, employee_ids, branch_ids, retention_days, analysis_enabled, coaching_enabled, estimated_ticket_inr)
  values (t, true, (select array_agg(id) from demo_people) || actor, (select array_agg(distinct branch_id) from demo_people), 90, true, false, 85000)
  on conflict (tenant_id) do update set enabled = true, employee_ids = excluded.employee_ids, branch_ids = excluded.branch_ids, retention_days = 90, analysis_enabled = true, coaching_enabled = false, estimated_ticket_inr = 85000;

  -- Replace earlier sample chats.
  perform set_config('recording.retention', 'on', true);
  for one in select s.id from recorder_sessions s where s.device_id in (select device from demo_people) loop
    delete from recording_analysis_reviews where session_id = one; delete from recording_follow_ups where session_id = one; delete from recording_action_tasks where session_id = one; delete from recording_action_marks where session_id = one; delete from recording_outcomes where session_id = one;
    delete from recording_score_dimensions where analysis_id in (select id from recording_analyses where session_id = one);
    delete from recording_analyses where session_id = one; delete from recording_analysis_jobs where session_id = one;
    delete from recording_transcript_segments where session_id = one; delete from recording_transcript_revisions where session_id = one;
    delete from recording_session_facts where session_id = one; delete from recording_fact_queue where session_id = one;
    delete from recorder_jobs where session_id = one; delete from recorder_chunks where session_id = one; delete from recorder_sessions where id = one;
  end loop;
  perform set_config('recording.retention', '', true);
  rubric := (recording_active_rubric(t)).dimensions;

  for d in reverse 55..0 loop
    for person in select * from demo_people order by ord loop
      -- A steady, repeatable mix: busier weekends, quieter new joiners.
      continue when (d * 7 + person.ord * 3) % (case when extract(isodow from now() - make_interval(days => d)) >= 6 then 2 else 3 end) <> 0;
      n := n + 1; idx := (n * 5 + person.ord) % jsonb_array_length(templates); tpl := templates -> idx;
      skill := person.skill + (((n * 37) % 21) - 10) / 100.0 + (55 - d) / 900.0;
      at := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' - make_interval(days => d) + make_interval(mins => 11 * 60 + ((n * 53) % 9) * 60 + (n * 17) % 60);
      if at > now() - interval '1 hour' then at := now() - make_interval(mins => 70 + person.ord * 12); end if;
      chunks := (tpl ->> 'minutes')::integer * 30 + (n * 13) % 90;
      insert into recorder_sessions(tenant_id, branch_id, employee_id, device_id, request_id, consent_version, status, next_sequence, last_sequence, consented_at, capture_ended_at, created_at, last_seen_at, expires_at)
      values (t, person.branch_id, person.id, person.device, gen_random_uuid(), 'pilot-v1', 'ready', chunks, chunks - 1, at, at + make_interval(secs => chunks * 2), at, at + make_interval(secs => chunks * 2), at + interval '90 days') returning id into ses;
      insert into recorder_chunks select ses, g, md5(ses::text || g) || md5(g::text), 64000, 'recordings/' || ses || '/' || g, at from generate_series(0, chunks - 1) g;
      if n % 17 = 0 then update recorder_sessions set status = 'processing' where id = ses; continue; end if; -- still being turned into text
      insert into recording_transcript_revisions(tenant_id, session_id, revision, source, stt_provider, stt_model, content_sha256) values (t, ses, 1, 'machine', 'sample', 'sample', md5(ses::text) || md5('r')) returning id into rev;
      seg := '{}'; said := '{}'; k := 0;
      for line in select value from jsonb_array_elements(tpl -> 'lines') loop
        declare gap integer := chunks * 2000 / jsonb_array_length(tpl -> 'lines'); from_ms integer; to_ms integer; begin
          from_ms := k * gap + 400; to_ms := from_ms + least(gap - 900, 2500 + length(line ->> 1) * 110);
          seg := seg || md5(rev::text || k)::uuid::text; said := said || (line ->> 1);
          insert into recording_transcript_segments(revision_id, session_id, segment_id, ordinal, source_sequence, source_offset_ms, start_ms, end_ms, speaker, speaker_confidence, speaker_source, raw_text, language, stt_confidence)
          values (rev, ses, seg[k + 1]::uuid, k, from_ms / 2000, from_ms % 2000, from_ms, to_ms, line ->> 0, 0.94, 'diarization', line ->> 1, 'en', case when (n + k) % 19 = 0 then 0.52 else 0.91 end);
          k := k + 1; end;
      end loop;
      continue when n % 23 = 0; -- no review
      worker := gen_random_uuid(); lease := gen_random_uuid();
      insert into recording_analysis_jobs(tenant_id, session_id, transcript_revision_id, rubric_version_id, job_version, reason, state, attempts, worker_id, lease_token, lease_until)
      values (t, ses, rev, (recording_active_rubric(t)).id, 'mk-sales-v1', 'initial', 'leased', 1, worker, lease, now() + interval '5 minutes') returning id into job;

      -- What was said, tied to the line it was said in. ev(n) is the n-th line.
      select jsonb_agg(jsonb_build_array(jsonb_build_object('segment_id', seg[i], 'quote', left(said[i], 60))) order by i) into ev from generate_series(1, array_length(seg, 1)) i;
      outcome := tpl ->> 'outcome';
      if outcome = 'follow_up' and skill > 0.86 then outcome := 'converted'; elsif outcome = 'converted' and skill < 0.45 then outcome := 'follow_up'; end if;
      select jsonb_agg(jsonb_build_object('area', a ->> 'key', 'key', ch ->> 'key', 'label', ch ->> 'label', 'rating', q.r,
          'gap', case when q.r < 7 then case when q.r < 4 then 'Missed: ' || lower(ch ->> 'label') || '.' else 'Only partly: ' || lower(ch ->> 'label') || '.' end end,
          'coach', case when q.r < 7 then case a ->> 'key' when 'needs_discovery' then 'Ask “Who is it for, and what budget should I keep in mind?” before showing anything.' when 'pricing_value' then 'Say what the price includes first: hallmark, certificate, free cleaning and exchange.'
            when 'objection_handling' then 'Agree with the feeling, then answer with one fact, and ask if that helps.' when 'closing_follow_up' then 'Ask “Shall I keep this one for you?” and take the number before they leave.' else 'Name the detail and link it to what the customer told you.' end end,
          'evidence', ev -> ((abs(hashtext(ch ->> 'key')) + n) % jsonb_array_length(ev)))) into checks
      from jsonb_array_elements(rubric) a, jsonb_array_elements(coalesce(a -> 'checks', '[]')) ch, lateral (select least(10, greatest(0, round(10 * skill + ((abs(hashtext(ch ->> 'key')) + n * 7) % 7) - 3)))::integer r) q;
      out := jsonb_build_object('title', tpl -> 'title', 'tip', tpl -> 'tip', 'summary', tpl -> 'summary',
        'key_points', (select jsonb_agg(jsonb_build_object('text', left(said[i], 120), 'evidence', ev -> (i - 1))) from generate_series(2, 4) i),
        'product_interests', (select jsonb_agg(jsonb_build_object('text', v, 'evidence', ev -> 1)) from jsonb_array_elements(tpl -> 'products') v),
        'customer_requirements', jsonb_build_object('budget', case when tpl ->> 'budget' is not null then jsonb_build_object('text', tpl -> 'budget', 'evidence', ev -> 3) else 'null'::jsonb end,
          'occasion', jsonb_build_object('text', replace(tpl ->> 'occasion', '_', ' '), 'evidence', ev -> 1), 'requirements', (select coalesce(jsonb_agg(jsonb_build_object('text', v, 'evidence', ev -> 3)), '[]') from jsonb_array_elements(tpl -> 'needs') v)),
        'customer_concerns', (select coalesce(jsonb_agg(jsonb_build_object('text', v, 'evidence', ev -> 5)), '[]') from jsonb_array_elements(tpl -> 'concerns') v),
        'competitor_mentions', case when tpl ->> 'competitor' is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('text', tpl -> 'competitor', 'evidence', ev -> 5)) end,
        'purchase_blockers', case when tpl ->> 'blocker' is null or outcome = 'converted' then '[]'::jsonb else jsonb_build_array(jsonb_build_object('text', tpl -> 'blocker', 'evidence', ev -> 5)) end,
        'coaching_strengths', jsonb_build_array(jsonb_build_object('text', case when skill > 0.65 then 'Listened first and showed only what fits.' else 'Polite throughout the chat.' end, 'evidence', ev -> 2)),
        'coaching_gaps', case when skill < 0.7 then jsonb_build_array(jsonb_build_object('text', 'Quoted the price before explaining the value.', 'evidence', ev -> 2)) else '[]'::jsonb end,
        'coaching_interventions', jsonb_build_array(jsonb_build_object('text', 'Show one matching piece before billing.', 'reason', 'The customer was already choosing.', 'evidence', ev -> 4)),
        'next_best_actions', (select coalesce(jsonb_agg(jsonb_build_object('action', v ->> 0, 'reason', v ->> 1, 'channel', v ->> 2, 'timing', v ->> 3, 'evidence', ev -> 5)), '[]') from jsonb_array_elements(tpl -> 'actions') v),
        'customer', (select jsonb_object_agg(f, case when tpl ->> f is null then 'null'::jsonb else jsonb_build_object('value', tpl -> f, 'text', replace(tpl ->> f, '_', ' '), 'evidence', ev -> 1) end) from unnest(array['visit', 'buying_for', 'occasion', 'how_found']) f),
        'preferences', (select coalesce(jsonb_agg(jsonb_build_object('text', v, 'evidence', ev -> 5)), '[]') from jsonb_array_elements(tpl -> 'likes') v),
        'customer_questions', (select coalesce(jsonb_agg(jsonb_build_object('text', v, 'evidence', ev -> 5)), '[]') from jsonb_array_elements(tpl -> 'questions') v),
        'checks', checks, 'policy_findings', '[]'::jsonb, 'analyzer_confidence', 0.88,
        'signals', (select jsonb_object_agg(s, case when tpl -> 'signals' ? s then jsonb_build_object('detected', true, 'confidence', 0.9, 'reason', 'Said in the chat.', 'evidence', ev -> 5) else '{"detected":false,"confidence":0.8,"reason":"Not heard.","evidence":[]}'::jsonb end)
          from unnest(array['objection', 'price_concern', 'stock_gap', 'competitor_mention', 'customer_questions', 'conversion_signal', 'next_step', 'drop_off', 'upsell_opportunity']) s)
          || jsonb_build_object('sales_outcome', jsonb_build_object('value', case outcome when 'converted' then 'reported_purchase' when 'lost' then 'no_purchase' else 'follow_up' end, 'confidence', 0.85, 'reason', 'From how the chat ended.', 'evidence', ev -> 5)));
      select jsonb_agg(jsonb_build_object('key', a ->> 'key', 'status', 'assessed', 'rating', q.r, 'reason', case when q.r >= 7 then 'Done well in this chat.' when q.r >= 4 then 'Partly done; one step was skipped.' else 'Mostly missed in this chat.' end, 'evidence', ev -> 2)) into dims
      from jsonb_array_elements(rubric) a, lateral (select least(10, greatest(1, round(10 * skill + ((abs(hashtext(a ->> 'key')) + n) % 5) - 2)))::integer r) q;
      perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
      perform recording_analysis_ingest('analysis_submit', jsonb_build_object('job_id', job, 'worker_id', worker, 'lease_token', lease, 'result', jsonb_build_object('status_hint', 'scored', 'dimensions', dims, 'output', out,
        'analyzer', '{"provider":"sample","model":"sample-reviewer","prompt_version":"mk-sales-prompt-v2","fallback_used":false,"fallback_reason":null}'::jsonb)));
      -- Managers have looked at the older ones.
      if d > 1 then
        select id into an from recording_analyses where session_id = ses;
        perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_auth, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', owner_auth::text, true);
        perform recording_review_analysis(an, case when n % 29 = 0 then 'flag' else 'approve' end, case when n % 29 = 0 then 'Please listen to this one together.' end, null);
        if n % 9 = 0 then perform recording_set_outcome(ses, 'converted'); end if;
        if n % 4 = 0 and jsonb_array_length(tpl -> 'actions') > 0 then perform recording_mark_action(an, 0, true); end if;
      end if;
    end loop;
  end loop;
  perform recording_refresh_facts(t, 5000);
  insert into recorder_device_days(device_id, local_date, tenant_id, branch_id, employee_id, connected_ms, contacts, first_contact_at, last_contact_at)
  select p.device, (now() at time zone 'Asia/Kolkata')::date - g, t, p.branch_id, p.id, (5 + (p.ord * 3 + g) % 5) * 3600000, 40, now() - make_interval(days => g, hours => 8), now() - make_interval(days => g) from demo_people p, generate_series(0, 13) g where not (p.ord = 7 and g = 0)
  on conflict (device_id, local_date) do update set connected_ms = excluded.connected_ms, contacts = excluded.contacts;
  -- One conversation going on right now.
  insert into recorder_sessions(tenant_id, branch_id, employee_id, device_id, request_id, consent_version, status, next_sequence, consented_at, created_at, last_seen_at, expires_at)
  select t, branch_id, id, device, gen_random_uuid(), 'pilot-v1', 'recording', 150, now() - interval '5 minutes', now() - interval '5 minutes', now(), now() + interval '90 days' from demo_people where ord = 1 returning id into ses;
  insert into recorder_chunks select ses, g, md5(ses::text || g) || md5(g::text), 64000, 'recordings/' || ses || '/' || g, now() from generate_series(0, 149) g;
  raise notice 'Store Intelligence: % sample chats.', n;
end $seed$;
