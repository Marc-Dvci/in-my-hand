-- Ink from an old letter keeps its width on the card. A stroke saved with a width at every point ([x, y, width])
-- must be drawn with those widths, scaled with the letter; a plain pen is for strokes saved without widths.
create or replace function private.same_pen(p_w jsonb, p_stroke jsonb, p_s double precision) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_w) is distinct from 'array' then
      coalesce(jsonb_typeof(p_w), 'null') = 'null'
      and not exists (
        select 1 from jsonb_array_elements(p_stroke) as b(v)
        where jsonb_typeof(b.v) = 'array' and jsonb_array_length(b.v) = 3
      )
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
