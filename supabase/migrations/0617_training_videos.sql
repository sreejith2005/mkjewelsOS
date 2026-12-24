-- 0617: Training Videos (owner request 2026-12-24, docs/TRAINING_VIDEOS.md).
--
-- A section of its own at the end of the menu, with a how-to video for every section, and the welcome journey shown the
-- first time JewelOS opens on a device. The videos are files of the web app that show sample data only, so there is no
-- table and no function of its own here: this adds the section's permission, its Developer Mode switch and its place in a
-- saved menu order. Which videos a person is offered follows the sections they can open.
set search_path = public, extensions;

-- Everyone may open it; it can be switched off per role, department, designation or person like any section.
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('training.view', 'module', 'training', '{super_admin,admin,manager,hr,crm,staff,doer,housekeeping}', 1760);
-- permission-catalog:end

do $$ declare d text; f regprocedure; begin
  -- Developer Mode.
  d := pg_get_functiondef('public.default_section_availability()'::regprocedure);
  if position('''training''' in d) = 0 then
    if position('''home'', true,' in d) = 0 then raise exception '0617: default_section_availability has changed'; end if;
    execute replace(d, '''home'', true,', '''training'', true, ''home'', true,');
  end if;
  d := pg_get_functiondef('public.validated_section_availability(jsonb)'::regprocedure);
  if position('''training''' in d) = 0 then
    if position('''calls''' in d) = 0 then raise exception '0617: validated_section_availability has changed'; end if;
    execute replace(d, '''calls''', '''calls'',''training''');
  end if;
  -- The saved order of the menu, a person's own and the company's.
  foreach f in array array['public.save_sidebar_order(text[])'::regprocedure, 'public.save_company_sidebar_order(text[],text[])'::regprocedure] loop
    d := pg_get_functiondef(f);
    if position('''training''' in d) = 0 then
      if position('''calls''' in d) = 0 then raise exception '0617: % has changed', f; end if;
      execute replace(d, '''calls''', '''calls'', ''training''');
    end if;
  end loop;
end $$;
