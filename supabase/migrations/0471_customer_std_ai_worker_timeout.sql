-- 0471: the clean-up worker's database calls get their own time limit.
--
-- Owner, 2026-11-30 17:46: "The last batch failed (complete 57014); it is
-- retried automatically." Saving a batch of AI answers (checking every word,
-- creating values, applying rules) ran past the API's statement timeout while
-- the project's disk was throttled by the first full pass. A failed save sends
-- the spellings back and asks the AI again, paying twice.
-- The worker's calls now carry a 2-minute limit of their own (the API applies
-- a function's statement_timeout for that call only), and the worker sends 25
-- spellings a batch instead of 40. Nothing else changes for other callers.

alter function public.customer_std_ai_claim(integer) set statement_timeout = '120s';
alter function public.customer_std_ai_check(uuid, jsonb) set statement_timeout = '120s';
alter function public.customer_std_ai_complete(uuid, jsonb, jsonb, jsonb) set statement_timeout = '120s';
alter function public.customer_std_ai_abandon(uuid, text) set statement_timeout = '60s';
