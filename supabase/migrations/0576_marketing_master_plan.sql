-- 0576: Marketing, part 4 of 4: the starting configuration from the Marketing Activity & Accountability Master Plan, and
-- who may call what. Everything here can be changed in Marketing Settings. The agencies are drafts: no contact, price
-- or quantity is filled in, because none was supplied.

create function marketing.seed_defaults(p_tenant uuid) returns boolean language plpgsql security definer set search_path = '' as $seed$
declare r record;
begin
  if exists (select 1 from marketing.workstreams where tenant_id = p_tenant) then return false; end if;
  insert into marketing.settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into marketing.lookups (tenant_id, kind, name, code, sort_order) values
  (p_tenant, 'brand', 'MK JEWELS', 'mk_jewels', 10),
  (p_tenant, 'brand', 'Jewelista', 'jewelista', 20),
  (p_tenant, 'channel', 'Online', 'online', 10),
  (p_tenant, 'channel', 'Offline', 'offline', 20),
  (p_tenant, 'campaign_category', 'Monthly offer', 'monthly_offer', 10),
  (p_tenant, 'campaign_category', 'Festival campaign', 'festival_campaign', 20),
  (p_tenant, 'campaign_category', 'Bridal campaign', 'bridal_campaign', 30),
  (p_tenant, 'campaign_category', 'Product launch', 'product_launch', 40),
  (p_tenant, 'campaign_category', 'Collection launch', 'collection_launch', 50),
  (p_tenant, 'campaign_category', 'Store launch', 'store_launch', 60),
  (p_tenant, 'campaign_category', 'Customer acquisition', 'customer_acquisition', 70),
  (p_tenant, 'campaign_category', 'Customer retention', 'customer_retention', 80),
  (p_tenant, 'campaign_category', 'Influencer campaign', 'influencer_campaign', 90),
  (p_tenant, 'campaign_category', 'Brand awareness', 'brand_awareness', 100),
  (p_tenant, 'campaign_category', 'Exhibition', 'exhibition', 110),
  (p_tenant, 'campaign_category', 'B2B dealer acquisition', 'b2b_dealer_acquisition', 120),
  (p_tenant, 'campaign_category', 'In-store event', 'in_store_event', 130),
  (p_tenant, 'campaign_category', 'Community outreach', 'community_outreach', 140),
  (p_tenant, 'campaign_category', 'Referral campaign', 'referral_campaign', 150),
  (p_tenant, 'agency_type', 'Influencer agency', 'influencer_agency', 10),
  (p_tenant, 'agency_type', 'Creative agency', 'creative_agency', 20),
  (p_tenant, 'agency_type', 'Digital agency', 'digital_agency', 30),
  (p_tenant, 'agency_type', 'Outdoor vendor', 'outdoor_vendor', 40),
  (p_tenant, 'agency_type', 'Platform', 'platform', 50),
  (p_tenant, 'agency_type', 'Production', 'production', 60),
  (p_tenant, 'agency_type', 'Freelancer', 'freelancer', 70),
  (p_tenant, 'agency_type', 'Other', 'other', 80);
  insert into marketing.kpis (tenant_id, key, name, category, unit, aggregation, data_source) values
  (p_tenant, 'reach', 'Reach', 'engagement', 'number', 'unique', 'Activity performance report'),
  (p_tenant, 'unique_visitors', 'Unique visitors', 'engagement', 'number', 'unique', 'Activity performance report'),
  (p_tenant, 'impressions', 'Impressions', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'views', 'Views', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'likes', 'Likes', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'comments', 'Comments', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'shares', 'Shares', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'saves', 'Saves', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'engagements', 'Total engagement', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'profile_visits', 'Profile visits', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'website_clicks', 'Website clicks', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'clicks', 'Clicks', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'followers_gained', 'Followers gained', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'enquiries', 'Enquiries', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'leads', 'Leads', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'qualified_leads', 'Qualified leads', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'appointments', 'Appointments', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'store_visits', 'Store visits', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'buyers', 'Buyers', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'orders', 'Orders', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'qualified_dealers', 'Qualified dealer leads', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'qualified_retailers', 'Qualified retailer leads', 'business', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'sales_revenue', 'Reported sales revenue', 'business', 'currency', 'sum', 'Activity performance report'),
  (p_tenant, 'order_value', 'Order value booked', 'business', 'currency', 'sum', 'Activity performance report'),
  (p_tenant, 'repeat_order_value', 'Repeat order value', 'business', 'currency', 'sum', 'Activity performance report'),
  (p_tenant, 'new_customers', 'New customers', 'acquisition', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'new_dealers', 'New dealers acquired', 'acquisition', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'new_retailers', 'New retailers acquired', 'acquisition', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'existing_customers', 'Existing customers', 'retention', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'vip_customers', 'VIP customers', 'retention', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'repeat_orders', 'Repeat dealer orders', 'retention', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'platform_spend', 'Advertising spend (platform report)', 'financial', 'currency', 'sum', 'Activity performance report'),
  (p_tenant, 'reels_published', 'Reels published', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'stories_published', 'Stories published', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'posts_published', 'Posts published', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'creatives_delivered', 'Creatives delivered', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'ads_launched', 'Advertisements launched', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'banners_installed', 'Banners installed', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'events_conducted', 'Store events conducted', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'influencers_collaborated', 'Influencers collaborated', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'messages_attempted', 'Messages attempted', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'messages_sent', 'Messages sent', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'messages_delivered', 'Messages delivered', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'messages_read', 'Messages read', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'messages_failed', 'Messages failed', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'replies', 'Replies', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'opt_outs', 'Opt-outs', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'calls_assigned', 'Calls assigned', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'calls_attempted', 'Calls attempted', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'calls_connected', 'Calls connected', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'calls_not_connected', 'Calls not connected', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'interested', 'Interested customers', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'not_interested', 'Not interested customers', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'follow_ups', 'Follow-ups required', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'calls_pending', 'Calls pending', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'invitations_sent', 'Invitations sent', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'rsvp_received', 'RSVP received', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'confirmed_attendees', 'Confirmed attendees', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'attendees', 'Actual attendees', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'visitor_registrations', 'Visitor registrations', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'retailers_contacted', 'Retailers contacted', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'coverage_count', 'Published coverage', 'operational', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'keywords_top10', 'Keywords on page one', 'engagement', 'number', 'latest', 'Activity performance report'),
  (p_tenant, 'followers', 'Followers', 'engagement', 'number', 'latest', 'Activity performance report'),
  (p_tenant, 'organic_traffic', 'Organic visits', 'engagement', 'number', 'sum', 'Activity performance report'),
  (p_tenant, 'website_enquiries', 'Website enquiries', 'engagement', 'number', 'sum', 'Activity performance report');
  insert into marketing.kpis (tenant_id, key, name, category, unit, aggregation, numerator_key, denominator_key, multiplier, target_direction, calculation) values
  (p_tenant, 'engagement_rate', 'Engagement rate', 'engagement', 'percent', 'ratio', 'engagements', 'reach', 100, 'higher', 'Total engagement / Reach x 100'),
  (p_tenant, 'ctr', 'Click-through rate', 'engagement', 'percent', 'ratio', 'clicks', 'impressions', 100, 'higher', 'Clicks / Impressions x 100'),
  (p_tenant, 'cpc', 'Cost per click', 'financial', 'currency', 'ratio', 'platform_spend', 'clicks', 1, 'lower', 'Advertising spend (platform report) / Clicks'),
  (p_tenant, 'cpl', 'Cost per lead (platform spend)', 'financial', 'currency', 'ratio', 'platform_spend', 'leads', 1, 'lower', 'Advertising spend (platform report) / Leads'),
  (p_tenant, 'cpql', 'Cost per qualified lead (platform spend)', 'financial', 'currency', 'ratio', 'platform_spend', 'qualified_leads', 1, 'lower', 'Advertising spend (platform report) / Qualified leads'),
  (p_tenant, 'lead_to_appointment', 'Lead to appointment rate', 'business', 'percent', 'ratio', 'appointments', 'leads', 100, 'higher', 'Appointments / Leads x 100'),
  (p_tenant, 'lead_conversion', 'Lead conversion rate', 'business', 'percent', 'ratio', 'orders', 'leads', 100, 'higher', 'Orders / Leads x 100'),
  (p_tenant, 'visitor_conversion', 'Visitor conversion rate', 'business', 'percent', 'ratio', 'buyers', 'unique_visitors', 100, 'higher', 'Buyers / Unique visitors x 100'),
  (p_tenant, 'connect_rate', 'Call connect rate', 'operational', 'percent', 'ratio', 'calls_connected', 'calls_attempted', 100, 'higher', 'Calls connected / Calls attempted x 100'),
  (p_tenant, 'delivery_rate', 'Message delivery rate', 'operational', 'percent', 'ratio', 'messages_delivered', 'messages_sent', 100, 'higher', 'Messages delivered / Messages sent x 100'),
  (p_tenant, 'read_rate', 'Message read rate', 'operational', 'percent', 'ratio', 'messages_read', 'messages_delivered', 100, 'higher', 'Messages read / Messages delivered x 100'),
  (p_tenant, 'attendance_rate', 'Event attendance rate', 'operational', 'percent', 'ratio', 'attendees', 'confirmed_attendees', 100, 'higher', 'Actual attendees / Confirmed attendees x 100');
  -- More of these is worse: a target on them is a limit.
  update marketing.kpis set target_direction = 'lower' where tenant_id = p_tenant and key in ('platform_spend', 'messages_failed', 'opt_outs', 'calls_not_connected', 'calls_pending', 'not_interested');
  insert into marketing.report_templates (tenant_id, code, name, min_evidence, is_default, draft_schema) values
  (p_tenant, 'general', 'General completion report', 1, true, '{"sections":[{"title":"Work done","stage":"completion","fields":[{"key":"what_was_done","label":"What was done","type":"long_text"},{"key":"quality_checks","label":"Quality checks","type":"long_text"}]},{"title":"Results","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi"},{"key":"leads","label":"Leads","type":"kpi"},{"key":"qualified_leads","label":"Qualified leads","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"observations","label":"Observations","type":"long_text"}]}]}'),
  (p_tenant, 'influencer', 'Influencer collaboration', 1, false, '{"sections":[{"title":"Influencer","stage":"completion","fields":[{"key":"influencer_name","label":"Influencer name","type":"record","source":"influencer.name"},{"key":"instagram_handle","label":"Instagram handle","type":"record","source":"influencer.instagram_handle"},{"key":"agreed_commercial_amount","label":"Agreed commercial amount","type":"record","source":"influencer.commercial","unit":"currency"},{"key":"content_concept","label":"Content concept","type":"record","source":"influencer.content_concept"},{"key":"shoot_date","label":"Shoot date","type":"record","source":"influencer.shoot_date"},{"key":"published_links","label":"Published links","type":"record","source":"influencer.links"}]},{"title":"Content","stage":"completion","fields":[{"key":"published_content","label":"Published content","type":"table","required":true,"columns":[{"key":"type","label":"Type","type":"text"},{"key":"link","label":"Link","type":"url"},{"key":"published_on","label":"Published on","type":"date"}]},{"key":"store_visits_by_the_influencer","label":"Store visits by the influencer","type":"number"},{"key":"usage_rights_confirmed","label":"Usage rights confirmed","type":"checkbox"},{"key":"story_screenshots","label":"Story screenshots","type":"evidence"}]},{"title":"Insights","stage":"performance","fields":[{"key":"reach","label":"Reach","type":"kpi","required":true},{"key":"impressions","label":"Impressions","type":"kpi"},{"key":"views","label":"Views","type":"kpi","required":true},{"key":"likes","label":"Likes","type":"kpi"},{"key":"comments","label":"Comments","type":"kpi"},{"key":"shares","label":"Shares","type":"kpi"},{"key":"saves","label":"Saves","type":"kpi"},{"key":"engagements","label":"Total engagement","type":"kpi","required":true},{"key":"profile_visits","label":"Profile visits","type":"kpi"},{"key":"engagement_rate","label":"Engagement rate","type":"derived","numerator":"engagements","denominator":"reach","multiplier":100,"unit":"percent"},{"key":"insights","label":"Insight screenshots","type":"evidence","required":true,"min":1}]},{"title":"Business results","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi","required":true},{"key":"qualified_leads","label":"Qualified leads","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"orders","label":"Orders","type":"kpi"},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi"},{"key":"performance_assessment","label":"Performance assessment","type":"select","required":true,"options":["Excellent","Good","Average","Poor"]},{"key":"assessment_notes","label":"Assessment notes","type":"long_text"}]}]}'),
  (p_tenant, 'social_media', 'Social media marketing', 1, false, '{"sections":[{"title":"Publishing","stage":"completion","fields":[{"key":"platform","label":"Platform","type":"multi_select","required":true,"options":["Instagram","Facebook","YouTube","LinkedIn","Pinterest","Other"]},{"key":"brand_or_page","label":"Brand or page","type":"text","required":true},{"key":"content_calendar_followed","label":"Content calendar followed","type":"select","required":true,"options":["Fully","Mostly","Partly","No"]},{"key":"content_links","label":"Content links","type":"table","required":true,"columns":[{"key":"title","label":"Title","type":"text"},{"key":"link","label":"Link","type":"url"}]}]},{"title":"Results","stage":"performance","fields":[{"key":"reach","label":"Reach","type":"kpi","required":true},{"key":"impressions","label":"Impressions","type":"kpi"},{"key":"views","label":"Views","type":"kpi"},{"key":"engagements","label":"Total engagement","type":"kpi","required":true},{"key":"followers_gained","label":"Followers gained","type":"kpi"},{"key":"profile_visits","label":"Profile visits","type":"kpi"},{"key":"website_clicks","label":"Website clicks","type":"kpi"},{"key":"enquiries","label":"Enquiries","type":"kpi"},{"key":"leads","label":"Leads","type":"kpi"},{"key":"engagement_rate","label":"Engagement rate","type":"derived","numerator":"engagements","denominator":"reach","multiplier":100,"unit":"percent"},{"key":"top_performing_content","label":"Top-performing content","type":"long_text"},{"key":"underperforming_content","label":"Underperforming content","type":"long_text"},{"key":"recommendations","label":"Recommendations","type":"long_text","required":true}]}]}'),
  (p_tenant, 'performance_marketing', 'Performance marketing', 1, false, '{"sections":[{"title":"Campaign set-up","stage":"completion","fields":[{"key":"advertising_platform","label":"Advertising platform","type":"select","required":true,"options":["Meta","Google","YouTube","LinkedIn","Other"]},{"key":"platform_campaign_identifier","label":"Platform campaign identifier","type":"text","required":true},{"key":"campaign_objective","label":"Campaign objective","type":"select","required":true,"options":["Awareness","Traffic","Leads","Store visits","Sales"]},{"key":"target_audience","label":"Target audience","type":"long_text","required":true},{"key":"city","label":"City","type":"text"},{"key":"landing_page","label":"Landing page","type":"url"},{"key":"approved_advertising_budget","label":"Approved advertising budget","type":"currency","required":true},{"key":"agency_fee","label":"Agency fee","type":"currency"}]},{"title":"Results","stage":"performance","fields":[{"key":"impressions","label":"Impressions","type":"kpi","required":true},{"key":"reach","label":"Reach","type":"kpi"},{"key":"clicks","label":"Clicks","type":"kpi","required":true},{"key":"platform_spend","label":"Advertising spend (platform report)","type":"kpi","required":true},{"key":"leads","label":"Leads","type":"kpi","required":true},{"key":"qualified_leads","label":"Qualified leads","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"new_customers","label":"New customers","type":"kpi"},{"key":"orders","label":"Orders","type":"kpi"},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi"},{"key":"ctr","label":"Click-through rate","type":"derived","numerator":"clicks","denominator":"impressions","multiplier":100,"unit":"percent"},{"key":"cpc","label":"Cost per click","type":"derived","numerator":"platform_spend","denominator":"clicks","multiplier":1,"unit":"currency"},{"key":"cpl","label":"Cost per lead (platform spend)","type":"derived","numerator":"platform_spend","denominator":"leads","multiplier":1,"unit":"currency"},{"key":"cpql","label":"Cost per qualified lead (platform spend)","type":"derived","numerator":"platform_spend","denominator":"qualified_leads","multiplier":1,"unit":"currency"},{"key":"lead_conversion","label":"Lead conversion rate","type":"derived","numerator":"orders","denominator":"leads","multiplier":100,"unit":"percent"},{"key":"platform_report","label":"Platform report","type":"evidence","required":true,"min":1},{"key":"optimisation_recommendations","label":"Optimisation recommendations","type":"long_text","required":true}]}]}'),
  (p_tenant, 'store_decoration', 'Store decoration', 2, false, '{"sections":[{"title":"Installation","stage":"completion","fields":[{"key":"decoration_theme","label":"Decoration theme","type":"text","required":true},{"key":"decoration_checklist","label":"Decoration checklist","type":"table","required":true,"columns":[{"key":"item","label":"Item","type":"text"},{"key":"done","label":"Done","type":"text"}]},{"key":"materials_used","label":"Materials used","type":"long_text","required":true},{"key":"before_photos","label":"Before photographs","type":"evidence","required":true,"min":1},{"key":"after_photos","label":"After photographs","type":"evidence","required":true,"min":1},{"key":"installation_quality","label":"Installation quality","type":"select","required":true,"options":["Excellent","Good","Acceptable","Needs rework"]},{"key":"corrective_work_pending","label":"Corrective work pending","type":"long_text"},{"key":"removal_date","label":"Removal date","type":"date"},{"key":"store_manager_name","label":"Store manager name","type":"text","required":true},{"key":"store_manager_confirmed_the_work","label":"Store manager confirmed the work","type":"signature","required":true}]}]}'),
  (p_tenant, 'outdoor', 'Outdoor advertising', 1, false, '{"sections":[{"title":"Placements","stage":"completion","fields":[{"key":"placement_type","label":"Placement type","type":"select","required":true,"options":["Pole banner","Bus stop","Hoarding","Auto or bus","Other"]},{"key":"locations","label":"Locations","type":"table","required":true,"columns":[{"key":"location","label":"Location","type":"text"},{"key":"planned","label":"Planned","type":"number"},{"key":"installed","label":"Installed","type":"number"},{"key":"condition","label":"Condition","type":"text"}]},{"key":"installation_date","label":"Installation date","type":"date","required":true},{"key":"display_start_date","label":"Display start date","type":"date","required":true},{"key":"display_end_date","label":"Display end date","type":"date","required":true},{"key":"media_cost","label":"Media cost","type":"currency"},{"key":"printing_cost","label":"Printing cost","type":"currency"},{"key":"installation_cost","label":"Installation cost","type":"currency"},{"key":"location_photos","label":"Location photographs","type":"evidence","required":true,"min":1},{"key":"missing_or_damaged_placements","label":"Missing or damaged placements","type":"long_text"}]},{"title":"Effect","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"how_footfall_was_measured","label":"How footfall was measured","type":"long_text"}]}]}'),
  (p_tenant, 'building_screen', 'Building screen', 1, false, '{"sections":[{"title":"Display","stage":"completion","fields":[{"key":"screens","label":"Screens","type":"table","required":true,"columns":[{"key":"building","label":"Building","type":"text"},{"key":"location","label":"Location","type":"text"},{"key":"planned","label":"Planned","type":"number"},{"key":"running","label":"Running","type":"number"}]},{"key":"approved_creative","label":"Approved creative","type":"text","required":true},{"key":"display_start_date","label":"Display start date","type":"date","required":true},{"key":"display_end_date","label":"Display end date","type":"date","required":true},{"key":"agreed_frequency","label":"Agreed frequency","type":"text","required":true},{"key":"proof_of_play","label":"Proof of play","type":"evidence","required":true,"min":1},{"key":"display_checked_by","label":"Display checked by","type":"text","required":true},{"key":"campaign_observations","label":"Campaign observations","type":"long_text"}]},{"title":"Effect","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"}]}]}'),
  (p_tenant, 'store_event', 'In-store event', 1, false, '{"sections":[{"title":"Event","stage":"completion","fields":[{"key":"event_name","label":"Event name","type":"text","required":true},{"key":"event_date","label":"Event date","type":"date","required":true},{"key":"event_objective","label":"Event objective","type":"long_text","required":true},{"key":"target_audience","label":"Target audience","type":"text"},{"key":"event_photos","label":"Event photographs","type":"evidence","required":true,"min":1},{"key":"attendance","label":"Attendance record","type":"evidence"},{"key":"customer_feedback","label":"Customer feedback","type":"long_text"}]},{"title":"Attendance","stage":"performance","fields":[{"key":"invitations_sent","label":"Invitations sent","type":"kpi"},{"key":"rsvp_received","label":"RSVP received","type":"kpi"},{"key":"confirmed_attendees","label":"Confirmed attendees","type":"kpi"},{"key":"attendees","label":"Actual attendees","type":"kpi","required":true},{"key":"new_customers","label":"New customers","type":"kpi"},{"key":"existing_customers","label":"Existing customers","type":"kpi"},{"key":"vip_customers","label":"VIP customers","type":"kpi"},{"key":"attendance_rate","label":"Event attendance rate","type":"derived","numerator":"attendees","denominator":"confirmed_attendees","multiplier":100,"unit":"percent"}]},{"title":"Business results","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi","required":true},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"orders","label":"Orders","type":"kpi"},{"key":"buyers","label":"Buyers","type":"kpi"},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi"},{"key":"post_event_follow_ups","label":"Post-event follow-ups","type":"long_text","required":true},{"key":"pending_opportunities","label":"Pending opportunities","type":"long_text"}]}]}'),
  (p_tenant, 'whatsapp', 'WhatsApp marketing', 1, false, '{"sections":[{"title":"Broadcast","stage":"completion","fields":[{"key":"target_segment","label":"Target segment","type":"text","required":true},{"key":"contact_list_source","label":"Contact list source","type":"text","required":true},{"key":"approved_message","label":"Approved message","type":"long_text","required":true},{"key":"consent_and_exclusion_rules_followed","label":"Consent and exclusion rules followed","type":"checkbox","required":true},{"key":"how_consent_was_checked","label":"How consent was checked","type":"long_text","required":true},{"key":"creative","label":"Creative","type":"evidence"},{"key":"doubletick_report_reference","label":"DoubleTick report reference","type":"text","required":true}]},{"title":"Delivery","stage":"performance","fields":[{"key":"messages_attempted","label":"Messages attempted","type":"kpi"},{"key":"messages_sent","label":"Messages sent","type":"kpi","required":true},{"key":"messages_delivered","label":"Messages delivered","type":"kpi","required":true},{"key":"messages_read","label":"Messages read","type":"kpi"},{"key":"messages_failed","label":"Messages failed","type":"kpi"},{"key":"replies","label":"Replies","type":"kpi"},{"key":"opt_outs","label":"Opt-outs","type":"kpi"},{"key":"delivery_rate","label":"Message delivery rate","type":"derived","numerator":"messages_delivered","denominator":"messages_sent","multiplier":100,"unit":"percent"},{"key":"read_rate","label":"Message read rate","type":"derived","numerator":"messages_read","denominator":"messages_delivered","multiplier":100,"unit":"percent"}]},{"title":"Business results","stage":"performance","fields":[{"key":"enquiries","label":"Enquiries","type":"kpi"},{"key":"qualified_leads","label":"Qualified leads","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"orders","label":"Orders","type":"kpi"},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi"}]}]}'),
  (p_tenant, 'calling', 'Calling campaign', 1, false, '{"sections":[{"title":"Calling","stage":"completion","fields":[{"key":"customer_segment","label":"Customer segment","type":"text","required":true},{"key":"calling_team","label":"Calling team","type":"text","required":true},{"key":"calling_start_date","label":"Calling start date","type":"date","required":true},{"key":"calling_end_date","label":"Calling end date","type":"date","required":true},{"key":"runo_report_reference","label":"RUNO report reference","type":"text"},{"key":"internal_calling_report_reference","label":"Internal calling report reference","type":"text"}]},{"title":"Calls","stage":"performance","fields":[{"key":"calls_assigned","label":"Calls assigned","type":"kpi","required":true},{"key":"calls_attempted","label":"Calls attempted","type":"kpi","required":true},{"key":"calls_connected","label":"Calls connected","type":"kpi","required":true},{"key":"calls_not_connected","label":"Calls not connected","type":"kpi"},{"key":"calls_pending","label":"Calls pending","type":"kpi"},{"key":"interested","label":"Interested customers","type":"kpi"},{"key":"not_interested","label":"Not interested customers","type":"kpi"},{"key":"follow_ups","label":"Follow-ups required","type":"kpi"},{"key":"connect_rate","label":"Call connect rate","type":"derived","numerator":"calls_connected","denominator":"calls_attempted","multiplier":100,"unit":"percent"}]},{"title":"Business results","stage":"performance","fields":[{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"store_visits","label":"Store visits","type":"kpi"},{"key":"buyers","label":"Buyers","type":"kpi"},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi"}]}]}'),
  (p_tenant, 'mk_exhibition', 'MK JEWELS exhibition', 1, false, '{"sections":[{"title":"Exhibition","stage":"completion","fields":[{"key":"exhibition_name","label":"Exhibition name","type":"text","required":true},{"key":"venue","label":"Venue","type":"text","required":true},{"key":"start_date","label":"Start date","type":"date","required":true},{"key":"end_date","label":"End date","type":"date","required":true},{"key":"marketing_activities","label":"Marketing activities","type":"long_text","required":true},{"key":"event_photos","label":"Exhibition photographs","type":"evidence","required":true,"min":1},{"key":"pending_customer_requirements","label":"Pending customer requirements","type":"long_text"},{"key":"follow_up_activities","label":"Follow-up activities","type":"long_text","required":true}]},{"title":"Visitors","stage":"performance","fields":[{"key":"calls_assigned","label":"Calls assigned","type":"kpi"},{"key":"calls_attempted","label":"Calls attempted","type":"kpi"},{"key":"invitations_sent","label":"Invitations sent","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"visitor_registrations","label":"Visitor registrations","type":"kpi","required":true},{"key":"unique_visitors","label":"Unique visitors","type":"kpi","required":true},{"key":"qualified_leads","label":"Qualified leads","type":"kpi"},{"key":"new_customers","label":"New customers","type":"kpi"},{"key":"existing_customers","label":"Existing customers","type":"kpi"}]},{"title":"Sales","stage":"performance","fields":[{"key":"buyers","label":"Buyers","type":"kpi"},{"key":"orders","label":"Orders","type":"kpi","required":true},{"key":"sales_revenue","label":"Reported sales revenue","type":"kpi","required":true},{"key":"visitor_conversion","label":"Visitor conversion rate","type":"derived","numerator":"buyers","denominator":"unique_visitors","multiplier":100,"unit":"percent"},{"key":"post_exhibition_sales","label":"Post-exhibition sales","type":"currency"},{"key":"final_assessment","label":"Final assessment","type":"long_text","required":true}]}]}'),
  (p_tenant, 'b2b_exhibition', 'Jewelista B2B exhibition', 1, false, '{"sections":[{"title":"Exhibition","stage":"completion","fields":[{"key":"exhibition_name","label":"Exhibition name","type":"text","required":true},{"key":"city_and_venue","label":"City and venue","type":"text","required":true},{"key":"start_date","label":"Start date","type":"date","required":true},{"key":"end_date","label":"End date","type":"date","required":true},{"key":"event_photos","label":"Exhibition photographs","type":"evidence","required":true,"min":1},{"key":"pending_commercial_opportunities","label":"Pending commercial opportunities","type":"long_text"}]},{"title":"Visitors","stage":"performance","fields":[{"key":"retailers_contacted","label":"Retailers contacted","type":"kpi"},{"key":"invitations_sent","label":"Invitations sent","type":"kpi"},{"key":"appointments","label":"Appointments","type":"kpi"},{"key":"unique_visitors","label":"Unique visitors","type":"kpi","required":true},{"key":"qualified_retailers","label":"Qualified retailer leads","type":"kpi"},{"key":"qualified_dealers","label":"Qualified dealer leads","type":"kpi","required":true},{"key":"new_retailers","label":"New retailers acquired","type":"kpi"},{"key":"new_dealers","label":"New dealers acquired","type":"kpi"}]},{"title":"Orders","stage":"performance","fields":[{"key":"orders","label":"Orders","type":"kpi","required":true},{"key":"order_value","label":"Order value booked","type":"kpi","required":true},{"key":"repeat_orders","label":"Repeat dealer orders","type":"kpi"},{"key":"dealer_follow_up_status","label":"Dealer follow-up status","type":"long_text","required":true},{"key":"final_performance_assessment","label":"Final performance assessment","type":"long_text","required":true}]}]}'),
  (p_tenant, 'pr', 'PR and brand building', 1, false, '{"sections":[{"title":"Activity","stage":"completion","fields":[{"key":"media_partner","label":"Media partner","type":"text","required":true},{"key":"publication_or_platform","label":"Publication or platform","type":"text","required":true},{"key":"pr_activity","label":"PR activity","type":"select","required":true,"options":["Article","Interview","Award","Speaking","Podcast","Press release","Other"]},{"key":"pitch_details","label":"Pitch details","type":"long_text","required":true},{"key":"published_coverage","label":"Published coverage","type":"table","columns":[{"key":"title","label":"Title","type":"text"},{"key":"link","label":"Link","type":"url"},{"key":"date","label":"Date","type":"date"}]}]},{"title":"Effect","stage":"performance","fields":[{"key":"coverage_count","label":"Published coverage","type":"kpi"},{"key":"reach","label":"Reach","type":"kpi"},{"key":"brand_impact_observations","label":"Brand impact observations","type":"long_text","required":true}]}]}'),
  (p_tenant, 'creative', 'Creative production', 1, false, '{"sections":[{"title":"Production","stage":"completion","fields":[{"key":"creative_brief","label":"Creative brief","type":"long_text","required":true},{"key":"product_category","label":"Product category","type":"text","required":true},{"key":"work_included","label":"Work included","type":"multi_select","required":true,"options":["Photography","Video production","Editing","Graphic design","Copy"]},{"key":"creative_revisions","label":"Creative revisions","type":"number"},{"key":"file_formats","label":"File formats","type":"text","required":true},{"key":"asset_dimensions","label":"Asset dimensions","type":"text"},{"key":"final_files","label":"Final files","type":"evidence","required":true,"min":1},{"key":"quality_checked","label":"Quality checked","type":"select","required":true,"options":["Approved","Approved with notes","Needs rework"]},{"key":"delivery_notes","label":"Delivery notes","type":"long_text"}]},{"title":"Use","stage":"performance","fields":[{"key":"where_the_assets_were_used","label":"Where the assets were used","type":"long_text"}]}]}'),
  (p_tenant, 'website_seo', 'Website, SEO, AEO and GEO', 1, false, '{"sections":[{"title":"Work","stage":"completion","fields":[{"key":"website_or_platform","label":"Website or platform","type":"text","required":true},{"key":"activity_performed","label":"Activity performed","type":"long_text","required":true},{"key":"optimisations","label":"Optimisations","type":"table","required":true,"columns":[{"key":"optimisation","label":"Optimisation","type":"text"},{"key":"planned","label":"Planned","type":"text"},{"key":"completed","label":"Completed","type":"text"}]},{"key":"technical_issues_fixed","label":"Technical issues fixed","type":"long_text"},{"key":"product_catalogue_updates","label":"Product catalogue updates","type":"long_text"},{"key":"outstanding_technical_issues","label":"Outstanding technical issues","type":"long_text"},{"key":"agency_report","label":"Agency report","type":"evidence","required":true,"min":1}]},{"title":"Results","stage":"performance","fields":[{"key":"organic_traffic","label":"Organic visits","type":"kpi","required":true},{"key":"keywords_top10","label":"Keywords on page one","type":"kpi"},{"key":"website_enquiries","label":"Website enquiries","type":"kpi"},{"key":"leads","label":"Leads","type":"kpi"},{"key":"search_visibility_notes","label":"Search visibility notes","type":"long_text"},{"key":"keyword_performance","label":"Keyword performance","type":"table","columns":[{"key":"keyword","label":"Keyword","type":"text"},{"key":"earlier_rank","label":"Earlier rank","type":"number"},{"key":"current_rank","label":"Current rank","type":"number"}]},{"key":"recommendations","label":"Recommendations","type":"long_text","required":true}]}]}');
  for r in select * from marketing.report_templates where tenant_id = p_tenant loop
    if marketing.schema_problem(p_tenant, r.draft_schema) is not null then raise exception 'Template %: %', r.code, marketing.schema_problem(p_tenant, r.draft_schema); end if;
    insert into marketing.report_template_versions (tenant_id, template_id, version_no, schema, min_evidence, approval_required) values (p_tenant, r.id, 1, r.draft_schema, r.min_evidence, r.approval_required);
    update marketing.report_templates set published_version = 1 where id = r.id;
  end loop;
  insert into marketing.workstreams (tenant_id, code, name, description, channel_id, brand_id, template_id, sort_order)
  select p_tenant, x.code, x.name, x.description, (select id from marketing.lookups where tenant_id = p_tenant and kind = 'channel' and code = x.channel), (select id from marketing.lookups where tenant_id = p_tenant and kind = 'brand' and code = x.brand),
    (select id from marketing.report_templates where tenant_id = p_tenant and code = x.template), x.n * 10 from (values
    (1, 'influencer', 'Influencer Marketing', 'online', 'influencer', null, 'Some collaborations are coordinated personally by Neelam. Record that as the internal owner, not as an agency.'),
    (2, 'in_store_events', 'In-Store Events & Customer Experiences', 'offline', 'store_event', null, null),
    (3, 'building_screens', 'Building Screens', 'offline', 'building_screen', null, null),
    (4, 'social_media', 'Social Media & Leadership Content', 'online', 'social_media', null, null),
    (5, 'creative', 'Creative & Content Production', 'online', 'creative', null, null),
    (6, 'digital', 'Digital & Performance Marketing', 'online', 'performance_marketing', null, null),
    (7, 'outdoor', 'Outdoor Marketing', 'offline', 'outdoor', null, null),
    (8, 'whatsapp_calling', 'WhatsApp Marketing & Calling', 'online', 'whatsapp', null, null),
    (9, 'crm_intelligence', 'Online CRM & Customer Intelligence', 'online', 'general', null, null),
    (10, 'online_presence', 'Online Presence & Discovery', 'online', 'website_seo', null, null),
    (11, 'pr', 'PR & Brand Building', 'online', 'pr', null, null),
    (12, 'mk_exhibitions', 'MK JEWELS Exhibitions', 'offline', 'mk_exhibition', 'mk_jewels', null),
    (13, 'jewelista_exhibitions', 'Jewelista B2B Exhibitions', 'offline', 'b2b_exhibition', 'jewelista', null),
    (14, 'offers', 'Monthly Offers & Campaigns', 'offline', 'general', null, null),
    (15, 'retail_footfall', 'Retail Marketing & Store Footfall', 'offline', 'store_decoration', null, null)) x(n, code, name, channel, template, brand, description);
  insert into marketing.activity_types (tenant_id, name, workstream_id, template_id, requires_performance, sort_order)
  select p_tenant, x.name, (select id from marketing.workstreams where tenant_id = p_tenant and code = x.stream), (select id from marketing.report_templates where tenant_id = p_tenant and code = x.template), x.perf, x.n * 10 from (values
    (1, 'Influencer collaboration', 'influencer', null, true),
    (2, 'Influencer store visit', 'influencer', null, true),
    (1, 'In-store event', 'in_store_events', null, true),
    (2, 'VIP customer event', 'in_store_events', null, true),
    (3, 'Customer experience activity', 'in_store_events', null, true),
    (1, 'Building screen campaign', 'building_screens', null, true),
    (1, 'Instagram content', 'social_media', null, true),
    (2, 'Facebook content', 'social_media', null, true),
    (3, 'LinkedIn content', 'social_media', null, true),
    (4, 'YouTube content', 'social_media', null, true),
    (5, 'Pinterest content', 'social_media', null, true),
    (6, 'Leadership content', 'social_media', null, true),
    (1, 'Photo shoot', 'creative', null, false),
    (2, 'Video production', 'creative', null, false),
    (3, 'Digital creatives', 'creative', null, false),
    (4, 'Campaign teaser', 'creative', null, false),
    (1, 'Meta advertisements', 'digital', null, true),
    (2, 'Google advertisements', 'digital', null, true),
    (3, 'YouTube advertisements', 'digital', null, true),
    (1, 'Pole banners', 'outdoor', null, true),
    (2, 'Bus stop advertising', 'outdoor', null, true),
    (3, 'Hoardings', 'outdoor', null, true),
    (1, 'WhatsApp broadcast', 'whatsapp_calling', null, true),
    (2, 'Calling campaign', 'whatsapp_calling', 'calling', true),
    (1, 'Customer segmentation', 'crm_intelligence', null, false),
    (2, 'Customer retention activity', 'crm_intelligence', null, true),
    (1, 'Website', 'online_presence', null, true),
    (2, 'SEO, AEO and GEO', 'online_presence', null, true),
    (3, 'Google Business Profile', 'online_presence', null, true),
    (1, 'Press coverage', 'pr', null, true),
    (2, 'Interview or podcast', 'pr', null, true),
    (3, 'Award or speaking', 'pr', null, true),
    (1, 'MK JEWELS exhibition', 'mk_exhibitions', null, true),
    (1, 'Jewelista B2B exhibition', 'jewelista_exhibitions', null, true),
    (1, 'Monthly offer', 'offers', null, true),
    (1, 'Store decoration', 'retail_footfall', null, false),
    (2, 'Store branding', 'retail_footfall', null, false),
    (3, 'Community marketing', 'retail_footfall', 'general', true),
    (4, 'Society activation', 'retail_footfall', 'general', true),
    (5, 'Local area marketing', 'retail_footfall', 'general', true)) x(n, name, stream, template, perf);
  insert into marketing.agencies (tenant_id, name, agency_type_id, brand_ids, workstream_ids, cities, services, remarks, status)
  select p_tenant, x.name, (select id from marketing.lookups where tenant_id = p_tenant and kind = 'agency_type' and code = x.type), array(select id from marketing.lookups where tenant_id = p_tenant and kind = 'brand' and code = any (string_to_array(x.brands, '/'))),
    array(select id from marketing.workstreams where tenant_id = p_tenant and code = any (string_to_array(x.streams, '/'))), coalesce(string_to_array(nullif(x.cities, ''), '/'), '{}'), x.services, 'From the master plan. Confirm the scope, contact and commercials before using.', 'draft' from (values
    ('Barcode Entertainment', 'influencer_agency', 'mk_jewels', 'influencer', 'Mumbai', 'Mumbai influencer collaborations'),
    ('Creo Buzz', 'influencer_agency', 'mk_jewels', 'influencer/in_store_events', 'Ahmedabad', 'Ahmedabad influencer collaborations and in-store events'),
    ('Adonmo', 'outdoor_vendor', 'mk_jewels', 'building_screens', 'Ahmedabad/Mumbai', 'Ahmedabad and Andheri building screens'),
    ('Maximeyz', 'outdoor_vendor', 'mk_jewels', 'building_screens', 'Mumbai', 'Andheri building screens'),
    ('X and Zero', 'creative_agency', 'mk_jewels', 'social_media/creative', '', 'MK JEWELS Instagram and creative content'),
    ('The Blended Stories', 'creative_agency', 'jewelista/mk_jewels', 'social_media/creative', '', 'Jewelista Instagram, additional MK JEWELS content and LED screen content'),
    ('The Social Herd', 'creative_agency', 'mk_jewels', 'social_media', '', 'Leadership and LinkedIn content'),
    ('WPP', 'creative_agency', 'mk_jewels', 'creative', '', 'Creative and content production'),
    ('WPP Media', 'digital_agency', 'mk_jewels', 'digital', '', 'Digital marketing'),
    ('Harisha', 'digital_agency', 'mk_jewels', 'digital', '', 'Performance marketing'),
    ('Dentsu / Posterscope', 'outdoor_vendor', 'mk_jewels', 'outdoor', '', 'Outdoor advertising'),
    ('Total Display', 'outdoor_vendor', 'mk_jewels', 'outdoor', '', 'Pole banner inventory'),
    ('DoubleTick', 'platform', 'mk_jewels', 'whatsapp_calling', '', 'WhatsApp marketing'),
    ('RUNO', 'platform', 'mk_jewels', 'whatsapp_calling', '', 'Calling platform')) x(name, type, brands, streams, cities, services);
  return true;
end $seed$;

-- For a company that has no Marketing configuration yet.
create function public.marketing_setup() returns boolean language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_done boolean;
begin
  perform marketing.need('settings');
  v_done := marketing.seed_defaults(s.tenant_id);
  if v_done then perform marketing.audit('marketing_set_up', null, null, '{}'); end if;
  return v_done;
end $$;

do $$ declare t record; begin for t in select id from public.tenants loop perform marketing.seed_defaults(t.id); end loop; end $$;

-- Who may call what: signed-in people call the public functions, which check them. Nobody reaches the rest.
do $$ declare f record; begin
  revoke all on all functions in schema marketing from public, anon, authenticated, service_role;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'marketing\_%' or p.proname in ('schedule_marketing_jobs', 'unschedule_marketing_jobs')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname like 'marketing\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
