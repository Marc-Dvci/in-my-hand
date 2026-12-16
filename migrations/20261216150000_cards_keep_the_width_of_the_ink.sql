-- A letter found in a photo keeps how wide its ink is at each point ([x, y, width], in x-heights), and a card draws
-- it at that width (`w` beside the path's points, in mm). On approval, the widths must be the stored ones, scaled with
-- the letter, as its shape already must.
create function private.same_pen(p_w jsonb, p_stroke jsonb, p_s double precision) returns boolean
language sql immutable set search_path = ''
as $$
  -- No widths: the card draws this stroke with a plain pen.
  select case when jsonb_typeof(p_w) is distinct from 'array' then jsonb_typeof(p_w) = 'null'
    else jsonb_array_length(p_w) = jsonb_array_length(p_stroke)
     and not exists (
       select 1
       from jsonb_array_elements(p_w) with ordinality as a(v, i)
       join jsonb_array_elements(p_stroke) with ordinality as b(v, j) on b.j = a.i
       where jsonb_typeof(a.v) <> 'number' or jsonb_array_length(b.v) <> 3
          or abs((a.v #>> '{}')::float8 - p_s * (b.v ->> 2)::float8) > 0.03
     )
  end
$$;
revoke execute on function private.same_pen(jsonb, jsonb, double precision) from public;

create or replace function private.ink_sources(p_owner text, p_render jsonb, p_text text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_placed  jsonb := p_render -> 'placed';
  v_paths   jsonb := p_render -> 'paths';
  v_glyph   jsonb[] := '{}';
  v_pen     jsonb[] := '{}';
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
  v_source text;
  v_origin text;
  v_needed text;
  v_sample float8 := 0;
  v_writer text;
  v_writers text[] := '{}';
  v_written float8 := 0;
  v_traced float8 := 0;
  v_mm float8;
  v_total float8;
  v_shift float8;
  v_before int;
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
      v_pen := array_append(v_pen, coalesce(v_path -> 'w', 'null'::jsonb));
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
    if v_id is null or v_id !~ '^[0-9]{1,18}~?$' or v_ch is null
       or jsonb_typeof(v_p -> 'x') is distinct from 'number'
       or jsonb_typeof(v_p -> 'y') is distinct from 'number' then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    select g.strokes, g.ch, g.width, g.source,
      substring(g.source_note from 'writer (UJI-W02|UJI-W11|UPV-W18|UPV-W21) ')
      into v_strokes, v_gch, v_gw, v_source, v_writer from public.glyphs g
    where g.id = rtrim(v_id, '~')::bigint and g.owner_id = p_owner;
    if not found or jsonb_typeof(v_strokes) is distinct from 'array' then
      raise exception 'Every letter on a card comes from the owner''s bank' using errcode = '23514';
    end if;
    if v_source = 'sample' and v_writer is not null and not (v_writer = any(v_writers)) then
      v_writers := array_append(v_writers, v_writer);
    end if;
    v_s := (v_p ->> 's')::float8;
    if jsonb_typeof(v_p -> 's') is distinct from 'number' or v_s is null or v_s <= 0 or v_s > 40 then
      raise exception 'A letter''s size must be positive' using errcode = '23514';
    end if;
    v_scale := greatest(v_scale, v_s);
    if right(v_id, 1) = '~' and (v_gch <> 'i' or v_ch not in ('î','ï')) then
      raise exception 'Only an i is written without its dot' using errcode = '23514';
    end if;
    v_before := v_n;
    v_shift := 0;
    -- Removing an i-dot can move the left edge of the remaining strokes.
    if right(v_id, 1) = '~' then
      select min((q.v ->> 0)::float8) into v_shift
      from jsonb_array_elements(v_strokes) s, lateral jsonb_array_elements(s.value) q(v)
      where not private.is_dot(s.value);
    end if;
    for v_q in select value from jsonb_array_elements(v_strokes) loop
      if right(v_id, 1) = '~' and private.is_dot(v_q) then continue; end if;
      v_n := v_n + 1;
      if v_glyph[v_n] is null or not private.same_stroke(v_glyph[v_n], v_q, v_s)
          or not private.same_pen(v_pen[v_n], v_q, v_s)
          or abs((v_glyph[v_n]->0->>0)::float8 - (v_p->>'x')::float8 - v_s*((v_q->0->>0)::float8-v_shift)) > 0.03
          or abs((v_glyph[v_n]->0->>1)::float8 - (v_p->>'y')::float8 - v_s*(v_q->0->>1)::float8) > 0.03 then
        raise exception 'The placed stroke must match its bank entry' using errcode = '23514';
      end if;
      v_mm := private.path_mm(v_glyph[v_n]);
      if v_source = 'sample' then v_sample := v_sample + v_mm;
      elsif v_source = 'traced' then v_traced := v_traced + v_mm;
      else v_written := v_written + v_mm;
      end if;
    end loop;

    -- Which character this banked letter writes: the letter itself, the base of an accented letter, or the accent
    -- (which belongs to the letter before it and is not counted again).
    select c.base, c.mark into v_base, v_mark from private.compose(v_ch) c;
    if v_before = v_n then
      raise exception 'Empty letter' using errcode = '23514';
    end if;
    if v_needed is not null then
      if v_gch <> v_needed or v_ch <> v_origin then
        raise exception 'Missing part of a composed letter' using errcode = '23514';
      end if;
      v_needed := null;
    elsif v_gch = v_ch or v_gch = v_base then
      if v_gch <> v_ch then v_needed := v_mark; v_origin := v_ch; end if;
      v_act := array_append(v_act, v_ch);
      v_x := array_append(v_x, (v_p ->> 'x')::float8);
      v_y := array_append(v_y, (v_p ->> 'y')::float8);
      v_wd := array_append(v_wd, case when right(v_id, 1) = '~' then 0 else v_gw * v_s end);
    else
      raise exception 'Each letter on a card is the character it stands for' using errcode = '23514';
    end if;
  end loop;
  if v_needed is not null or v_n <> coalesce(array_length(v_glyph, 1), 0) then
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
      if v_path ? 'w' and (jsonb_typeof(v_path -> 'w') <> 'array' or jsonb_array_length(v_path -> 'w') <> jsonb_array_length(v_pts)
          or exists (select 1 from jsonb_array_elements(v_path -> 'w') as q(v)
                     where jsonb_typeof(q.v) <> 'number' or (q.v #>> '{}')::float8 not between 0 and v_scale)) then
        raise exception 'A join is no wider than a pen stroke' using errcode = '23514';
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

  v_total := v_written + v_sample + v_traced + v_other;
  if v_total <= 0 or v_n = 0 then
    raise exception 'The card has no ink yet' using errcode = '23514';
  end if;
  return jsonb_build_object('written', v_written, 'sample', v_sample, 'traced', v_traced, 'added', v_other, 'sampleWriters', v_writers);
end
$$;
revoke execute on function private.ink_sources(text, jsonb, text) from public;
