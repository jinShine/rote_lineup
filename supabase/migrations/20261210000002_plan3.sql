-- Plan 3(현장): 공통 기반
--   * "추첨됨"의 단일 정의 is_game_drawn: 제외되지 않은 참석자 중 side_id가 있는 사람이 있으면 true.
--     assert_not_drawn · update_game_settings · publish_game이 모두 이 함수를 쓴다.

create function public.is_game_drawn(p_game uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.attendees a
     where a.game_id = p_game and a.side_id is not null and a.excluded_at is null
  );
$$;

create or replace function public.assert_not_drawn(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_game_drawn(p_game) then
    raise exception 'already_drawn';
  end if;
end;
$$;

create or replace function public.update_game_settings(p_game uuid, p_fields jsonb, p_slots jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old     public.games%rowtype;
  v_starts  timestamptz;
  v_venue   text;
  v_sport   text;
  v_mode    text;
  v_format  int;
  v_count   int;
  v_qmin    int;
  v_rental  int;
  v_break   int;
  v_pairs   jsonb;
  v_labels  text[];
  v_pair    jsonb;
  v_idx     int;
  v_drawn   boolean;
  v_reslot  boolean;
  v_entry   jsonb;
  v_mid     uuid;
  v_home    uuid;
  v_away    uuid;
  v_seen    uuid[] := '{}';
  -- 검사를 마친 새 배치(쓰기는 모든 검사 뒤에 한다)
  v_p_mid   uuid[] := '{}';
  v_p_aid   uuid[] := '{}';
  v_p_side  uuid[] := '{}';
  v_p_role  text[] := '{}';
  v_p_pos   text[] := '{}';
  v_p_x     real[] := '{}';
  v_p_d     real[] := '{}';
  v_aid     uuid[];
  v_side    uuid[];
  v_role    text[];
  v_pos     text[];
  v_x       real[];
  v_d       real[];
begin
  perform public.lock_game_for_member(p_game);
  select * into v_old from public.games g where g.id = p_game;

  -- ── 설정 값 ──
  if jsonb_typeof(p_fields) is distinct from 'object' then
    raise exception 'invalid_settings';
  end if;
  begin
    v_starts := (p_fields ->> 'starts_at')::timestamptz;
    v_venue  := nullif(btrim(p_fields ->> 'venue'), '');
    v_sport  := p_fields ->> 'sport';
    v_mode   := p_fields ->> 'period_mode';
    v_format := (p_fields ->> 'format')::int;
    v_count  := (p_fields ->> 'team_count')::int;
    v_qmin   := (p_fields ->> 'qmin')::int;
    v_rental := (p_fields ->> 'rental')::int;
    v_break  := (p_fields ->> 'brk')::int;
  exception
    when invalid_text_representation or numeric_value_out_of_range
      or invalid_datetime_format or datetime_field_overflow then
      raise exception 'invalid_settings';
  end;
  if v_starts is null or v_sport is null or v_mode is null or v_format is null or v_count is null
     or v_qmin is null or v_rental is null or v_break is null then
    raise exception 'invalid_settings';
  end if;
  -- games의 CHECK와 같은 범위(src/lib/game의 FORMATS·TIME_RANGE·canUseHalf)
  if v_sport not in ('futsal', 'soccer') or v_mode not in ('quarter', 'half') or v_count not in (2, 3)
     or not ((v_sport = 'futsal' and v_format between 4 and 7) or (v_sport = 'soccer' and v_format in (8, 9, 11)))
     or (v_mode = 'half' and not (v_sport = 'soccer' and v_count = 2))
     or v_qmin not between 5 and 90 or v_rental not between 10 and 600 or v_break not between 0 and 120
     or (v_venue is not null and char_length(v_venue) > 60) then
    raise exception 'invalid_settings';
  end if;

  v_drawn := public.is_game_drawn(p_game);
  if v_drawn and (v_sport <> v_old.sport or v_count <> v_old.team_count) then
    raise exception 'already_drawn';
  end if;

  -- ── 팀 수 변경(추첨 전): pairs 검사 ──
  v_pairs := p_fields -> 'pairs';
  if v_count <> v_old.team_count then
    v_labels := case when v_count = 3 then array['A', 'B', 'C'] else array['A', 'B'] end;
    if jsonb_typeof(v_pairs) is distinct from 'array' then
      raise exception 'invalid_pairs';
    end if;
    if jsonb_array_length(v_pairs) not between 1 and 30 then
      raise exception 'invalid_pairs';
    end if;
    for v_pair in select e from jsonb_array_elements(v_pairs) as e loop
      if jsonb_typeof(v_pair) <> 'array' then
        raise exception 'invalid_pairs';
      end if;
      if jsonb_array_length(v_pair) <> 2 then
        raise exception 'invalid_pairs';
      end if;
      if (v_pair ->> 0) is null or (v_pair ->> 1) is null
         or not ((v_pair ->> 0) = any (v_labels)) or not ((v_pair ->> 1) = any (v_labels))
         or (v_pair ->> 0) = (v_pair ->> 1) then
        raise exception 'invalid_pairs';
      end if;
    end loop;
  elsif v_pairs is not null and jsonb_typeof(v_pairs) <> 'null' then
    raise exception 'invalid_pairs';
  end if;

  -- ── 배치(추첨 뒤 인원 변경): 모든 쿼터의 전체 배치 ──
  v_reslot := v_drawn and v_format <> v_old.format;
  if v_reslot then
    if jsonb_typeof(p_slots) is distinct from 'array' then
      raise exception 'invalid_slot';
    end if;
    for v_entry in select e from jsonb_array_elements(p_slots) as e loop
      if jsonb_typeof(v_entry) <> 'object' then
        raise exception 'invalid_slot';
      end if;
      begin
        v_mid := (v_entry ->> 'match_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid_slot';
      end;
      select m.home_side_id, m.away_side_id into v_home, v_away
        from public.matches m where m.id = v_mid and m.game_id = p_game;
      -- 다른 경기 쿼터·없는 쿼터·같은 쿼터 두 번
      if v_home is null or v_mid = any (v_seen) then
        raise exception 'invalid_slot';
      end if;
      v_seen := v_seen || v_mid;

      -- parse_slots: 이 쿼터 두 팀의 제외되지 않은 참석자, 중복 없음, 값 범위
      select coalesce(array_agg(s.o_aid), '{}'), coalesce(array_agg(s.o_side), '{}'),
             coalesce(array_agg(s.o_role), '{}'), coalesce(array_agg(s.o_pos), '{}'),
             coalesce(array_agg(s.o_x), '{}'), coalesce(array_agg(s.o_d), '{}')
        into v_aid, v_side, v_role, v_pos, v_x, v_d
        from public.parse_slots(p_game, v_home, v_away, v_entry -> 'slots') as s;
      -- 두 팀 선수 전원
      if cardinality(v_aid) <> (
        select count(*) from public.attendees t
         where t.game_id = p_game and t.excluded_at is null and t.side_id in (v_home, v_away)
      ) then
        raise exception 'invalid_slot';
      end if;
      -- 팀마다 필드 선수는 새 인원 이하
      if exists (
        select 1 from unnest(v_side, v_role) as r(side, role)
         where r.role = 'field' group by r.side having count(*) > v_format
      ) then
        raise exception 'invalid_slot';
      end if;

      v_p_mid  := v_p_mid || array_fill(v_mid, array[cardinality(v_aid)]);
      v_p_aid  := v_p_aid || v_aid;
      v_p_side := v_p_side || v_side;
      v_p_role := v_p_role || v_role;
      v_p_pos  := v_p_pos || v_pos;
      v_p_x    := v_p_x || v_x;
      v_p_d    := v_p_d || v_d;
    end loop;
    if cardinality(v_seen) <> (select count(*) from public.matches m where m.game_id = p_game) then
      raise exception 'invalid_slot';
    end if;
  elsif p_slots is not null and jsonb_typeof(p_slots) <> 'null' then
    raise exception 'invalid_slot';
  end if;

  -- ── 쓰기 ──
  update public.games g
     set starts_at = v_starts, venue = v_venue, sport = v_sport, period_mode = v_mode, format = v_format,
         team_count = v_count, quarter_minutes = v_qmin, rental_minutes = v_rental, break_minutes = v_break
   where g.id = p_game;

  if v_count <> v_old.team_count then
    -- 추첨 전이므로 배치·팀 배정이 없다. 쿼터와 팀을 새로 만든다
    delete from public.matches m where m.game_id = p_game;
    delete from public.sides s where s.game_id = p_game;
    insert into public.sides (game_id, label) select p_game, l from unnest(v_labels) as l;
    for v_pair, v_idx in
      select e.value, (e.ordinality - 1)::int
        from jsonb_array_elements(v_pairs) with ordinality as e(value, ordinality)
    loop
      insert into public.matches (game_id, order_index, home_side_id, away_side_id)
      values (
        p_game, v_idx,
        (select s.id from public.sides s where s.game_id = p_game and s.label = v_pair ->> 0),
        (select s.id from public.sides s where s.game_id = p_game and s.label = v_pair ->> 1)
      );
    end loop;
  end if;

  if v_reslot then
    delete from public.placements p
     using public.matches m
     where m.id = p.match_id and m.game_id = p_game;
    insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select r.mid, r.side, r.aid, r.role, r.pos, r.x, r.d
      from unnest(v_p_mid, v_p_side, v_p_aid, v_p_role, v_p_pos, v_p_x, v_p_d) as r(mid, side, aid, role, pos, x, d);
  end if;

  perform public.bump_game(p_game);
end;
$$;

create or replace function public.publish_game(p_game uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at   timestamptz := now();
  v_snap jsonb;
begin
  perform public.lock_game_for_member(p_game);

  if not public.is_game_drawn(p_game) then
    raise exception 'not_drawn';
  end if;

  with att as (
    -- 팀 안 순번으로 key를 만든다(side_order가 겹치거나 비어도 유일하도록 row_number)
    select a.id, a.name_snapshot as name, s.label as side,
           row_number() over (partition by s.label order by a.side_order nulls last, a.created_at, a.id) as rn
      from public.attendees a
      join public.sides s on s.id = a.side_id
     where a.game_id = p_game and a.excluded_at is null
  ), k as (
    select att.*, att.side || att.rn as key from att
  )
  select jsonb_build_object(
    'game', (
      select jsonb_build_object(
        'starts_at', g.starts_at, 'venue', g.venue, 'sport', g.sport, 'period_mode', g.period_mode,
        'format', g.format, 'team_count', g.team_count, 'quarter_minutes', g.quarter_minutes
      ) from public.games g where g.id = p_game
    ),
    'attendees', coalesce((
      select jsonb_agg(jsonb_build_object('key', k.key, 'name', k.name, 'side', k.side) order by k.side, k.rn)
        from k
    ), '[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'order', m.order_index, 'home', h.label, 'away', w.label,
               'slots', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'key', k.key, 'role', p.role, 'pos', p.position_label, 'x', p.x, 'd', p.d
                        ) order by k.side, k.rn)
                   from public.placements p
                   join k on k.id = p.attendee_id
                  where p.match_id = m.id
               ), '[]'::jsonb)
             ) order by m.order_index)
        from public.matches m
        join public.sides h on h.id = m.home_side_id
        join public.sides w on w.id = m.away_side_id
       where m.game_id = p_game
    ), '[]'::jsonb)
  ) into v_snap;

  update public.games
     set published_snapshot = v_snap,
         published_rev = draft_rev,
         status = 'published',
         published_at = v_at
   where id = p_game;

  return v_at;
end;
$$;

-- 내부 헬퍼는 직접 부르지 못한다(다른 함수 안에서만 쓴다)
revoke execute on function public.is_game_drawn(uuid) from public, anon, authenticated;

-- ───────────────────────── RPC: reorder_matches (§9.6) ─────────────────────────
-- 대진(쿼터) 순서를 바꾼다. p_match_ids는 이 경기 쿼터 id의 순열이어야 한다(아니면 invalid_order).
-- 배치는 match_id에 붙어 있어 대진과 함께 움직인다. 라인업 화면 작업이라 추첨 뒤에도 된다.
create function public.reorder_matches(p_game uuid, p_match_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.lock_game_for_member(p_game);

  -- 순열 검사: 개수가 같고, null·중복이 없고, 모두 이 경기 쿼터다
  if p_match_ids is null
     or cardinality(p_match_ids) = 0
     or array_position(p_match_ids, null) is not null
     or cardinality(p_match_ids) <> (select count(distinct x) from unnest(p_match_ids) x)
     or cardinality(p_match_ids) <> (select count(*) from public.matches m where m.game_id = p_game)
     or exists (
       select 1 from unnest(p_match_ids) x
        where not exists (select 1 from public.matches m where m.id = x and m.game_id = p_game)
     ) then
    raise exception 'invalid_order';
  end if;

  -- 순서가 그대로면 아무것도 바꾸지 않는다(게시 안 된 변경으로 세지 않는다)
  if not exists (
    select 1 from public.matches m
      join unnest(p_match_ids) with ordinality as o(id, idx) on o.id = m.id
     where m.order_index <> o.idx - 1
  ) then
    return;
  end if;

  -- matches_game_order_key는 지연 가능(문장 끝에 검사)이라 한 번의 update로 서로 바꿀 수 있다
  update public.matches m
     set order_index = o.idx - 1,
         version = m.version + 1
    from unnest(p_match_ids) with ordinality as o(id, idx)
   where m.id = o.id and m.game_id = p_game;

  perform public.bump_game(p_game);
end;
$$;

revoke execute on function public.reorder_matches(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_matches(uuid, uuid[]) to authenticated;
