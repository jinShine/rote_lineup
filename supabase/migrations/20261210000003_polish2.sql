-- 화면 다듬기 2차
--   * apply_draw(다시 추첨): 제외된 참석자의 side_id·side_order를 지우지 않는다(exclude_attendee처럼 기록용으로 남긴다).
--     제외된 참석자는 여전히 배정·배치·게시본에 들어가지 않는다. 본문은 20261210000002_plan3.sql의 최신 apply_draw
--     (쿼터 version 올리기 포함)에서 이 부분만 바꿨다.

-- ───────────────────────── RPC: apply_draw (제외자 팀 유지) ─────────────────────────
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
    -- 제외된 참석자의 팀(side_id·side_order)은 기록용으로 그대로 둔다. 배정(p_assign)에는 들어올 수 없고
    -- 아래에서 배치를 새로 넣을 때도 빠지므로 경기장·게시본에는 나오지 않는다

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
