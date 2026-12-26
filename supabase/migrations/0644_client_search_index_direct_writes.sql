-- 0644: the client search index takes its entries straight away (found while testing 0643).
-- A GIN index first keeps new entries in an unsorted waiting list, and every looked-up word reads that whole list.
-- Searching a city looks up each of its PIN codes (1,905 for Mumbai): with 280 waiting pages that took 7 s instead of
-- 0.9 s, and the list is never empty while the index is being refreshed. Nothing is rebuilt here: only the setting
-- changes, and the entries already waiting (a few MB at most) are put in place.
alter index customer.search_facts_words_idx set (fastupdate = off);
alter index customer.search_facts_codes_idx set (fastupdate = off);
select gin_clean_pending_list('customer.search_facts_words_idx'::regclass), gin_clean_pending_list('customer.search_facts_codes_idx'::regclass);
