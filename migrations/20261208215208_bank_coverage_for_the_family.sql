-- The family helps rebuild a hand from old letters, so they need to know which letters are
-- missing. They get counts per character, never a stroke: the glyphs stay owner-only.
create function public.bank_coverage(p_owner text)
returns table (ch text, n bigint)
language sql stable security definer set search_path = ''
as $$
  select g.ch, count(*)
  from public.glyphs g
  where g.owner_id = p_owner
    and (p_owner = (select auth.uid()) or private.is_member(p_owner))
  group by g.ch
$$;
revoke execute on function public.bank_coverage(text) from public, anon;
grant execute on function public.bank_coverage(text) to authenticated;
