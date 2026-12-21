-- The personal preference data is retained after migration 0597.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

select has_column('public', 'user_preferences', 'sidebar_order', 'Existing personal preferences remain stored');
select ok(not has_function_privilege('authenticated', 'public.save_sidebar_order(text[])', 'EXECUTE'),
          'The legacy personal write cannot be called by signed-in users');

select * from finish();
rollback;
