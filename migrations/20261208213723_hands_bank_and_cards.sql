-- In My Hand: the handwriting bank, the family around it, and the cards written with it.
-- Every promise the app makes about who may use a hand is a policy or a function in this file.

create schema private;
grant usage on schema private to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hands: one per owner. The bank of letters hangs off it.
-- ---------------------------------------------------------------------------
create table public.hands (
  owner_id        text primary key default auth.uid(),
  display_name    text not null check (char_length(display_name) between 1 and 60),
  -- The owner's name and initials. The database refuses any card text that contains them,
  -- so the bank can never be used to produce a signature.
  signature_words text[] not null default '{}',
  joined          boolean not null default false,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Family: people the owner let in. 'family' may draft cards, add old letters, trace letters
-- and confirm a death; 'carer' may only draft cards.
-- ---------------------------------------------------------------------------
create table public.members (
  owner_id    text not null references public.hands(owner_id) on delete cascade,
  member_id   text not null,
  role        text not null check (role in ('family', 'carer')),
  member_name text not null check (char_length(member_name) between 1 and 60),
  created_at  timestamptz not null default now(),
  primary key (owner_id, member_id),
  check (owner_id <> member_id)
);
create index members_member_id_idx on public.members (member_id);

create table public.invites (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  owner_id   text not null default auth.uid() references public.hands(owner_id) on delete cascade,
  role       text not null check (role in ('family', 'carer')),
  label      text check (char_length(label) <= 60),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_by    text,
  used_at    timestamptz
);
create index invites_owner_id_idx on public.invites (owner_id);

-- Two family members confirming a death close the bank for good.
create table public.closure_votes (
  owner_id   text not null references public.hands(owner_id) on delete cascade,
  voter_id   text not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (owner_id, voter_id)
);

-- ---------------------------------------------------------------------------
-- Helpers used by the policies. They live in `private`, which the Data API does not serve.
-- ---------------------------------------------------------------------------
create function private.is_member(p_owner text, p_roles text[] default array['family', 'carer'])
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.owner_id = p_owner and m.member_id = (select auth.uid()) and m.role = any (p_roles)
  )
$$;

create function private.my_owner_ids()
returns setof text language sql stable security definer set search_path = ''
as $$
  select m.owner_id from public.members m where m.member_id = (select auth.uid())
$$;

create function private.hand_open(p_owner text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select count(*) from public.closure_votes v where v.owner_id = p_owner) < 2
$$;

create function private.signature_hit(p_owner text, p_text text)
returns text language sql stable security definer set search_path = ''
as $$
  select w from public.hands h, unnest(h.signature_words) as w
  where h.owner_id = p_owner
    and char_length(btrim(w)) > 0
    and lower(p_text) ~ ('(^|[^[:alnum:]])'
        || regexp_replace(lower(btrim(w)), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g')
        || '($|[^[:alnum:]])')
  limit 1
$$;

grant execute on function private.is_member(text, text[]) to authenticated;
grant execute on function private.my_owner_ids() to authenticated;
grant execute on function private.hand_open(text) to anon, authenticated;
grant execute on function private.signature_hit(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The bank: real strokes, one row per written (or traced) letter.
-- ---------------------------------------------------------------------------
create table public.glyphs (
  id          bigint generated always as identity primary key,
  owner_id    text not null default auth.uid() references public.hands(owner_id) on delete cascade,
  ch          text not null check (char_length(ch) between 1 and 2),
  strokes     jsonb not null,
  width       real not null check (width >= 0),
  top         real not null,
  bottom      real not null,
  ink_length  real not null check (ink_length > 0),
  source      text not null check (source in ('written', 'traced', 'sample')),
  source_note text check (char_length(source_note) <= 200),
  created_at  timestamptz not null default now()
);
create index glyphs_owner_id_idx on public.glyphs (owner_id);

-- ---------------------------------------------------------------------------
-- Cards. Metadata in `cards`, words and ink in `card_content`, so a sealed card can hide
-- its content from everyone while its check link still answers.
-- ---------------------------------------------------------------------------
create table public.cards (
  id          bigint generated always as identity primary key,
  code        text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  owner_id    text not null references public.hands(owner_id) on delete cascade,
  author_id   text not null default auth.uid(),
  recipient   text check (char_length(recipient) <= 60),
  status      text not null default 'draft' check (status in ('draft', 'approved')),
  approved_at timestamptz,
  open_at     timestamptz,
  real_share  real check (real_share between 0 and 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index cards_owner_id_idx on public.cards (owner_id);
create index cards_author_id_idx on public.cards (author_id);

create table public.card_content (
  card_id    bigint primary key references public.cards(id) on delete cascade,
  owner_id   text not null,
  body       jsonb not null,
  plain_text text not null check (char_length(plain_text) <= 1200),
  render     jsonb
);
create index card_content_owner_id_idx on public.card_content (owner_id);

-- ---------------------------------------------------------------------------
-- Old letters and the letters a family traces from them.
-- ---------------------------------------------------------------------------
create table public.letter_pages (
  id         bigint generated always as identity primary key,
  owner_id   text not null references public.hands(owner_id) on delete cascade,
  added_by   text not null default auth.uid(),
  title      text check (char_length(title) <= 120),
  image      text not null check (char_length(image) <= 2000000),
  width      int,
  height     int,
  transcript jsonb,
  created_at timestamptz not null default now()
);
create index letter_pages_owner_id_idx on public.letter_pages (owner_id);

create table public.traces (
  id         bigint generated always as identity primary key,
  owner_id   text not null references public.hands(owner_id) on delete cascade,
  page_id    bigint references public.letter_pages(id) on delete set null,
  traced_by  text not null default auth.uid(),
  ch         text not null check (char_length(ch) between 1 and 2),
  strokes    jsonb not null,
  width      real not null check (width >= 0),
  top        real not null,
  bottom     real not null,
  ink_length real not null check (ink_length > 0),
  status     text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now()
);
create index traces_owner_id_idx on public.traces (owner_id);

-- ---------------------------------------------------------------------------
-- Model calls, counted per user (the API route refuses past a daily allowance).
-- ---------------------------------------------------------------------------
create table public.ai_calls (
  id         bigint generated always as identity primary key,
  user_id    text not null default auth.uid(),
  kind       text not null check (kind in ('read_note', 'read_letter')),
  created_at timestamptz not null default now()
);
create index ai_calls_user_id_idx on public.ai_calls (user_id, created_at);

-- A private record of one's own writing, for the optional guide-line practice.
create table public.writing_sessions (
  id           bigint generated always as identity primary key,
  user_id      text not null default auth.uid(),
  created_at   timestamptz not null default now(),
  x_height_mm  real check (x_height_mm >= 0),
  steadiness   real check (steadiness between 0 and 1),
  guides       boolean not null default false,
  stroke_count int check (stroke_count >= 0)
);
create index writing_sessions_user_id_idx on public.writing_sessions (user_id);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.hands enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.closure_votes enable row level security;
alter table public.glyphs enable row level security;
alter table public.cards enable row level security;
alter table public.card_content enable row level security;
alter table public.letter_pages enable row level security;
alter table public.traces enable row level security;
alter table public.ai_calls enable row level security;
alter table public.writing_sessions enable row level security;

-- hands: the owner and the family read; only the owner writes.
create policy "hands_select" on public.hands for select to authenticated
  using (owner_id = (select auth.uid()) or owner_id in (select private.my_owner_ids()));
create policy "hands_insert" on public.hands for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "hands_update" on public.hands for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "hands_delete" on public.hands for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, delete on public.hands to authenticated;
grant insert (owner_id, display_name, signature_words, joined) on public.hands to authenticated;
grant update (display_name, signature_words, joined) on public.hands to authenticated;

-- members: everyone around one hand sees the others; joining goes through accept_invite().
create policy "members_select" on public.members for select to authenticated
  using (owner_id = (select auth.uid()) or owner_id in (select private.my_owner_ids()));
create policy "members_delete" on public.members for delete to authenticated
  using (owner_id = (select auth.uid()) or member_id = (select auth.uid()));
grant select, delete on public.members to authenticated;

-- invites: the owner's own.
create policy "invites_select" on public.invites for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "invites_insert" on public.invites for insert to authenticated
  with check (owner_id = (select auth.uid()) and used_by is null);
create policy "invites_delete" on public.invites for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, delete on public.invites to authenticated;
grant insert (role, label) on public.invites to authenticated;

-- closure votes: a family member votes for themself; the owner and family see the votes.
create policy "closure_select" on public.closure_votes for select to authenticated
  using (owner_id = (select auth.uid()) or owner_id in (select private.my_owner_ids()));
create policy "closure_insert" on public.closure_votes for insert to authenticated
  with check (voter_id = (select auth.uid()) and private.is_member(owner_id, array['family']));
grant select on public.closure_votes to authenticated;
grant insert (owner_id) on public.closure_votes to authenticated;

-- glyphs: only the owner, and only while the bank is open. Nobody else can read a stroke.
create policy "glyphs_select" on public.glyphs for select to authenticated
  using (owner_id = (select auth.uid()) and private.hand_open(owner_id));
create policy "glyphs_insert" on public.glyphs for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.hand_open(owner_id));
create policy "glyphs_delete" on public.glyphs for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, delete on public.glyphs to authenticated;
grant insert (owner_id, ch, strokes, width, top, bottom, ink_length, source, source_note)
  on public.glyphs to authenticated;

-- cards: the owner, the author and the family see a card's metadata.
create policy "cards_select" on public.cards for select to authenticated
  using (owner_id = (select auth.uid()) or author_id = (select auth.uid()) or private.is_member(owner_id));
create policy "cards_insert" on public.cards for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (owner_id = (select auth.uid()) or private.is_member(owner_id))
    and status = 'draft' and approved_at is null and real_share is null
    and private.hand_open(owner_id)
  );
create policy "cards_update_owner" on public.cards for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "cards_update_author" on public.cards for update to authenticated
  using (author_id = (select auth.uid()) and status = 'draft')
  with check (author_id = (select auth.uid()) and status = 'draft');
create policy "cards_delete" on public.cards for delete to authenticated
  using (owner_id = (select auth.uid()) or (author_id = (select auth.uid()) and status = 'draft'));
grant select, delete on public.cards to authenticated;
grant insert (owner_id, recipient, open_at) on public.cards to authenticated;
grant update (recipient, open_at, status) on public.cards to authenticated;

-- card content: hidden from everyone, the owner included, while an approved card is sealed.
create policy "content_select" on public.card_content for select to authenticated
  using (exists (
    select 1 from public.cards c
    where c.id = card_content.card_id
      and (c.owner_id = (select auth.uid()) or c.author_id = (select auth.uid()) or private.is_member(c.owner_id))
      and not (c.status = 'approved' and c.open_at is not null and c.open_at > now())
  ));
create policy "content_insert" on public.card_content for insert to authenticated
  with check (exists (
    select 1 from public.cards c
    where c.id = card_content.card_id and c.status = 'draft' and c.owner_id = card_content.owner_id
      and (c.owner_id = (select auth.uid()) or c.author_id = (select auth.uid()))
  ));
create policy "content_update" on public.card_content for update to authenticated
  using (exists (
    select 1 from public.cards c
    where c.id = card_content.card_id and c.status = 'draft'
      and (c.owner_id = (select auth.uid()) or c.author_id = (select auth.uid()))
  ))
  with check (exists (
    select 1 from public.cards c
    where c.id = card_content.card_id and c.status = 'draft' and c.owner_id = card_content.owner_id
      and (c.owner_id = (select auth.uid()) or c.author_id = (select auth.uid()))
  ));
grant select on public.card_content to authenticated;
grant insert (card_id, owner_id, body, plain_text, render) on public.card_content to authenticated;
grant update (body, plain_text, render) on public.card_content to authenticated;

-- old letters: the owner and the family read them; the owner and 'family' members add them.
create policy "pages_select" on public.letter_pages for select to authenticated
  using (owner_id = (select auth.uid()) or private.is_member(owner_id));
create policy "pages_insert" on public.letter_pages for insert to authenticated
  with check (added_by = (select auth.uid())
    and (owner_id = (select auth.uid()) or private.is_member(owner_id, array['family'])));
create policy "pages_update" on public.letter_pages for update to authenticated
  using (owner_id = (select auth.uid()) or added_by = (select auth.uid()))
  with check (owner_id = (select auth.uid()) or added_by = (select auth.uid()));
create policy "pages_delete" on public.letter_pages for delete to authenticated
  using (owner_id = (select auth.uid()) or added_by = (select auth.uid()));
grant select, delete on public.letter_pages to authenticated;
grant insert (owner_id, title, image, width, height, transcript) on public.letter_pages to authenticated;
grant update (title, transcript) on public.letter_pages to authenticated;

-- traces: proposed by the family, accepted into the bank by the owner alone.
create policy "traces_select" on public.traces for select to authenticated
  using (owner_id = (select auth.uid()) or private.is_member(owner_id));
create policy "traces_insert" on public.traces for insert to authenticated
  with check (traced_by = (select auth.uid()) and status = 'pending' and private.hand_open(owner_id)
    and (owner_id = (select auth.uid()) or private.is_member(owner_id, array['family'])));
create policy "traces_update_owner" on public.traces for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "traces_delete" on public.traces for delete to authenticated
  using (traced_by = (select auth.uid()) and status = 'pending');
grant select, delete on public.traces to authenticated;
grant insert (owner_id, page_id, ch, strokes, width, top, bottom, ink_length) on public.traces to authenticated;
grant update (status) on public.traces to authenticated;

-- model calls and writing sessions: each user's own.
create policy "ai_calls_select" on public.ai_calls for select to authenticated
  using (user_id = (select auth.uid()));
create policy "ai_calls_insert" on public.ai_calls for insert to authenticated
  with check (user_id = (select auth.uid()));
grant select on public.ai_calls to authenticated;
grant insert (kind) on public.ai_calls to authenticated;

create policy "sessions_select" on public.writing_sessions for select to authenticated
  using (user_id = (select auth.uid()));
create policy "sessions_insert" on public.writing_sessions for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "sessions_delete" on public.writing_sessions for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, delete on public.writing_sessions to authenticated;
grant insert (x_height_mm, steadiness, guides, stroke_count) on public.writing_sessions to authenticated;

-- ---------------------------------------------------------------------------
-- Triggers: the rules a policy cannot express on its own.
-- ---------------------------------------------------------------------------

-- An approved card never changes. Only the owner approves, only from an open bank,
-- only with its ink rendered, and a seal date must lie in the future.
create function private.cards_guard() returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_render jsonb;
begin
  if new.owner_id is distinct from old.owner_id or new.author_id is distinct from old.author_id
     or new.code is distinct from old.code then
    raise exception 'A card keeps its owner, author and code' using errcode = '42501';
  end if;
  if old.status = 'approved' then
    raise exception 'An approved card cannot change' using errcode = '42501';
  end if;
  if new.status = 'approved' then
    if (select auth.uid()) is distinct from new.owner_id then
      raise exception 'Only the owner approves a card' using errcode = '42501';
    end if;
    if not private.hand_open(new.owner_id) then
      raise exception 'This hand is closed' using errcode = '42501';
    end if;
    select cc.render into v_render from public.card_content cc where cc.card_id = new.id;
    if v_render is null then
      raise exception 'The card has no ink yet' using errcode = '23514';
    end if;
    if new.open_at is not null and new.open_at <= now() then
      raise exception 'A seal date must be in the future' using errcode = '23514';
    end if;
    new.approved_at := now();
    new.real_share := (v_render ->> 'realShare')::real;
  else
    new.approved_at := null;
    new.real_share := null;
  end if;
  new.updated_at := now();
  return new;
end
$$;
create trigger cards_guard before update on public.cards
  for each row execute function private.cards_guard();

-- Card content: only for a draft, never containing the owner's name or initials,
-- and its ink only from the owner's own session.
create function private.content_guard() returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_card public.cards%rowtype;
  v_hit text;
begin
  select * into v_card from public.cards c where c.id = new.card_id;
  if v_card.status is distinct from 'draft' then
    raise exception 'An approved card cannot change' using errcode = '42501';
  end if;
  if new.owner_id is distinct from v_card.owner_id then
    raise exception 'Content belongs to its card''s owner' using errcode = '42501';
  end if;
  v_hit := private.signature_hit(v_card.owner_id, new.plain_text);
  if v_hit is not null then
    raise exception 'A card cannot contain the owner''s name or initials' using errcode = '23514';
  end if;
  if new.render is not null
     and (tg_op = 'INSERT' or new.render is distinct from old.render)
     and (select auth.uid()) is distinct from v_card.owner_id then
    raise exception 'Only the owner''s session can put ink on a card' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.render is not distinct from old.render
     and new.plain_text is distinct from old.plain_text then
    new.render := null;
  end if;
  return new;
end
$$;
create trigger content_guard before insert or update on public.card_content
  for each row execute function private.content_guard();

-- An accepted trace enters the bank as a glyph, in the same transaction.
create function private.trace_accept() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'A trace is decided once' using errcode = '42501';
  end if;
  if new.status = 'accepted' and old.status = 'pending' then
    if not private.hand_open(new.owner_id) then
      raise exception 'This hand is closed' using errcode = '42501';
    end if;
    insert into public.glyphs (owner_id, ch, strokes, width, top, bottom, ink_length, source, source_note)
    values (new.owner_id, new.ch, new.strokes, new.width, new.top, new.bottom, new.ink_length,
            'traced', 'trace ' || new.id::text);
  end if;
  return new;
end
$$;
create trigger trace_accept before update on public.traces
  for each row execute function private.trace_accept();

-- ---------------------------------------------------------------------------
-- Functions served at /rest/rpc
-- ---------------------------------------------------------------------------

-- Anyone holding a card's code can check it: whose hand, whether the owner approved it,
-- when, and whether it is sealed. Never its words or its ink.
create function public.check_card(p_code text)
returns table (code text, owner_name text, status text, approved_at timestamptz,
               sealed_until timestamptz, real_share real, hand_closed boolean)
language sql stable security definer set search_path = ''
as $$
  select c.code, h.display_name, c.status, c.approved_at,
         case when c.open_at > now() then c.open_at end,
         c.real_share, not private.hand_open(c.owner_id)
  from public.cards c join public.hands h on h.owner_id = c.owner_id
  where c.code = p_code
$$;
revoke execute on function public.check_card(text) from public;
grant execute on function public.check_card(text) to anon, authenticated;

-- A card's words and ink, for whoever holds its code, once approved and once its date has come.
create function public.open_card(p_code text)
returns table (code text, owner_name text, recipient text, approved_at timestamptz,
               body jsonb, render jsonb, real_share real)
language sql stable security definer set search_path = ''
as $$
  select c.code, h.display_name, c.recipient, c.approved_at, cc.body, cc.render, c.real_share
  from public.cards c
  join public.hands h on h.owner_id = c.owner_id
  join public.card_content cc on cc.card_id = c.id
  where c.code = p_code and c.status = 'approved' and (c.open_at is null or c.open_at <= now())
$$;
revoke execute on function public.open_card(text) from public;
grant execute on function public.open_card(text) to anon, authenticated;

-- Joining a family from an invite link.
create function public.accept_invite(p_token text, p_name text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invites%rowtype;
  v_owner_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select * into v_inv from public.invites i where i.token = p_token for update;
  if not found or v_inv.used_by is not null or v_inv.expires_at < now() then
    raise exception 'This invitation is not valid' using errcode = '22023';
  end if;
  if v_inv.owner_id = (select auth.uid()) then
    raise exception 'The owner cannot join their own family' using errcode = '22023';
  end if;
  insert into public.members (owner_id, member_id, role, member_name)
  values (v_inv.owner_id, (select auth.uid()), v_inv.role,
          coalesce(nullif(btrim(p_name), ''), 'Family'))
  on conflict (owner_id, member_id) do update set role = excluded.role, member_name = excluded.member_name;
  update public.invites set used_by = (select auth.uid()), used_at = now() where token = p_token;
  select h.display_name into v_owner_name from public.hands h where h.owner_id = v_inv.owner_id;
  return v_owner_name;
end
$$;
revoke execute on function public.accept_invite(text, text) from public, anon;
grant execute on function public.accept_invite(text, text) to authenticated;

-- How many reading calls the whole service made today: a count, no rows.
create function public.ai_calls_today()
returns bigint language sql stable security definer set search_path = ''
as $$
  select count(*) from public.ai_calls where created_at >= date_trunc('day', now())
$$;
revoke execute on function public.ai_calls_today() from public, anon;
grant execute on function public.ai_calls_today() to authenticated;
