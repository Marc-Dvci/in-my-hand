-- The ink must be the card's words. Before an approval counts, the database now also checks that:
--   * every letter on the card is the character it stands for in the owner's bank (or its base letter, or its
--     accent), and the letters, in order, are exactly the characters of the words the owner confirmed: none
--     missing, none added, none swapped;
--   * each word stays on one line, in reading order, and words stay apart, so no two words run into one;
--   * a letter written without its i-dot (under a circumflex or a diaeresis) is an i, and only its dot is left out;
--   * a join is no longer than two letter heights and has at most 12 points, as the app draws them.
-- So the confirmed words, which the database already refuses if they hold the owner's name or initials, are the
-- only thing the ink can say.
-- And a card's check link gets its own code: the link that proves who wrote a card never opens it.

-- Accented letters the app builds from a base letter and an accent stroke (src/core/charset.ts, COMPOSE), and œ,
-- written as the writer's o then e.
create function private.compose(p_ch text) returns table (base text, mark text)
language sql immutable set search_path = ''
as $$
  select v.base, v.mark from (values
    ('é', 'e', '´'), ('è', 'e', '`'), ('ê', 'e', '^'), ('ë', 'e', '¨'),
    ('à', 'a', '`'), ('â', 'a', '^'), ('ä', 'a', '¨'),
    ('ù', 'u', '`'), ('û', 'u', '^'), ('ü', 'u', '¨'),
    ('ô', 'o', '^'), ('ö', 'o', '¨'), ('î', 'i', '^'), ('ï', 'i', '¨'),
    ('ç', 'c', '¸'), ('É', 'E', '´'), ('È', 'E', '`'), ('Ê', 'E', '^'), ('À', 'A', '`'), ('Ç', 'C', '¸'),
    ('œ', 'o', 'e')
  ) as v(ch, base, mark)
  where v.ch = p_ch
$$;

-- Whether a banked stroke is the dot of an i: small and entirely above the letter (src/core/glyph.ts, withoutDot).
create function private.is_dot(p_stroke jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select max((q.v ->> 1)::float8) < -1.02
     and max((q.v ->> 1)::float8) - min((q.v ->> 1)::float8) < 0.6
     and max((q.v ->> 0)::float8) - min((q.v ->> 0)::float8) < 0.6
  from jsonb_array_elements(p_stroke) as q(v)
$$;

-- Checks a card's ink against the owner's bank and the card's words, and returns the share of the ink that is
-- the owner's own strokes.
create function private.ink_share(p_owner text, p_render jsonb, p_text text) returns real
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
  v_ch      text;
  v_strokes jsonb;
  v_gch     text;
  v_gw      double precision;
  v_q       jsonb;
  v_s       double precision;
  v_scale   double precision := 0;
  v_n       int := 0;
  v_real    double precision := 0;
  v_other   double precision := 0;
  v_joins   int := 0;
  v_base    text;
  v_mark    text;
  -- the characters of the confirmed words, and the word each belongs to
  v_text    text;
  v_c       text;
  v_exp     text[] := '{}';
  v_word    int[] := '{}';
  v_w       int := 0;
  v_space   boolean := true;
  -- the letters the ink writes, in order, with where they stand
  v_act     text[] := '{}';
  v_x       double precision[] := '{}';
  v_y       double precision[] := '{}';
  v_wd      double precision[] := '{}';
  v_k       int;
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

  -- Letter by letter, in order: the glyph paths are the banked strokes of the owner's letters, and each letter is
  -- the character it stands for.
  for v_p in select value from jsonb_array_elements(v_placed) loop
    v_id := v_p ->> 'glyphId';
    v_ch := v_p ->> 'ch';
    if v_id is null or v_id !~ '^[0-9]{1,18}~?$' or v_ch is null then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    select g.strokes, g.ch, g.width into v_strokes, v_gch, v_gw from public.glyphs g
    where g.id = rtrim(v_id, '~')::bigint and g.owner_id = p_owner;
    if not found or jsonb_typeof(v_strokes) is distinct from 'array' then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    v_s := (v_p ->> 's')::float8;
    if v_s is null or v_s <= 0 or v_s > 40 then
      raise exception 'A letter''s size must be positive' using errcode = '23514';
    end if;
    v_scale := greatest(v_scale, v_s);
    if right(v_id, 1) = '~' and v_gch <> 'i' then
      raise exception 'Only an i is written without its dot' using errcode = '23514';
    end if;
    for v_q in select value from jsonb_array_elements(v_strokes) loop
      if v_n < coalesce(array_length(v_glyph, 1), 0) and private.same_stroke(v_glyph[v_n + 1], v_q, v_s) then
        v_n := v_n + 1;
      elsif right(v_id, 1) <> '~' or not coalesce(private.is_dot(v_q), false) then
        raise exception 'Every stroke on a card is one the owner wrote, moved and scaled whole' using errcode = '23514';
      end if;
    end loop;

    -- Which character this banked letter writes: the letter itself, the base of an accented letter, or the accent
    -- (which belongs to the letter before it and is not counted again).
    select c.base, c.mark into v_base, v_mark from private.compose(v_ch) c;
    if v_gch = v_ch or v_gch = v_base then
      v_act := array_append(v_act, v_ch);
      v_x := array_append(v_x, (v_p ->> 'x')::float8);
      v_y := array_append(v_y, (v_p ->> 'y')::float8);
      v_wd := array_append(v_wd, case when right(v_id, 1) = '~' then 0 else v_gw * v_s end);
    elsif v_gch is distinct from v_mark or coalesce(v_act[array_length(v_act, 1)], '') <> v_ch then
      raise exception 'Each letter on a card is the character it stands for' using errcode = '23514';
    end if;
  end loop;
  if v_n <> coalesce(array_length(v_glyph, 1), 0) then
    raise exception 'Every stroke on a card is one the owner wrote, moved and scaled whole' using errcode = '23514';
  end if;

  -- The ink says the confirmed words: the same characters in the same order (typographic quotes and dashes as the
  -- app writes them), each word on one line, words apart.
  v_text := translate(normalize(coalesce(p_text, ''), NFC), '’‘“”–—', '''''""--');
  for v_c in select regexp_split_to_table(v_text, '') loop
    if v_c ~ '^[[:space:]]$' then
      v_space := true;
    else
      if v_space then
        v_w := v_w + 1;
      end if;
      v_space := false;
      v_exp := array_append(v_exp, v_c);
      v_word := array_append(v_word, v_w);
    end if;
  end loop;
  if v_act <> v_exp then
    raise exception 'The ink must write the card''s words, every letter of them' using errcode = '23514';
  end if;
  for v_k in 2 .. coalesce(array_length(v_act, 1), 0) loop
    if v_word[v_k] = v_word[v_k - 1] then
      if abs(v_y[v_k] - v_y[v_k - 1]) > 1.2 * v_scale or v_x[v_k] <= v_x[v_k - 1] then
        raise exception 'Each word is written on one line, in reading order' using errcode = '23514';
      end if;
    elsif not (v_y[v_k] > v_y[v_k - 1] + 1.8 * v_scale
               or (abs(v_y[v_k] - v_y[v_k - 1]) <= 1.2 * v_scale
                   and v_x[v_k] >= v_x[v_k - 1] + v_wd[v_k - 1] + 0.45 * v_scale)) then
      raise exception 'Words stay apart, in reading order' using errcode = '23514';
    end if;
  end loop;

  -- The other ink: joins are short links between letters; marks are level lines through or under a word.
  for v_path in select value from jsonb_array_elements(v_paths) where value ->> 'kind' in ('join', 'mark') loop
    v_pts := v_path -> 'points';
    if v_path ->> 'kind' = 'join' then
      v_joins := v_joins + 1;
      if jsonb_array_length(v_pts) > 12 or private.path_mm(v_pts) > 2 * v_scale then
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
revoke execute on function private.ink_share(text, jsonb, text) from public;

-- The check link's own code. The card link (`code`) opens the card; the check link (`check_code`) only says whose
-- hand wrote it and when it was approved. Existing cards get one each.
alter table public.cards add column check_code text not null
  default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
create unique index cards_check_code_idx on public.cards (check_code);

-- Approval: the ink is checked against the bank and against the card's words.
create or replace function private.cards_guard() returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_render jsonb;
  v_text   text;
begin
  if new.owner_id is distinct from old.owner_id or new.author_id is distinct from old.author_id
     or new.code is distinct from old.code or new.check_code is distinct from old.check_code then
    raise exception 'A card keeps its owner, author and codes' using errcode = '42501';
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
    select cc.render, cc.plain_text into v_render, v_text from public.card_content cc where cc.card_id = new.id;
    if v_render is null then
      raise exception 'The card has no ink yet' using errcode = '23514';
    end if;
    if new.open_at is not null and new.open_at <= now() then
      raise exception 'A seal date must be in the future' using errcode = '23514';
    end if;
    new.approved_at := now();
    new.real_share := private.ink_share(new.owner_id, v_render, v_text);
  else
    new.approved_at := null;
    new.real_share := null;
  end if;
  new.updated_at := now();
  return new;
end
$$;
drop function private.ink_share(text, jsonb);


create or replace function public.check_card(p_code text)
returns table (code text, owner_name text, status text, approved_at timestamptz,
               sealed_until timestamptz, real_share real, hand_closed boolean)
language sql stable security definer set search_path = ''
as $$
  select c.check_code, h.display_name, c.status, c.approved_at,
         case when c.open_at > now() then c.open_at end,
         c.real_share, not private.hand_open(c.owner_id)
  from public.cards c join public.hands h on h.owner_id = c.owner_id
  where c.check_code = p_code or c.code = p_code
$$;
