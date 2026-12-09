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

-- ───────────────────────── RPC: exclude_attendee (§9.2) ─────────────────────────
-- 추첨 뒤 선수 제외(현장에서 다치거나 먼저 간 사람). 추첨 전에는 [빼기](remove_attendee)를 쓴다: not_drawn.
--   * excluded_at만 채우고 side_id·side_order·bundle_no는 기록용으로 남긴다. 제외자의 배치는 모든 쿼터에서 지운다.
--   * p_fills = [{match_id, attendee_id | null}]: 제외자가 필드였던 쿼터의 빈자리(pos, x, d)를
--     같은 팀·그 쿼터 벤치 선수로 채운다. attendee_id가 null이면 비워둔다. p_fills가 null이면 채우지 않는다.
--   * 이 경기 쿼터가 아니거나, 제외자가 그 쿼터 필드가 아니었거나, 같은 쿼터가 두 번이거나,
--     채울 사람이 같은 팀·그 쿼터 벤치(제외되지 않은)가 아니면 invalid_fill.
--   * 경기는 참석자 행에서 찾는다(클라이언트가 보낸 경기 id를 믿지 않는다).
-- 오류: not_authenticated, not_found, not_member, already_excluded, not_drawn, invalid_fill
create function public.exclude_attendee(p_attendee uuid, p_fills jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game     uuid;
  v_side     uuid;
  v_excluded timestamptz;
  v_entry    jsonb;
  v_mid      uuid;
  v_aid      uuid;
  v_mids     uuid[] := '{}';
  v_aids     uuid[] := '{}';
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select a.game_id into v_game from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  -- 잠금 뒤 다시 읽는다(그 사이 다른 사람이 제외했거나 추첨을 바꿨을 수 있다)
  select a.side_id, a.excluded_at into v_side, v_excluded from public.attendees a where a.id = p_attendee;
  if v_excluded is not null then
    raise exception 'already_excluded';
  end if;
  if v_side is null or not public.is_game_drawn(v_game) then
    raise exception 'not_drawn';
  end if;

  -- ── fills 검사(쓰기는 모든 검사 뒤에) ──
  if p_fills is not null and jsonb_typeof(p_fills) <> 'null' then
    if jsonb_typeof(p_fills) <> 'array' then
      raise exception 'invalid_fill';
    end if;
    for v_entry in select e from jsonb_array_elements(p_fills) as e loop
      if jsonb_typeof(v_entry) <> 'object' then
        raise exception 'invalid_fill';
      end if;
      begin
        v_mid := (v_entry ->> 'match_id')::uuid;
        v_aid := (v_entry ->> 'attendee_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid_fill';
      end;
      -- 없는 쿼터 id, 같은 쿼터 두 번
      if v_mid is null or v_mid = any (v_mids) then
        raise exception 'invalid_fill';
      end if;
      -- 이 경기 쿼터이고 제외자가 그 쿼터 필드였어야 한다
      if not exists (
        select 1 from public.placements p
          join public.matches m on m.id = p.match_id
         where p.match_id = v_mid and m.game_id = v_game
           and p.attendee_id = p_attendee and p.role = 'field'
      ) then
        raise exception 'invalid_fill';
      end if;
      -- 채울 사람: 이 경기·같은 팀의 제외되지 않은 참석자이고 그 쿼터 벤치
      if v_aid is not null and not exists (
        select 1 from public.placements p
          join public.attendees t on t.id = p.attendee_id
         where p.match_id = v_mid and p.attendee_id = v_aid and p.role = 'bench'
           and t.game_id = v_game and t.excluded_at is null and t.side_id = v_side
      ) then
        raise exception 'invalid_fill';
      end if;
      v_mids := v_mids || v_mid;
      v_aids := v_aids || v_aid;
    end loop;
  end if;

  -- ── 쓰기 ──
  -- 관련 쿼터(제외자가 있던 쿼터) version + 1
  update public.matches m
     set version = m.version + 1
   where m.game_id = v_game
     and exists (select 1 from public.placements p where p.match_id = m.id and p.attendee_id = p_attendee);

  -- 벤치 선수를 제외자의 필드 자리로 올린다
  update public.placements p
     set role = 'field', position_label = src.position_label, x = src.x, d = src.d
    from unnest(v_mids, v_aids) as f(mid, aid)
    join public.placements src on src.match_id = f.mid and src.attendee_id = p_attendee
   where f.aid is not null and p.match_id = f.mid and p.attendee_id = f.aid;

  delete from public.placements p where p.attendee_id = p_attendee;
  update public.attendees a set excluded_at = now() where a.id = p_attendee;

  perform public.bump_game(v_game);
end;
$$;

revoke execute on function public.exclude_attendee(uuid, jsonb) from public, anon;
grant execute on function public.exclude_attendee(uuid, jsonb) to authenticated;

-- ───────────────────────── RPC: clear_draw (갱신) ─────────────────────────
-- 추첨 뒤 제외한 사람도 다시 참석자로 돌려놓는다(제외 취소는 따로 없다: 다시 넣으려면 추첨 되돌리기).
-- 돌아온 사람은 참석자 화면에서 [빼기]로 뺄 수 있다. 묶음 번호는 그대로다
create or replace function public.clear_draw(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.lock_game_for_member(p_game);

  delete from public.placements p
   using public.matches m
   where m.id = p.match_id and m.game_id = p_game;
  update public.attendees t
     set side_id = null, side_order = null, excluded_at = null
   where t.game_id = p_game;

  perform public.bump_game(p_game);
end;
$$;


-- ───────────────────────── 게시 즉시 반영 (§9.7) ─────────────────────────
-- 보기 링크는 공개 Realtime broadcast(game:{share_token})로 "게시됨" 신호({rev})만 받고, get_shared_game으로 다시 읽는다.
--   * publish_game(갱신): 스냅샷 game에 published_by_name(게시한 멤버의 team_members.display_name)을 넣는다.
--     배너 "(박서진님)"용이다. user id·이메일은 담지 않는다.
--   * get_shared_game(갱신): 게시 리비전 rev(published_rev)를 함께 돌려준다. 보기 화면은 이 값보다 크지 않은 신호를 무시한다.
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
        'format', g.format, 'team_count', g.team_count, 'quarter_minutes', g.quarter_minutes,
        -- 게시한 멤버의 표시 이름(없으면 null). 이름 외 식별자는 담지 않는다
        'published_by_name', (
          select tm.display_name from public.team_members tm
           where tm.team_id = g.team_id and tm.user_id = auth.uid()
        )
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

create or replace function public.get_shared_game(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_closed boolean;
  v_snap   jsonb;
  v_at     timestamptz;
  v_rev    int;
  v_team   text;
begin
  select g.share_closed, g.published_snapshot, g.published_at, g.published_rev, t.name
    into v_closed, v_snap, v_at, v_rev, v_team
    from public.games g
    join public.teams t on t.id = g.team_id
   where g.share_token = p_token;
  if not found then
    return null;
  end if;
  if v_closed then
    return jsonb_build_object('closed', true);
  end if;
  if v_snap is null then
    return jsonb_build_object('unpublished', true);
  end if;
  return jsonb_build_object('team_name', v_team, 'published_at', v_at, 'rev', v_rev, 'snapshot', v_snap);
end;
$$;


-- ═════════════════════════ 동시 수정 충돌: 낙관적 잠금 (§9.10) ═════════════════════════
-- 두 멤버가 같은 라인업을 고칠 때 말없이 덮어쓰지 않는다.
--   * save_slots(p_match, p_slots, p_version): 그 쿼터 matches.version이 p_version과 다르면 stale.
--     성공하면 쿼터 version + 1, 새 version을 돌려준다.
--   * add_match · delete_match · reorder_matches · exclude_attendee: games.version이 p_game_version과 다르면 stale.
--     성공하면 games.version + 1. reorder_matches는 순서가 그대로면 올리지 않는다(새 version을 돌려준다).
--     exclude_attendee는 version을 올린 쿼터 id를 돌려준다(클라이언트가 그 쿼터 version을 따라 올린다).
--   * version 검사는 경기 잠금(lock_game_for_member) 뒤, 다른 검사·쓰기 전에 한다.
--   * bump_game은 호출자의 모임 표시 이름을 games.last_editor_name에 남긴다("방금 박서진님이 바꿨어요").
--     참석·추첨 화면은 version을 검사하지 않는다(마지막 저장 우선).
-- 오류(추가): stale

alter table public.games add column last_editor_name text;

create or replace function public.bump_game(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.games g
     set draft_rev = g.draft_rev + 1,
         last_editor_name = (
           select tm.display_name from public.team_members tm
            where tm.team_id = g.team_id and tm.user_id = auth.uid()
         )
   where g.id = p_game;
end;
$$;

-- 내부 헬퍼: 경기 잠금 뒤 games.version을 검사하고 + 1 한다. 다르면 stale
create function public.take_game_version(p_game uuid, p_version int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version int;
begin
  update public.games g
     set version = g.version + 1
   where g.id = p_game and g.version = p_version
  returning g.version into v_version;
  if v_version is null then
    raise exception 'stale';
  end if;
  return v_version;
end;
$$;

revoke execute on function public.take_game_version(uuid, int) from public, anon, authenticated;

-- ───────────────────────── RPC: save_slots (쿼터 version) ─────────────────────────
drop function public.save_slots(uuid, jsonb);

create function public.save_slots(p_match uuid, p_slots jsonb, p_version int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game    uuid;
  v_home    uuid;
  v_away    uuid;
  v_version int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  -- 잠근 뒤 다시 읽는다(기다리는 동안 다른 사람이 지웠거나 바꿨을 수 있다)
  select m.home_side_id, m.away_side_id, m.version into v_home, v_away, v_version
    from public.matches m where m.id = p_match;
  if v_home is null then
    raise exception 'not_found';
  end if;
  if p_version is null or v_version <> p_version then
    raise exception 'stale';
  end if;

  if jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception 'invalid_slot';
  end if;
  if jsonb_array_length(p_slots) = 0 then
    raise exception 'invalid_slot';
  end if;

  insert into public.placements as p (match_id, side_id, attendee_id, role, position_label, x, d)
  select p_match, s.o_side, s.o_aid, s.o_role, s.o_pos, s.o_x, s.o_d
    from public.parse_slots(v_game, v_home, v_away, p_slots) as s
  on conflict (match_id, attendee_id) do update
     set side_id = excluded.side_id,
         role = excluded.role,
         position_label = excluded.position_label,
         x = excluded.x,
         d = excluded.d;

  update public.matches m set version = m.version + 1 where m.id = p_match
  returning m.version into v_version;

  perform public.bump_game(v_game);
  return v_version;
end;
$$;

revoke execute on function public.save_slots(uuid, jsonb, int) from public, anon;
grant execute on function public.save_slots(uuid, jsonb, int) to authenticated;

-- ───────────────────────── RPC: add_match (games.version) ─────────────────────────
drop function public.add_match(uuid, text, text, jsonb);

create function public.add_match(p_game uuid, p_home text, p_away text, p_slots jsonb, p_game_version int)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_home  uuid;
  v_away  uuid;
  v_match uuid;
  v_n     int;
begin
  perform public.lock_game_for_member(p_game);
  perform public.take_game_version(p_game, p_game_version);

  if (select count(*) from public.matches m where m.game_id = p_game) >= 30 then
    raise exception 'too_many_matches';
  end if;

  select s.id into v_home from public.sides s where s.game_id = p_game and s.label = p_home;
  select s.id into v_away from public.sides s where s.game_id = p_game and s.label = p_away;
  if v_home is null or v_away is null or v_home = v_away then
    raise exception 'invalid_pairs';
  end if;

  insert into public.matches (game_id, order_index, home_side_id, away_side_id)
  values (
    p_game,
    coalesce((select max(m.order_index) + 1 from public.matches m where m.game_id = p_game), 0),
    v_home,
    v_away
  )
  returning id into v_match;

  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
  select v_match, s.o_side, s.o_aid, s.o_role, s.o_pos, s.o_x, s.o_d
    from public.parse_slots(p_game, v_home, v_away, p_slots) as s;
  get diagnostics v_n = row_count;

  -- parse_slots가 중복·다른 팀을 막았으므로 개수만 맞으면 전원이다. 실패하면 쿼터 추가도 함께 취소된다
  if v_n <> (
    select count(*) from public.attendees t
     where t.game_id = p_game and t.excluded_at is null and t.side_id in (v_home, v_away)
  ) then
    raise exception 'invalid_slot';
  end if;

  perform public.bump_game(p_game);
  return v_match;
end;
$$;

revoke execute on function public.add_match(uuid, text, text, jsonb, int) from public, anon;
grant execute on function public.add_match(uuid, text, text, jsonb, int) to authenticated;

-- ───────────────────────── RPC: delete_match (games.version) ─────────────────────────
drop function public.delete_match(uuid);

create function public.delete_match(p_match uuid, p_game_version int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game  uuid;
  v_order int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  perform public.take_game_version(v_game, p_game_version);

  -- 잠근 뒤 다시 읽는다(기다리는 동안 다른 사람이 먼저 지웠을 수 있다)
  select m.order_index into v_order from public.matches m where m.id = p_match;
  if v_order is null then
    raise exception 'not_found';
  end if;
  if (select count(*) from public.matches m where m.game_id = v_game) <= 1 then
    raise exception 'last_match';
  end if;

  delete from public.matches m where m.id = p_match;
  -- matches_game_order_key는 지연 가능(문장 끝에 검사)이라 한 번의 update로 당길 수 있다
  update public.matches m
     set order_index = m.order_index - 1
   where m.game_id = v_game and m.order_index > v_order;

  perform public.bump_game(v_game);
end;
$$;

revoke execute on function public.delete_match(uuid, int) from public, anon;
grant execute on function public.delete_match(uuid, int) to authenticated;

-- ───────────────────────── RPC: reorder_matches (games.version) ─────────────────────────
-- 새 games.version을 돌려준다(순서가 그대로면 올리지 않은 지금 값)
drop function public.reorder_matches(uuid, uuid[]);

create function public.reorder_matches(p_game uuid, p_match_ids uuid[], p_game_version int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version int;
begin
  perform public.lock_game_for_member(p_game);

  select g.version into v_version from public.games g where g.id = p_game;
  if p_game_version is null or v_version <> p_game_version then
    raise exception 'stale';
  end if;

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
    return v_version;
  end if;

  -- matches_game_order_key는 지연 가능(문장 끝에 검사)이라 한 번의 update로 서로 바꿀 수 있다
  update public.matches m
     set order_index = o.idx - 1,
         version = m.version + 1
    from unnest(p_match_ids) with ordinality as o(id, idx)
   where m.id = o.id and m.game_id = p_game;

  v_version := public.take_game_version(p_game, p_game_version);
  perform public.bump_game(p_game);
  return v_version;
end;
$$;

revoke execute on function public.reorder_matches(uuid, uuid[], int) from public, anon;
grant execute on function public.reorder_matches(uuid, uuid[], int) to authenticated;

-- ───────────────────────── RPC: exclude_attendee (games.version) ─────────────────────────
-- version을 올린 쿼터(제외자가 있던 쿼터) id를 돌려준다
drop function public.exclude_attendee(uuid, jsonb);

create function public.exclude_attendee(p_attendee uuid, p_fills jsonb, p_game_version int)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game     uuid;
  v_side     uuid;
  v_excluded timestamptz;
  v_entry    jsonb;
  v_mid      uuid;
  v_aid      uuid;
  v_mids     uuid[] := '{}';
  v_aids     uuid[] := '{}';
  v_bumped   uuid[];
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select a.game_id into v_game from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  perform public.take_game_version(v_game, p_game_version);

  -- 잠금 뒤 다시 읽는다(그 사이 다른 사람이 제외했거나 추첨을 바꿨을 수 있다)
  select a.side_id, a.excluded_at into v_side, v_excluded from public.attendees a where a.id = p_attendee;
  if v_excluded is not null then
    raise exception 'already_excluded';
  end if;
  if v_side is null or not public.is_game_drawn(v_game) then
    raise exception 'not_drawn';
  end if;

  -- ── fills 검사(쓰기는 모든 검사 뒤에) ──
  if p_fills is not null and jsonb_typeof(p_fills) <> 'null' then
    if jsonb_typeof(p_fills) <> 'array' then
      raise exception 'invalid_fill';
    end if;
    for v_entry in select e from jsonb_array_elements(p_fills) as e loop
      if jsonb_typeof(v_entry) <> 'object' then
        raise exception 'invalid_fill';
      end if;
      begin
        v_mid := (v_entry ->> 'match_id')::uuid;
        v_aid := (v_entry ->> 'attendee_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid_fill';
      end;
      -- 없는 쿼터 id, 같은 쿼터 두 번
      if v_mid is null or v_mid = any (v_mids) then
        raise exception 'invalid_fill';
      end if;
      -- 이 경기 쿼터이고 제외자가 그 쿼터 필드였어야 한다
      if not exists (
        select 1 from public.placements p
          join public.matches m on m.id = p.match_id
         where p.match_id = v_mid and m.game_id = v_game
           and p.attendee_id = p_attendee and p.role = 'field'
      ) then
        raise exception 'invalid_fill';
      end if;
      -- 채울 사람: 이 경기·같은 팀의 제외되지 않은 참석자이고 그 쿼터 벤치
      if v_aid is not null and not exists (
        select 1 from public.placements p
          join public.attendees t on t.id = p.attendee_id
         where p.match_id = v_mid and p.attendee_id = v_aid and p.role = 'bench'
           and t.game_id = v_game and t.excluded_at is null and t.side_id = v_side
      ) then
        raise exception 'invalid_fill';
      end if;
      v_mids := v_mids || v_mid;
      v_aids := v_aids || v_aid;
    end loop;
  end if;

  -- ── 쓰기 ──
  -- 관련 쿼터(제외자가 있던 쿼터) version + 1
  with bumped as (
    update public.matches m
       set version = m.version + 1
     where m.game_id = v_game
       and exists (select 1 from public.placements p where p.match_id = m.id and p.attendee_id = p_attendee)
    returning m.id
  )
  select coalesce(array_agg(b.id), '{}') into v_bumped from bumped b;

  -- 벤치 선수를 제외자의 필드 자리로 올린다
  update public.placements p
     set role = 'field', position_label = src.position_label, x = src.x, d = src.d
    from unnest(v_mids, v_aids) as f(mid, aid)
    join public.placements src on src.match_id = f.mid and src.attendee_id = p_attendee
   where f.aid is not null and p.match_id = f.mid and p.attendee_id = f.aid;

  delete from public.placements p where p.attendee_id = p_attendee;
  update public.attendees a set excluded_at = now() where a.id = p_attendee;

  perform public.bump_game(v_game);
  return v_bumped;
end;
$$;

revoke execute on function public.exclude_attendee(uuid, jsonb, int) from public, anon;
grant execute on function public.exclude_attendee(uuid, jsonb, int) to authenticated;


-- ═════════════════════════ 저장 큐: 같은 저장은 한 번만 (§9.10) ═════════════════════════
-- 현장에서 연결이 끊겨도 라인업 저장을 잃지 않도록 클라이언트가 저장(save_slots)을 큐(IndexedDB)에 두고 다시 보낸다.
-- 첫 시도가 서버에 반영됐는데 응답만 잃었을 수 있으므로 작업마다 client_op_id를 붙여 두 번 반영하지 않는다.
--   * save_slots(p_match, p_slots, p_version, p_client_op_id): 이 경기에서 이미 반영된 client_op_id면
--     아무것도 하지 않고 그 작업이 만든 쿼터 version을 돌려준다(성공). 지금 version이 아니라 그 작업의 version이라,
--     그사이 다른 사람이 고쳤으면 내 다음 저장이 stale로 제대로 알린다.
--   * 검사 순서: 경기 잠금(멤버 확인) → client_op_id → version(stale) → 쓰기. 재전송이 stale이 되지 않는다.
--   * 처음 보는 client_op_id는 쓰기와 같은 트랜잭션에서 기록한다(stale 등으로 실패하면 기록도 없다).
--     null이면 기록하지 않는다(이전 배치 복사는 큐를 거치지 않는다).
--   * 다른 쿼터(다른 경기 포함)에서 쓴 client_op_id면 invalid_input.
-- 보관: 경기를 지우면 함께 지워진다. 따로 정리하지 않는다(저장 한 번에 한 행. 필요해지면 오래된 행을 지우는 작업을 둔다).
-- 오류(추가): invalid_input

create table public.client_ops (
  client_op_id uuid primary key,
  game_id      uuid not null references public.games on delete cascade,
  match_id     uuid not null references public.matches on delete cascade,
  -- 그 작업이 만든 쿼터 version(재전송에 돌려준다)
  version      int not null,
  created_at   timestamptz not null default now()
);

create index client_ops_game_idx on public.client_ops (game_id);

-- 정책·권한 없음: save_slots(security definer)로만 쓴다
revoke all on public.client_ops from public, anon, authenticated;
alter table public.client_ops enable row level security;

drop function public.save_slots(uuid, jsonb, int);

create function public.save_slots(p_match uuid, p_slots jsonb, p_version int, p_client_op_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game    uuid;
  v_home    uuid;
  v_away    uuid;
  v_version int;
  v_op_match uuid;
  v_op_ver   int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  -- 이미 반영된 작업(응답을 잃은 재전송)은 version 검사 전에 성공으로 돌려준다
  if p_client_op_id is not null then
    select o.match_id, o.version into v_op_match, v_op_ver
      from public.client_ops o where o.client_op_id = p_client_op_id;
    if v_op_match is not null then
      if v_op_match <> p_match then
        raise exception 'invalid_input';
      end if;
      return v_op_ver;
    end if;
  end if;

  -- 잠근 뒤 다시 읽는다(기다리는 동안 다른 사람이 지웠거나 바꿨을 수 있다)
  select m.home_side_id, m.away_side_id, m.version into v_home, v_away, v_version
    from public.matches m where m.id = p_match;
  if v_home is null then
    raise exception 'not_found';
  end if;
  if p_version is null or v_version <> p_version then
    raise exception 'stale';
  end if;

  if jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception 'invalid_slot';
  end if;
  if jsonb_array_length(p_slots) = 0 then
    raise exception 'invalid_slot';
  end if;

  insert into public.placements as p (match_id, side_id, attendee_id, role, position_label, x, d)
  select p_match, s.o_side, s.o_aid, s.o_role, s.o_pos, s.o_x, s.o_d
    from public.parse_slots(v_game, v_home, v_away, p_slots) as s
  on conflict (match_id, attendee_id) do update
     set side_id = excluded.side_id,
         role = excluded.role,
         position_label = excluded.position_label,
         x = excluded.x,
         d = excluded.d;

  update public.matches m set version = m.version + 1 where m.id = p_match
  returning m.version into v_version;

  if p_client_op_id is not null then
    insert into public.client_ops (client_op_id, game_id, match_id, version)
      values (p_client_op_id, v_game, p_match, v_version);
  end if;

  perform public.bump_game(v_game);
  return v_version;
end;
$$;

revoke execute on function public.save_slots(uuid, jsonb, int, uuid) from public, anon;
grant execute on function public.save_slots(uuid, jsonb, int, uuid) to authenticated;


-- ═════════════════════════ 최종 리뷰 수정 ═════════════════════════
-- 쿼터 배치를 통째로 바꾸는 작업(다시 추첨·추첨 되돌리기·인원 변경 재배치)은 그 경기 모든 쿼터 version을 올린다.
-- 살아 있던 화면이나 며칠 뒤 다시 보낸 저장 큐가 옛 version으로 보내면 stale이 되어, 옛 배치가 새 추첨에 섞이지 않는다.
--   * save_slots: 저장 뒤 한 팀 필드 선수가 경기 인원(format)보다 많으면 invalid_slot.
--   * exclude_attendee: 마지막 남은(제외되지 않은 추첨된) 참석자는 제외하지 않는다. last_attendee.
-- 오류(추가): last_attendee

-- 내부 헬퍼: 경기의 모든 쿼터 version + 1(호출자가 경기를 잠근 뒤 부른다)
create function public.bump_match_versions(p_game uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.matches m set version = m.version + 1 where m.game_id = p_game;
$$;

revoke execute on function public.bump_match_versions(uuid) from public, anon, authenticated;

-- ───────────────────────── RPC: apply_draw (쿼터 version) ─────────────────────────
create or replace function public.apply_draw(p_game uuid, p_assign jsonb, p_slots jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aid   uuid[];
  v_lbl   text[];
  v_ord   int[];
  v_mid   uuid[];
  v_said  uuid[];
  v_role  text[];
  v_pos   text[];
  v_x     real[];
  v_d     real[];
begin
  perform public.lock_game_for_member(p_game);

  -- OR은 평가 순서가 보장되지 않으므로 배열 여부를 먼저 따로 검사한다
  if jsonb_typeof(p_assign) is distinct from 'array' then
    raise exception 'invalid_draw';
  end if;
  if jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception 'invalid_draw';
  end if;

  begin
    -- 파싱. uuid·숫자 형식이 틀리면 아래 exception 절에서 invalid_draw로 바꾼다
    select coalesce(array_agg((e ->> 'attendee_id')::uuid order by o), '{}'),
           coalesce(array_agg(e ->> 'label' order by o), '{}'),
           coalesce(array_agg((e ->> 'order')::int order by o), '{}')
      into v_aid, v_lbl, v_ord
      from jsonb_array_elements(p_assign) with ordinality as x(e, o);

    select coalesce(array_agg((e ->> 'match_id')::uuid order by o), '{}'),
           coalesce(array_agg((e ->> 'attendee_id')::uuid order by o), '{}'),
           coalesce(array_agg(e ->> 'role' order by o), '{}'),
           coalesce(array_agg(e ->> 'pos' order by o), '{}'),
           coalesce(array_agg((e ->> 'x')::real order by o), '{}'),
           coalesce(array_agg((e ->> 'd')::real order by o), '{}')
      into v_mid, v_said, v_role, v_pos, v_x, v_d
      from jsonb_array_elements(p_slots) with ordinality as x(e, o);

    -- p_assign: 빈 값, 중복, 다른 경기·제외된 참석자, 없는 라벨
    if exists (
      select 1 from unnest(v_aid, v_lbl, v_ord) as a(aid, lbl, ord)
       where a.aid is null or a.lbl is null or a.ord is null or a.ord < 0
          or not exists (
            select 1 from public.attendees t
             where t.id = a.aid and t.game_id = p_game and t.excluded_at is null
          )
          or not exists (select 1 from public.sides s where s.game_id = p_game and s.label = a.lbl)
    ) then
      raise exception 'invalid_draw';
    end if;
    -- 전원을 정확히 한 번씩: 중복이 없고 개수가 참석자 수와 같다
    if (select count(distinct aid) from unnest(v_aid) as aid) <> cardinality(v_aid)
       or cardinality(v_aid) <> (
         select count(*) from public.attendees t where t.game_id = p_game and t.excluded_at is null
       ) then
      raise exception 'invalid_draw';
    end if;

    -- p_slots: 빈 값·잘못된 role, 다른 경기 쿼터, 그 쿼터 두 팀이 아닌 선수
    if exists (
      select 1 from unnest(v_mid, v_said, v_role) as sl(mid, aid, role)
       where sl.mid is null or sl.aid is null or sl.role is null or sl.role not in ('field', 'bench')
          or not exists (
            select 1
              from public.matches m
              join unnest(v_aid, v_lbl) as a(aid, lbl) on a.aid = sl.aid
              join public.sides s on s.game_id = p_game and s.label = a.lbl
             where m.id = sl.mid and m.game_id = p_game
               and s.id in (m.home_side_id, m.away_side_id)
          )
    ) then
      raise exception 'invalid_draw';
    end if;
    -- 같은 쿼터·선수 중복 금지
    if (select count(*) from (select distinct mid, aid from unnest(v_mid, v_said) as sl(mid, aid)) d) <> cardinality(v_mid) then
      raise exception 'invalid_draw';
    end if;
    -- 쿼터마다 두 팀 선수 전원이 있어야 한다(위 검사와 합쳐 정확히 한 번씩)
    if exists (
      select 1
        from public.matches m
       where m.game_id = p_game
         and (select count(*) from unnest(v_mid) as mid where mid = m.id) <> (
           select count(*)
             from unnest(v_aid, v_lbl) as a(aid, lbl)
             join public.sides s on s.game_id = p_game and s.label = a.lbl
            where s.id in (m.home_side_id, m.away_side_id)
         )
    ) then
      raise exception 'invalid_draw';
    end if;

    -- 쓰기: 팀 배정 → 기존 배치 삭제 → 새 배치
    update public.attendees t
       set side_id = s.id, side_order = a.ord
      from unnest(v_aid, v_lbl, v_ord) as a(aid, lbl, ord)
      join public.sides s on s.game_id = p_game and s.label = a.lbl
     where t.id = a.aid;
    update public.attendees t
       set side_id = null, side_order = null
     where t.game_id = p_game and t.excluded_at is not null;

    delete from public.placements p
     using public.matches m
     where m.id = p.match_id and m.game_id = p_game;

    insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select sl.mid, t.side_id, sl.aid, sl.role, nullif(sl.pos, ''), sl.x, sl.d
      from unnest(v_mid, v_said, v_role, v_pos, v_x, v_d) as sl(mid, aid, role, pos, x, d)
      join public.attendees t on t.id = sl.aid;
  exception
    when invalid_text_representation or numeric_value_out_of_range or check_violation
      or not_null_violation or string_data_right_truncation then
      raise exception 'invalid_draw';
  end;

  -- 새 추첨이다: 옛 배치를 바탕으로 한 저장은 stale로 받는다
  perform public.bump_match_versions(p_game);
  perform public.bump_game(p_game);
end;
$$;

-- ───────────────────────── RPC: clear_draw (쿼터 version) ─────────────────────────
create or replace function public.clear_draw(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.lock_game_for_member(p_game);

  delete from public.placements p
   using public.matches m
   where m.id = p.match_id and m.game_id = p_game;
  update public.attendees t
     set side_id = null, side_order = null, excluded_at = null
   where t.game_id = p_game;

  -- 배치가 모두 사라졌다: 옛 배치를 바탕으로 한 저장은 stale로 받는다
  perform public.bump_match_versions(p_game);
  perform public.bump_game(p_game);
end;
$$;

-- ───────────────────────── RPC: update_game_settings (재배치하면 쿼터 version) ─────────────────────────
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
    -- 모든 쿼터를 새 인원으로 다시 배치했다: 옛 인원으로 만든 저장은 stale로 받는다
    perform public.bump_match_versions(p_game);
  end if;

  perform public.bump_game(p_game);
end;
$$;

-- ───────────────────────── RPC: save_slots (필드 인원) ─────────────────────────
create or replace function public.save_slots(p_match uuid, p_slots jsonb, p_version int, p_client_op_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game    uuid;
  v_home    uuid;
  v_away    uuid;
  v_version int;
  v_op_match uuid;
  v_op_ver   int;
  v_format   int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  -- 이미 반영된 작업(응답을 잃은 재전송)은 version 검사 전에 성공으로 돌려준다
  if p_client_op_id is not null then
    select o.match_id, o.version into v_op_match, v_op_ver
      from public.client_ops o where o.client_op_id = p_client_op_id;
    if v_op_match is not null then
      if v_op_match <> p_match then
        raise exception 'invalid_input';
      end if;
      return v_op_ver;
    end if;
  end if;

  -- 잠근 뒤 다시 읽는다(기다리는 동안 다른 사람이 지웠거나 바꿨을 수 있다)
  select m.home_side_id, m.away_side_id, m.version into v_home, v_away, v_version
    from public.matches m where m.id = p_match;
  if v_home is null then
    raise exception 'not_found';
  end if;
  if p_version is null or v_version <> p_version then
    raise exception 'stale';
  end if;

  if jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception 'invalid_slot';
  end if;
  if jsonb_array_length(p_slots) = 0 then
    raise exception 'invalid_slot';
  end if;

  insert into public.placements as p (match_id, side_id, attendee_id, role, position_label, x, d)
  select p_match, s.o_side, s.o_aid, s.o_role, s.o_pos, s.o_x, s.o_d
    from public.parse_slots(v_game, v_home, v_away, p_slots) as s
  on conflict (match_id, attendee_id) do update
     set side_id = excluded.side_id,
         role = excluded.role,
         position_label = excluded.position_label,
         x = excluded.x,
         d = excluded.d;

  -- 한 팀 필드 선수는 경기 인원 이하(옛 화면의 행이 섞여 필드가 넘치는 것을 막는다). 넘치면 위 쓰기도 함께 취소된다.
  -- 제외된 참석자의 남은 행(제외 기능 이전 데이터 등)은 화면·게시본에 나오지 않으므로 세지 않는다
  select g.format into v_format from public.games g where g.id = v_game;
  if exists (
    select 1 from public.placements p
      join public.attendees t on t.id = p.attendee_id
     where p.match_id = p_match and p.role = 'field' and t.excluded_at is null
     group by p.side_id having count(*) > v_format
  ) then
    raise exception 'invalid_slot';
  end if;

  update public.matches m set version = m.version + 1 where m.id = p_match
  returning m.version into v_version;

  if p_client_op_id is not null then
    insert into public.client_ops (client_op_id, game_id, match_id, version)
      values (p_client_op_id, v_game, p_match, v_version);
  end if;

  perform public.bump_game(v_game);
  return v_version;
end;
$$;

-- ───────────────────────── RPC: exclude_attendee (마지막 참석자) ─────────────────────────
create or replace function public.exclude_attendee(p_attendee uuid, p_fills jsonb, p_game_version int)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game     uuid;
  v_side     uuid;
  v_excluded timestamptz;
  v_entry    jsonb;
  v_mid      uuid;
  v_aid      uuid;
  v_mids     uuid[] := '{}';
  v_aids     uuid[] := '{}';
  v_bumped   uuid[];
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select a.game_id into v_game from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  perform public.take_game_version(v_game, p_game_version);

  -- 잠금 뒤 다시 읽는다(그 사이 다른 사람이 제외했거나 추첨을 바꿨을 수 있다)
  select a.side_id, a.excluded_at into v_side, v_excluded from public.attendees a where a.id = p_attendee;
  if v_excluded is not null then
    raise exception 'already_excluded';
  end if;
  if v_side is null or not public.is_game_drawn(v_game) then
    raise exception 'not_drawn';
  end if;
  -- 마지막 남은 참석자는 제외하지 않는다(모두 빠지면 추첨되지 않은 경기가 되어 되돌릴 길이 없다)
  if not exists (
    select 1 from public.attendees a
     where a.game_id = v_game and a.id <> p_attendee and a.side_id is not null and a.excluded_at is null
  ) then
    raise exception 'last_attendee';
  end if;

  -- ── fills 검사(쓰기는 모든 검사 뒤에) ──
  if p_fills is not null and jsonb_typeof(p_fills) <> 'null' then
    if jsonb_typeof(p_fills) <> 'array' then
      raise exception 'invalid_fill';
    end if;
    for v_entry in select e from jsonb_array_elements(p_fills) as e loop
      if jsonb_typeof(v_entry) <> 'object' then
        raise exception 'invalid_fill';
      end if;
      begin
        v_mid := (v_entry ->> 'match_id')::uuid;
        v_aid := (v_entry ->> 'attendee_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid_fill';
      end;
      -- 없는 쿼터 id, 같은 쿼터 두 번
      if v_mid is null or v_mid = any (v_mids) then
        raise exception 'invalid_fill';
      end if;
      -- 이 경기 쿼터이고 제외자가 그 쿼터 필드였어야 한다
      if not exists (
        select 1 from public.placements p
          join public.matches m on m.id = p.match_id
         where p.match_id = v_mid and m.game_id = v_game
           and p.attendee_id = p_attendee and p.role = 'field'
      ) then
        raise exception 'invalid_fill';
      end if;
      -- 채울 사람: 이 경기·같은 팀의 제외되지 않은 참석자이고 그 쿼터 벤치
      if v_aid is not null and not exists (
        select 1 from public.placements p
          join public.attendees t on t.id = p.attendee_id
         where p.match_id = v_mid and p.attendee_id = v_aid and p.role = 'bench'
           and t.game_id = v_game and t.excluded_at is null and t.side_id = v_side
      ) then
        raise exception 'invalid_fill';
      end if;
      v_mids := v_mids || v_mid;
      v_aids := v_aids || v_aid;
    end loop;
  end if;

  -- ── 쓰기 ──
  -- 관련 쿼터(제외자가 있던 쿼터) version + 1
  with bumped as (
    update public.matches m
       set version = m.version + 1
     where m.game_id = v_game
       and exists (select 1 from public.placements p where p.match_id = m.id and p.attendee_id = p_attendee)
    returning m.id
  )
  select coalesce(array_agg(b.id), '{}') into v_bumped from bumped b;

  -- 벤치 선수를 제외자의 필드 자리로 올린다
  update public.placements p
     set role = 'field', position_label = src.position_label, x = src.x, d = src.d
    from unnest(v_mids, v_aids) as f(mid, aid)
    join public.placements src on src.match_id = f.mid and src.attendee_id = p_attendee
   where f.aid is not null and p.match_id = f.mid and p.attendee_id = f.aid;

  delete from public.placements p where p.attendee_id = p_attendee;
  update public.attendees a set excluded_at = now() where a.id = p_attendee;

  perform public.bump_game(v_game);
  return v_bumped;
end;
$$;
