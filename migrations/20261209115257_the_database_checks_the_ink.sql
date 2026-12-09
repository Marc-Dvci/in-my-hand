-- The database checks a card's ink before the owner's approval counts, instead of trusting the browser:
--   * every glyph stroke on the card is a stroke of the owner's own bank, in its order, moved and scaled whole
--     (the only change allowed is the dot of an i left out under an accent);
--   * the ink that is not from the bank is joins between letters and crossing-out or underline marks, kept
--     short and level, so it cannot draw a letter;
--   * the own-stroke share is measured here, from the ink itself.
-- And a user records at most 50 reading calls a day, however they call the database.

-- The length of a path, in millimetres.
create function private.path_mm(p_points jsonb) returns double precision
language sql immutable set search_path = ''
as $$
  select coalesce(sum(sqrt(power((b.v ->> 0)::float8 - (a.v ->> 0)::float8, 2)
                         + power((b.v ->> 1)::float8 - (a.v ->> 1)::float8, 2))), 0)
  from jsonb_array_elements(p_points) with ordinality as a(v, i)
  join jsonb_array_elements(p_points) with ordinality as b(v, j) on b.j = a.i + 1
$$;

-- Whether a path on the card is this banked stroke, moved and scaled by s (mm per unit). Points on a card are
-- stored to 0.01 mm and the scale to 0.001, so a stroke placed by the app is within 0.03 mm everywhere.
create function private.same_stroke(p_path jsonb, p_stroke jsonb, p_s double precision) returns boolean
language sql immutable set search_path = ''
as $$
  select jsonb_typeof(p_stroke) = 'array'
     and jsonb_array_length(p_path) = jsonb_array_length(p_stroke)
     and not exists (
       select 1
       from jsonb_array_elements(p_path) with ordinality as a(v, i)
       join jsonb_array_elements(p_stroke) with ordinality as b(v, j) on b.j = a.i
       where abs(((a.v ->> 0)::float8 - (p_path -> 0 ->> 0)::float8)
                 - p_s * ((b.v ->> 0)::float8 - (p_stroke -> 0 ->> 0)::float8)) > 0.03
          or abs(((a.v ->> 1)::float8 - (p_path -> 0 ->> 1)::float8)
                 - p_s * ((b.v ->> 1)::float8 - (p_stroke -> 0 ->> 1)::float8)) > 0.03
     )
$$;

-- Checks a card's ink against the owner's bank and returns the share of it that is the owner's own strokes.
create function private.ink_share(p_owner text, p_render jsonb) returns real
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_placed  jsonb := p_render -> 'placed';
  v_paths   jsonb := p_render -> 'paths';
  v_glyph   jsonb[] := '{}';
  v_path    jsonb;
  v_pts     jsonb;
  v_p       jsonb;
  v_id      text;
  v_strokes jsonb;
  v_q       jsonb;
  v_s       double precision;
  v_scale   double precision := 0;
  v_n       int := 0;
  v_real    double precision := 0;
  v_other   double precision := 0;
  v_joins   int := 0;
begin
  if jsonb_typeof(v_placed) is distinct from 'array' or jsonb_typeof(v_paths) is distinct from 'array'
     or jsonb_array_length(v_paths) = 0 then
    raise exception 'The card has no ink yet' using errcode = '23514';
  end if;
  if jsonb_array_length(v_placed) > 2000 or jsonb_array_length(v_paths) > 6000 then
    raise exception 'Too much ink for one card' using errcode = '23514';
  end if;

  -- Every path is a known kind of ink and a list of [x, y] points.
  for v_path in select value from jsonb_array_elements(v_paths) loop
    v_pts := v_path -> 'points';
    if jsonb_typeof(v_pts) is distinct from 'array' or jsonb_array_length(v_pts) = 0
       or exists (select 1 from jsonb_array_elements(v_pts) as q(v)
                  where jsonb_typeof(q.v) <> 'array' or jsonb_array_length(q.v) <> 2
                     or jsonb_typeof(q.v -> 0) <> 'number' or jsonb_typeof(q.v -> 1) <> 'number') then
      raise exception 'Ink is a list of points' using errcode = '23514';
    end if;
    if v_path ->> 'kind' = 'glyph' then
      v_glyph := array_append(v_glyph, v_pts);
      v_real := v_real + private.path_mm(v_pts);
    elsif v_path ->> 'kind' in ('join', 'mark') then
      v_other := v_other + private.path_mm(v_pts);
    else
      raise exception 'Unknown kind of ink' using errcode = '23514';
    end if;
  end loop;

  -- Letter by letter, in order: the glyph paths are the banked strokes of the owner's letters.
  for v_p in select value from jsonb_array_elements(v_placed) loop
    v_id := v_p ->> 'glyphId';
    if v_id is null or v_id !~ '^[0-9]{1,18}~?$' then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    select g.strokes into v_strokes from public.glyphs g
    where g.id = rtrim(v_id, '~')::bigint and g.owner_id = p_owner;
    if not found or jsonb_typeof(v_strokes) is distinct from 'array' then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    v_s := (v_p ->> 's')::float8;
    if v_s is null or v_s <= 0 or v_s > 40 then
      raise exception 'A letter''s size must be positive' using errcode = '23514';
    end if;
    v_scale := greatest(v_scale, v_s);
    for v_q in select value from jsonb_array_elements(v_strokes) loop
      if v_n < coalesce(array_length(v_glyph, 1), 0) and private.same_stroke(v_glyph[v_n + 1], v_q, v_s) then
        v_n := v_n + 1;
      elsif right(v_id, 1) <> '~' then
        raise exception 'Every stroke on a card is one the owner wrote, moved and scaled whole' using errcode = '23514';
      end if;
    end loop;
  end loop;
  if v_n <> coalesce(array_length(v_glyph, 1), 0) then
    raise exception 'Every stroke on a card is one the owner wrote, moved and scaled whole' using errcode = '23514';
  end if;

  -- The other ink: joins are short links between letters; marks are level lines through or under a word.
  for v_path in select value from jsonb_array_elements(v_paths) where value ->> 'kind' in ('join', 'mark') loop
    v_pts := v_path -> 'points';
    if v_path ->> 'kind' = 'join' then
      v_joins := v_joins + 1;
      if jsonb_array_length(v_pts) > 40 or private.path_mm(v_pts) > 3 * v_scale then
        raise exception 'A join links two letters and stays short' using errcode = '23514';
      end if;
    elsif jsonb_array_length(v_pts) > 3
       or exists (select 1 from jsonb_array_elements(v_pts) as q(v)
                  where abs((q.v ->> 1)::float8 - (v_pts -> 0 ->> 1)::float8) > 0.5 * v_scale) then
      raise exception 'A mark is a level line through or under a word' using errcode = '23514';
    end if;
  end loop;
  if v_joins > jsonb_array_length(v_placed) then
    raise exception 'A join links two letters and stays short' using errcode = '23514';
  end if;

  if v_real + v_other <= 0 then
    raise exception 'The card has no ink yet' using errcode = '23514';
  end if;
  return (v_real / (v_real + v_other))::real;
end
$$;
revoke execute on function private.ink_share(text, jsonb) from public;

-- Approval: as before, and the own-stroke share now comes from the ink check above.
create or replace function private.cards_guard() returns trigger language plpgsql security definer set search_path = ''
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
    new.real_share := private.ink_share(new.owner_id, v_render);
  else
    new.approved_at := null;
    new.real_share := null;
  end if;
  new.updated_at := now();
  return new;
end
$$;

-- Reading calls: at most 50 a day per user. A row trigger sees the rows an insert added before it, so one
-- request with many rows is counted row by row.
create function private.ai_calls_cap() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.ai_calls a
      where a.user_id = new.user_id and a.created_at >= date_trunc('day', now())) >= 50 then
    raise exception 'Reading is paused for today' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger ai_calls_cap before insert on public.ai_calls
  for each row execute function private.ai_calls_cap();
