-- A letter lifted from a photo of an old letter can keep where it stood in its word: which word (page, line,
-- word), its place in that word, and where its ink starts. A card then writes a whole word, or a run of letters
-- from one, as the writer joined them. The place only moves letters; the ink check on approval is unchanged.
alter table public.traces add column origin jsonb
  check (origin is null or (jsonb_typeof(origin) = 'object' and octet_length(origin::text) <= 200));
alter table public.glyphs add column origin jsonb
  check (origin is null or (jsonb_typeof(origin) = 'object' and octet_length(origin::text) <= 200));
grant insert (origin) on public.traces to authenticated;

-- An accepted trace enters the bank as a glyph, in the same transaction, with its place in its old word.
create or replace function private.trace_accept() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'A trace is decided once' using errcode = '42501';
  end if;
  if new.status = 'accepted' and old.status = 'pending' then
    if not private.hand_open(new.owner_id) then
      raise exception 'This hand is closed' using errcode = '42501';
    end if;
    insert into public.glyphs (owner_id, ch, strokes, width, top, bottom, ink_length, source, source_note, origin)
    values (new.owner_id, new.ch, new.strokes, new.width, new.top, new.bottom, new.ink_length,
            'traced', 'trace ' || new.id::text, new.origin);
  end if;
  return new;
end
$$;
