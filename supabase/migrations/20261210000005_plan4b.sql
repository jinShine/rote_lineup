-- Plan 4-B: 사용 지표(events)와 기록 함수, 지표 뷰
--   * events에는 FK가 없다: 모임·경기 삭제가 기록을 막거나, 기록이 삭제를 막지 않게 한다.
--   * 기록은 본래 동작을 막지 않는다: log_event는 어떤 오류도 삼킨다.
--   * events·지표 뷰는 service role만 읽는다(PostgREST로 노출하지 않는다).

create table public.events (
  id         bigserial primary key,
  name       text not null check (name in (
               'draft_opened', 'game_published', 'game_republished',
               'goal_recorded', 'share_link_viewed', 'result_shared')),
  team_id    uuid,
  game_id    uuid,
  user_id    uuid,
  created_at timestamptz not null default now()
);

create index events_name_created_idx on public.events (name, created_at);
create index events_team_created_idx on public.events (team_id, created_at);

alter table public.events enable row level security;
revoke all on table public.events from public, anon, authenticated;
revoke all on sequence public.events_id_seq from public, anon, authenticated;

-- 내부 헬퍼: 기록 실패가 호출자에게 전해지지 않는다
create function public.log_event(p_name text, p_team uuid, p_game uuid, p_anonymous boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    insert into public.events (name, team_id, game_id, user_id)
    values (
      p_name,
      coalesce(p_team, (select g.team_id from public.games g where g.id = p_game)),
      p_game,
      case when p_anonymous then null else auth.uid() end
    );
  exception when others then
    null;
  end;
end;
$$;

revoke execute on function public.log_event(text, uuid, uuid, boolean) from public, anon, authenticated;

-- 게시: 최신 본문(scores.sql)에서 기록 호출만 더한다
create or replace function public.publish_game(p_game uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at    timestamptz := now();
  v_snap  jsonb;
  v_first boolean;
begin
  perform public.lock_game_for_member(p_game);
  v_first := (select g.published_at is null from public.games g where g.id = p_game);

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

  perform public.log_event(case when v_first then 'game_published' else 'game_republished' end, null, p_game);
  return v_at;
end;
$$;

-- 골 기록: 최신 본문(scores.sql)에서 새 행을 넣은 뒤의 기록 호출만 더한다(멱등 재전송은 남기지 않는다)
create or replace function public.add_goal(p_match uuid, p_side uuid, p_scorer uuid, p_client_op_id uuid)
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
  perform public.log_event('goal_recorded', null, v_game);
  return v_id;
end;
$$;

-- 보기 링크 열람: 열려 있는 게시된 경기일 때만 남기고, 아니면 조용히 끝낸다(토큰 존재를 드러내지 않는다)
create function public.log_share_view(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
  v_team uuid;
begin
  select g.id, g.team_id into v_game, v_team
    from public.games g
   where g.share_token = p_token and not g.share_closed and g.published_at is not null;
  if v_game is not null then
    perform public.log_event('share_link_viewed', v_team, v_game, true);
  end if;
end;
$$;

revoke execute on function public.log_share_view(text) from public;
grant execute on function public.log_share_view(text) to anon, authenticated;

-- 짜보기 열림: 팀·사용자 없이 한 건
create function public.log_draft_opened()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.log_event('draft_opened', null, null, true);
end;
$$;

revoke execute on function public.log_draft_opened() from public;
grant execute on function public.log_draft_opened() to anon, authenticated;

-- 결과 복사 기록: 멤버만
create function public.log_result_shared(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.games g where g.id = p_game) then
    raise exception 'not_found';
  end if;
  if not public.is_game_member(p_game) then
    raise exception 'not_member';
  end if;
  perform public.log_event('result_shared', null, p_game);
end;
$$;

revoke execute on function public.log_result_shared(uuid) from public, anon;
grant execute on function public.log_result_shared(uuid) to authenticated;

-- ───────── 지표 뷰(service role 전용). 주 경계는 서울 시간 월요일 ─────────
create view public.metrics_weekly_active_teams as
select date_trunc('week', e.created_at at time zone 'Asia/Seoul')::date as week,
       count(distinct e.team_id) as active_teams
  from public.events e
 where e.name in ('game_published', 'game_republished', 'goal_recorded')
   and e.team_id is not null
 group by 1;

create view public.metrics_first_publish_rate as
select (select count(*) from public.teams) as teams_created,
       (select count(distinct e.team_id) from public.events e
         where e.name = 'game_published' and e.team_id is not null) as teams_published,
       case when (select count(*) from public.teams) = 0 then null
            else round(
              (select count(distinct e.team_id) from public.events e
                where e.name = 'game_published' and e.team_id is not null)::numeric
              / (select count(*) from public.teams), 4)
       end as rate;

-- 모임별 첫 게시(시각 t0, 그 경기의 서울 날짜 d0). 첫 게시 후 14일이 지난 모임만 대상.
-- 재사용 = t0 < e.created_at <= t0 + 14일 안에 game_published가 있고, 그 경기의 서울 날짜 <> d0
create view public.metrics_second_game_reuse as
with first_pub as (
  select distinct on (e.team_id)
         e.team_id, e.created_at as t0,
         (select (g.starts_at at time zone 'Asia/Seoul')::date from public.games g where g.id = e.game_id) as d0
    from public.events e
   where e.name = 'game_published' and e.team_id is not null
   order by e.team_id, e.created_at, e.id
), eligible as (
  select * from first_pub where t0 <= now() - interval '14 days'
), reused as (
  select el.team_id
    from eligible el
   where exists (
     select 1 from public.events e
       join public.games g on g.id = e.game_id
      where e.name = 'game_published' and e.team_id = el.team_id
        and e.created_at > el.t0 and e.created_at <= el.t0 + interval '14 days'
        and (g.starts_at at time zone 'Asia/Seoul')::date is distinct from el.d0
   )
)
select (select count(*) from eligible) as eligible_teams,
       (select count(*) from reused) as reused_teams,
       case when (select count(*) from eligible) = 0 then null
            else round((select count(*) from reused)::numeric / (select count(*) from eligible), 4)
       end as rate;

create view public.metrics_wau_mau as
select (select count(distinct e.user_id) from public.events e
         where e.name in ('game_published', 'game_republished', 'goal_recorded', 'result_shared')
           and e.user_id is not null and e.created_at > now() - interval '7 days') as writer_wau,
       (select count(distinct e.user_id) from public.events e
         where e.name in ('game_published', 'game_republished', 'goal_recorded', 'result_shared')
           and e.user_id is not null and e.created_at > now() - interval '30 days') as writer_mau,
       (select count(*) from public.events e
         where e.name = 'share_link_viewed' and e.created_at > now() - interval '7 days') as views_7d,
       (select count(*) from public.events e
         where e.name = 'share_link_viewed' and e.created_at > now() - interval '30 days') as views_30d;

revoke all on public.metrics_weekly_active_teams from public, anon, authenticated;
revoke all on public.metrics_first_publish_rate from public, anon, authenticated;
revoke all on public.metrics_second_game_reuse from public, anon, authenticated;
revoke all on public.metrics_wau_mau from public, anon, authenticated;
