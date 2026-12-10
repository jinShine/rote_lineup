-- Plan 4-A(득점): goals 테이블과 골 쓰기 RPC
--   * 골은 라인업 초안이 아니므로 bump_game(draft_rev) 대신 bump_score(score_rev)를 올린다.
--     게시 바가 골마다 "게시 안 된 변경"으로 세지 않게 하기 위해서다.
--   * add_goal은 client_op_id로 멱등이다(오프라인 큐 재전송). match version은 건드리지 않는다.
-- 오류(추가): invalid_side, invalid_scorer, has_goals

alter table public.games add column score_rev int not null default 0;

create table public.goals (
  id                   uuid primary key default gen_random_uuid(),
  game_id              uuid not null references public.games (id) on delete cascade,
  match_id             uuid not null references public.matches (id) on delete cascade,
  side_id              uuid not null references public.sides (id) on delete cascade,
  scorer_attendee_id   uuid references public.attendees (id) on delete set null,
  scorer_name_snapshot text,
  recorded_by          uuid not null,
  recorded_by_name     text,
  maybe_duplicate      boolean not null default false,
  created_at           timestamptz not null default now(),
  voided_at            timestamptz,
  voided_by_name       text,
  client_op_id         uuid not null unique
);

create index goals_match_side_created_idx on public.goals (match_id, side_id, created_at);
create index goals_game_idx on public.goals (game_id);

alter table public.goals enable row level security;
create policy goals_select on public.goals for select to authenticated
  using (public.is_game_member(game_id));
revoke all on public.goals from public, anon, authenticated;
grant select on public.goals to authenticated;

-- 내부 헬퍼: 득점 리비전을 올리고 마지막 편집자를 남긴다(bump_game과 같은 식)
create function public.bump_score(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.games g
     set score_rev = g.score_rev + 1,
         last_editor_name = (
           select tm.display_name from public.team_members tm
            where tm.team_id = g.team_id and tm.user_id = auth.uid()
         )
   where g.id = p_game;
end;
$$;

revoke execute on function public.bump_score(uuid) from public, anon, authenticated;

-- 골 기록. 순서: 경기 잠금 → 멱등 → 검증 → 쓰기
create function public.add_goal(p_match uuid, p_side uuid, p_scorer uuid, p_client_op_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game     uuid;
  v_home     uuid;
  v_away     uuid;
  v_op_match uuid;
  v_op_id    uuid;
  v_name     text;
  v_dup      boolean;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  -- 이미 반영된 작업(응답을 잃은 재전송)은 검증 전에 성공으로 돌려준다
  if p_client_op_id is null then
    raise exception 'invalid_input';
  end if;
  select g.match_id, g.id into v_op_match, v_op_id
    from public.goals g where g.client_op_id = p_client_op_id;
  if v_op_id is not null then
    if v_op_match <> p_match then
      raise exception 'invalid_input';
    end if;
    return v_op_id;
  end if;

  -- 잠근 뒤 다시 읽는다(기다리는 동안 경기가 지워졌을 수 있다)
  select m.home_side_id, m.away_side_id into v_home, v_away
    from public.matches m where m.id = p_match;
  if v_home is null then
    raise exception 'not_found';
  end if;
  if not public.is_game_drawn(v_game) then
    raise exception 'not_drawn';
  end if;
  if p_side is null or p_side not in (v_home, v_away) then
    raise exception 'invalid_side';
  end if;
  if p_scorer is not null then
    select a.name_snapshot into v_name from public.attendees a
     where a.id = p_scorer and a.game_id = v_game and a.side_id = p_side;
    if not found then
      raise exception 'invalid_scorer';
    end if;
  end if;

  -- 30초 중복 규칙: 같은 쿼터·같은 팀의 유효한 골이 30초 안에 "다른 기록자"로 이미 있으면 표시
  v_dup := exists (
    select 1 from public.goals g
     where g.match_id = p_match and g.side_id = p_side and g.voided_at is null
       and g.recorded_by <> auth.uid()
       and g.created_at > now() - interval '30 seconds'
  );

  insert into public.goals (game_id, match_id, side_id, scorer_attendee_id, scorer_name_snapshot,
                            recorded_by, recorded_by_name, maybe_duplicate, client_op_id)
  values (v_game, p_match, p_side, p_scorer, v_name,
          auth.uid(),
          (select tm.display_name from public.team_members tm
            join public.games g on g.team_id = tm.team_id
           where g.id = v_game and tm.user_id = auth.uid()),
          v_dup, p_client_op_id)
  returning id into v_id;

  update public.matches set draw_marked = false where id = p_match;
  perform public.bump_score(v_game);
  return v_id;
end;
$$;

revoke execute on function public.add_goal(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.add_goal(uuid, uuid, uuid, uuid) to authenticated;

-- 골 무효/복구. 이미 그 상태면 아무것도 하지 않고 성공
create function public.void_goal(p_goal uuid, p_void boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game   uuid;
  v_voided timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select g.game_id into v_game from public.goals g where g.id = p_goal;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

  select g.voided_at into v_voided from public.goals g where g.id = p_goal;
  if not found then
    raise exception 'not_found';
  end if;
  if p_void is null then
    raise exception 'invalid_input';
  end if;
  if p_void = (v_voided is not null) then
    return;
  end if;

  if p_void then
    update public.goals g
       set voided_at = now(),
           voided_by_name = (
             select tm.display_name from public.team_members tm
              join public.games gm on gm.team_id = tm.team_id
             where gm.id = v_game and tm.user_id = auth.uid())
     where g.id = p_goal;
  else
    update public.goals g set voided_at = null, voided_by_name = null where g.id = p_goal;
  end if;
  perform public.bump_score(v_game);
end;
$$;

revoke execute on function public.void_goal(uuid, boolean) from public, anon;
grant execute on function public.void_goal(uuid, boolean) to authenticated;

-- 무승부 표시. 켜려는데 그 쿼터에 유효한 골이 있으면 has_goals
create function public.mark_draw(p_match uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id into v_game from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  if p_on is null then
    raise exception 'invalid_input';
  end if;
  if not exists (select 1 from public.matches m where m.id = p_match) then
    raise exception 'not_found';
  end if;
  if p_on and exists (
    select 1 from public.goals g where g.match_id = p_match and g.voided_at is null
  ) then
    raise exception 'has_goals';
  end if;

  update public.matches set draw_marked = p_on where id = p_match;
  perform public.bump_score(v_game);
end;
$$;

revoke execute on function public.mark_draw(uuid, boolean) from public, anon;
grant execute on function public.mark_draw(uuid, boolean) to authenticated;


-- ───────────────────────── 보기 링크 실시간 점수 ─────────────────────────
-- 골은 게시 없이 보기 링크에 바로 보인다. 보기 링크는 "점수 바뀜" 신호를 받으면 get_shared_goals만 다시 읽는다.
--   * match_key(내부): 쿼터 id에서 만든 불투명 키. 게시본 스냅샷과 get_shared_goals가 같은 키로 쿼터를 맞춘다(uuid는 내보내지 않는다)
--   * publish_game(갱신): 스냅샷 matches 원소에 key를 넣는다. 그 밖은 그대로
--   * get_shared_goals(공개 읽기): 쿼터별 유효 골 수·무승부 표시·득점자 이름. uuid·기록자 이름은 담지 않는다
create function public.match_key(p_match uuid)
returns text
language sql
immutable
as $$
  select left(md5('rote-match:' || p_match::text), 10);
$$;

revoke execute on function public.match_key(uuid) from public, anon, authenticated;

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
               'order', m.order_index, 'key', public.match_key(m.id), 'home', h.label, 'away', w.label,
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

create function public.get_shared_goals(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_game   uuid;
  v_closed boolean;
begin
  select g.id, g.share_closed into v_game, v_closed
    from public.games g where g.share_token = p_token;
  if not found then
    return null;
  end if;
  if v_closed then
    return jsonb_build_object('closed', true);
  end if;
  return jsonb_build_object('matches', coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', public.match_key(m.id),
             'home', (select count(*) from public.goals x
                       where x.match_id = m.id and x.side_id = m.home_side_id and x.voided_at is null)::int,
             'away', (select count(*) from public.goals x
                       where x.match_id = m.id and x.side_id = m.away_side_id and x.voided_at is null)::int,
             'draw_marked', m.draw_marked,
             -- 득점자를 아는 유효 골만, 기록 순서대로
             'scorers', coalesce((
               select jsonb_agg(jsonb_build_object('side', s.label, 'name', x.scorer_name_snapshot)
                                order by x.created_at, x.id)
                 from public.goals x
                 join public.sides s on s.id = x.side_id
                where x.match_id = m.id and x.voided_at is null and x.scorer_name_snapshot is not null
             ), '[]'::jsonb)
           ) order by m.order_index)
      from public.matches m
     where m.game_id = v_game
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.get_shared_goals(text) from public;
grant execute on function public.get_shared_goals(text) to anon, authenticated;


-- ───────────────────────── 라인업을 다시 만들면 골도 지운다 ─────────────────────────
-- 다시 추첨(apply_draw)·추첨 되돌리기(clear_draw)는 팀 배정이 바뀌어 남은 골이 다른 팀 선수를 가리키게 되므로
-- 쓰기 끝에 그 경기의 골과 무승부 표시를 지운다. 지운 것이 있었으면 bump_score도 부른다(보기 링크 점수 갱신).
-- 본문은 apply_draw → 20261210000003_polish2.sql, clear_draw → 20261210000002_plan3.sql의 마지막 정의 그대로이고 끝부분만 더했다.
-- delete_match는 goals.match_id FK cascade로 그 쿼터 골만 지워지므로 바꾸지 않는다.

-- ───────────────────────── RPC: apply_draw (골·무승부 표시 지우기) ─────────────────────────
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
  v_goals int;
  v_marks int;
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
  -- 팀 배정이 새로 정해졌다: 남은 골·무승부 표시는 옛 팀을 가리키므로 지운다(있었으면 득점 리비전도 올린다)
  delete from public.goals where game_id = p_game;
  get diagnostics v_goals = row_count;
  update public.matches set draw_marked = false where game_id = p_game and draw_marked;
  get diagnostics v_marks = row_count;
  if v_goals > 0 or v_marks > 0 then
    perform public.bump_score(p_game);
  end if;
end;
$$;

-- ───────────────────────── RPC: clear_draw (골·무승부 표시 지우기) ─────────────────────────
create or replace function public.clear_draw(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_goals int;
  v_marks int;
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
  -- 팀 배정이 모두 사라졌다: 남은 골·무승부 표시는 옛 팀을 가리키므로 지운다(있었으면 득점 리비전도 올린다)
  delete from public.goals where game_id = p_game;
  get diagnostics v_goals = row_count;
  update public.matches set draw_marked = false where game_id = p_game and draw_marked;
  get diagnostics v_marks = row_count;
  if v_goals > 0 or v_marks > 0 then
    perform public.bump_score(p_game);
  end if;
end;
$$;


-- ───────────────────────── get_shared_goals: 게시 전에는 점수를 내보내지 않는다 ─────────────────────────
-- get_shared_game과 같이 게시 전 경기는 {"unpublished": true}만 돌려준다(보기 링크가 게시본을 보여주기 전에는 점수도 없다).
-- 본문은 위 get_shared_goals 그대로이고 게시본 검사만 더했다
create or replace function public.get_shared_goals(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_game   uuid;
  v_closed boolean;
  v_snap   jsonb;
begin
  select g.id, g.share_closed, g.published_snapshot into v_game, v_closed, v_snap
    from public.games g where g.share_token = p_token;
  if not found then
    return null;
  end if;
  if v_closed then
    return jsonb_build_object('closed', true);
  end if;
  if v_snap is null then
    return jsonb_build_object('unpublished', true);
  end if;
  return jsonb_build_object('matches', coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', public.match_key(m.id),
             'home', (select count(*) from public.goals x
                       where x.match_id = m.id and x.side_id = m.home_side_id and x.voided_at is null)::int,
             'away', (select count(*) from public.goals x
                       where x.match_id = m.id and x.side_id = m.away_side_id and x.voided_at is null)::int,
             'draw_marked', m.draw_marked,
             -- 득점자를 아는 유효 골만, 기록 순서대로
             'scorers', coalesce((
               select jsonb_agg(jsonb_build_object('side', s.label, 'name', x.scorer_name_snapshot)
                                order by x.created_at, x.id)
                 from public.goals x
                 join public.sides s on s.id = x.side_id
                where x.match_id = m.id and x.voided_at is null and x.scorer_name_snapshot is not null
             ), '[]'::jsonb)
           ) order by m.order_index)
      from public.matches m
     where m.game_id = v_game
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.get_shared_goals(text) from public;
grant execute on function public.get_shared_goals(text) to anon, authenticated;
