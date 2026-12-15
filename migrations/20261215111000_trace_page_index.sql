-- The photo-delete action detaches dependent traces. Avoid scanning every household.
create index traces_page_id_idx on public.traces(page_id);
