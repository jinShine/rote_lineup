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

-- ───────── 짜보기 초안 가져오기(Task 7) ─────────
-- 로그인 없이 짠 초안(toImportPayload 모양)을 새 모임 + 선수 + 경기 + 추첨 + 게시로 한 트랜잭션에 만든다.
-- 어느 단계에서든 실패하면 전부 되돌린다(앞서 만든 모임·선수도 남지 않는다).
-- 값 범위·조합은 create_game·games CHECK가, 배치는 apply_draw가 검사하고 그 오류를 invalid_draft로 바꾼다.
create function public.import_draft(p_team_name text, p_draft jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name     text;
  v_setup    jsonb;
  v_players  jsonb;
  v_teams    jsonb;
  v_matches  jsonb;
  v_sport    text;
  v_mode     text;
  v_format   int;
  v_tc       int;
  v_qmin     int;
  v_rental   int;
  v_brk      int;
  v_labels   text[];
  v_n        int;
  v_team     uuid;
  v_game     uuid;
  v_p        jsonb;
  v_pid      uuid;
  v_aid      uuid;
  v_player   jsonb := '{}'::jsonb;  -- key → player id
  v_att      jsonb := '{}'::jsonb;  -- key → attendee id
  v_assign   jsonb;
  v_slots    jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- ── 검증: 하나라도 틀리면 invalid_draft ──
  v_name := public.clean_name(coalesce(p_team_name, ''));
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception 'invalid_draft';
  end if;
  if jsonb_typeof(p_draft) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if p_draft -> 'v' is distinct from '1'::jsonb then
    raise exception 'invalid_draft';
  end if;

  v_setup := p_draft -> 'setup';
  if jsonb_typeof(v_setup) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if not (v_setup ?& array['sport', 'period_mode', 'format', 'team_count', 'qmin', 'rental', 'brk']) then
    raise exception 'invalid_draft';
  end if;
  begin
    v_sport  := v_setup ->> 'sport';
    v_mode   := v_setup ->> 'period_mode';
    v_format := (v_setup ->> 'format')::int;
    v_tc     := (v_setup ->> 'team_count')::int;
    v_qmin   := (v_setup ->> 'qmin')::int;
    v_rental := (v_setup ->> 'rental')::int;
    v_brk    := (v_setup ->> 'brk')::int;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_draft';
  end;
  if v_tc is null or v_tc not in (2, 3) then
    raise exception 'invalid_draft';
  end if;
  v_labels := (array['A', 'B', 'C'])[1:v_tc];

  -- 선수: team_count*2 ~ 60명, key는 비어 있지 않고 유일, 이름은 정리 후 1~30자
  v_players := p_draft -> 'players';
  if jsonb_typeof(v_players) is distinct from 'array' then
    raise exception 'invalid_draft';
  end if;
  v_n := jsonb_array_length(v_players);
  if v_n < v_tc * 2 or v_n > 60 then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_players) e
     where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'key') is distinct from 'string'
        or jsonb_typeof(e -> 'name') is distinct from 'string'
  ) then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_players) e
     where e ->> 'key' = ''
        or char_length(public.clean_name(e ->> 'name')) not between 1 and 30
  ) then
    raise exception 'invalid_draft';
  end if;
  if (select count(distinct e ->> 'key') from jsonb_array_elements(v_players) e) <> v_n then
    raise exception 'invalid_draft';
  end if;

  -- 팀: 쓰는 라벨만, 모든 선수가 정확히 한 번, 팀마다 1명 이상, 인원 차 1 이하
  v_teams := p_draft -> 'teams';
  if jsonb_typeof(v_teams) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(v_teams) k) is distinct from v_labels then
    raise exception 'invalid_draft';
  end if;
  if exists (select 1 from unnest(v_labels) l where jsonb_typeof(v_teams -> l) is distinct from 'array') then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from unnest(v_labels) l, jsonb_array_elements(v_teams -> l) e
     where jsonb_typeof(e) <> 'string'
  ) then
    raise exception 'invalid_draft';
  end if;
  if (select count(*) from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) k) <> v_n
     or exists (
       select 1 from jsonb_array_elements(v_players) e
        where (select count(*) from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) k
                where k = e ->> 'key') <> 1
     ) then
    raise exception 'invalid_draft';
  end if;
  if (select min(jsonb_array_length(v_teams -> l)) from unnest(v_labels) l) < 1
     or (select max(jsonb_array_length(v_teams -> l)) - min(jsonb_array_length(v_teams -> l))
           from unnest(v_labels) l) > 1 then
    raise exception 'invalid_draft';
  end if;

  -- 대진: 1~30개, home/away는 쓰는 라벨이고 서로 다르다. 슬롯 내용은 apply_draw가 검사한다
  v_matches := p_draft -> 'matches';
  if jsonb_typeof(v_matches) is distinct from 'array' then
    raise exception 'invalid_draft';
  end if;
  if jsonb_array_length(v_matches) not between 1 and 30 then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_matches) m
     where jsonb_typeof(m) <> 'object'
        or jsonb_typeof(m -> 'slots') is distinct from 'array'
        or (m ->> 'home') is null or (m ->> 'away') is null
        or not ((m ->> 'home') = any (v_labels)) or not ((m ->> 'away') = any (v_labels))
        or (m ->> 'home') = (m ->> 'away')
  ) then
    raise exception 'invalid_draft';
  end if;

  -- ── 이름 중복(정리한 이름 기준) ──
  if (select count(distinct public.clean_name(e ->> 'name')) from jsonb_array_elements(v_players) e) <> v_n then
    raise exception 'name_taken';
  end if;

  -- ── 쓰기 ──
  begin
    v_team := public.create_team(v_name, v_sport, null);

    for v_p in select e from jsonb_array_elements(v_players) e loop
      insert into public.players (team_id, display_name)
      values (v_team, public.clean_name(v_p ->> 'name'))
      returning id into v_pid;
      v_player := v_player || jsonb_build_object(v_p ->> 'key', v_pid);
    end loop;

    -- 시작 시각은 지금 다음 정시
    v_game := public.create_game(
      v_team, date_trunc('hour', now()) + interval '1 hour', null, v_sport, v_mode, v_format, v_tc,
      v_qmin, v_rental, v_brk,
      (select jsonb_agg(jsonb_build_array(m ->> 'home', m ->> 'away') order by o)
         from jsonb_array_elements(v_matches) with ordinality as x(m, o))
    );
  exception
    when check_violation then
      raise exception 'invalid_draft';
    when raise_exception then
      if sqlerrm = 'invalid_pairs' then
        raise exception 'invalid_draft';
      end if;
      raise;
  end;

  for v_p in select e from jsonb_array_elements(v_players) e loop
    insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (v_game, v_team, (v_player ->> (v_p ->> 'key'))::uuid, public.clean_name(v_p ->> 'name'))
    returning id into v_aid;
    v_att := v_att || jsonb_build_object(v_p ->> 'key', v_aid);
  end loop;

  -- 팀 배열 순서 = 팀 안 순서, 대진 배열 순서 = order_index. 모르는 key는 null(apply_draw가 거부한다)
  select coalesce(jsonb_agg(jsonb_build_object('attendee_id', v_att ->> k, 'label', l, 'order', o - 1)), '[]'::jsonb)
    into v_assign
    from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) with ordinality as t(k, o);

  select coalesce(jsonb_agg(jsonb_build_object(
           'match_id', mt.id,
           'attendee_id', case when jsonb_typeof(s) = 'object' then v_att ->> (s ->> 'key') end,
           'role', s -> 'role', 'pos', s -> 'pos', 'x', s -> 'x', 'd', s -> 'd')), '[]'::jsonb)
    into v_slots
    from jsonb_array_elements(v_matches) with ordinality as x(m, o)
    join public.matches mt on mt.game_id = v_game and mt.order_index = o - 1
    cross join lateral jsonb_array_elements(m -> 'slots') s;

  begin
    perform public.apply_draw(v_game, v_assign, v_slots);
  exception when raise_exception then
    if sqlerrm = 'invalid_draw' then
      raise exception 'invalid_draft';
    end if;
    raise;
  end;

  perform public.publish_game(v_game);
  return jsonb_build_object('team_id', v_team, 'game_id', v_game);
end;
$$;

revoke execute on function public.import_draft(text, jsonb) from public, anon;
grant execute on function public.import_draft(text, jsonb) to authenticated;

-- ───────── 최종 리뷰 수정: import_draft 재전송 멱등(op id) ─────────
-- 커밋 뒤 응답을 잃고 다시 눌러도 모임이 둘 생기지 않게, op id별로 만든 모임·경기를 기억한다.
-- FK 없음: 모임이 지워져도 기록이 삭제를 막지 않는다. PostgREST로 읽거나 쓸 수 없다(import_draft만 쓴다)
create table public.draft_imports (
  op_id      uuid primary key,
  user_id    uuid not null,
  team_id    uuid not null,
  game_id    uuid not null,
  created_at timestamptz not null default now()
);
alter table public.draft_imports enable row level security;
revoke all on table public.draft_imports from public, anon, authenticated;

drop function public.import_draft(text, jsonb);

create function public.import_draft(p_team_name text, p_draft jsonb, p_op_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name     text;
  v_setup    jsonb;
  v_players  jsonb;
  v_teams    jsonb;
  v_matches  jsonb;
  v_sport    text;
  v_mode     text;
  v_format   int;
  v_tc       int;
  v_qmin     int;
  v_rental   int;
  v_brk      int;
  v_labels   text[];
  v_n        int;
  v_team     uuid;
  v_game     uuid;
  v_p        jsonb;
  v_pid      uuid;
  v_aid      uuid;
  v_player   jsonb := '{}'::jsonb;  -- key → player id
  v_att      jsonb := '{}'::jsonb;  -- key → attendee id
  v_assign   jsonb;
  v_slots    jsonb;
  v_prev     public.draft_imports;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- ── 같은 op id 재전송: 이미 만든 모임·경기를 그대로 돌려준다(다른 사용자의 op id는 거부) ──
  if p_op_id is null then
    raise exception 'invalid_draft';
  end if;
  select * into v_prev from public.draft_imports d where d.op_id = p_op_id;
  if found then
    if v_prev.user_id is distinct from auth.uid() then
      raise exception 'invalid_draft';
    end if;
    return jsonb_build_object('team_id', v_prev.team_id, 'game_id', v_prev.game_id);
  end if;

  -- ── 검증: 하나라도 틀리면 invalid_draft ──
  v_name := public.clean_name(coalesce(p_team_name, ''));
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception 'invalid_draft';
  end if;
  if jsonb_typeof(p_draft) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if p_draft -> 'v' is distinct from '1'::jsonb then
    raise exception 'invalid_draft';
  end if;

  v_setup := p_draft -> 'setup';
  if jsonb_typeof(v_setup) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if not (v_setup ?& array['sport', 'period_mode', 'format', 'team_count', 'qmin', 'rental', 'brk']) then
    raise exception 'invalid_draft';
  end if;
  begin
    v_sport  := v_setup ->> 'sport';
    v_mode   := v_setup ->> 'period_mode';
    v_format := (v_setup ->> 'format')::int;
    v_tc     := (v_setup ->> 'team_count')::int;
    v_qmin   := (v_setup ->> 'qmin')::int;
    v_rental := (v_setup ->> 'rental')::int;
    v_brk    := (v_setup ->> 'brk')::int;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_draft';
  end;
  if v_tc is null or v_tc not in (2, 3) then
    raise exception 'invalid_draft';
  end if;
  v_labels := (array['A', 'B', 'C'])[1:v_tc];

  -- 선수: team_count*2 ~ 60명, key는 비어 있지 않고 유일, 이름은 정리 후 1~30자
  v_players := p_draft -> 'players';
  if jsonb_typeof(v_players) is distinct from 'array' then
    raise exception 'invalid_draft';
  end if;
  v_n := jsonb_array_length(v_players);
  if v_n < v_tc * 2 or v_n > 60 then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_players) e
     where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'key') is distinct from 'string'
        or jsonb_typeof(e -> 'name') is distinct from 'string'
  ) then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_players) e
     where e ->> 'key' = ''
        or char_length(public.clean_name(e ->> 'name')) not between 1 and 30
  ) then
    raise exception 'invalid_draft';
  end if;
  if (select count(distinct e ->> 'key') from jsonb_array_elements(v_players) e) <> v_n then
    raise exception 'invalid_draft';
  end if;

  -- 팀: 쓰는 라벨만, 모든 선수가 정확히 한 번, 팀마다 1명 이상, 인원 차 1 이하
  v_teams := p_draft -> 'teams';
  if jsonb_typeof(v_teams) is distinct from 'object' then
    raise exception 'invalid_draft';
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(v_teams) k) is distinct from v_labels then
    raise exception 'invalid_draft';
  end if;
  if exists (select 1 from unnest(v_labels) l where jsonb_typeof(v_teams -> l) is distinct from 'array') then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from unnest(v_labels) l, jsonb_array_elements(v_teams -> l) e
     where jsonb_typeof(e) <> 'string'
  ) then
    raise exception 'invalid_draft';
  end if;
  if (select count(*) from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) k) <> v_n
     or exists (
       select 1 from jsonb_array_elements(v_players) e
        where (select count(*) from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) k
                where k = e ->> 'key') <> 1
     ) then
    raise exception 'invalid_draft';
  end if;
  if (select min(jsonb_array_length(v_teams -> l)) from unnest(v_labels) l) < 1
     or (select max(jsonb_array_length(v_teams -> l)) - min(jsonb_array_length(v_teams -> l))
           from unnest(v_labels) l) > 1 then
    raise exception 'invalid_draft';
  end if;

  -- 대진: 1~30개, home/away는 쓰는 라벨이고 서로 다르다. 슬롯 내용은 apply_draw가 검사한다
  v_matches := p_draft -> 'matches';
  if jsonb_typeof(v_matches) is distinct from 'array' then
    raise exception 'invalid_draft';
  end if;
  if jsonb_array_length(v_matches) not between 1 and 30 then
    raise exception 'invalid_draft';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_matches) m
     where jsonb_typeof(m) <> 'object'
        or jsonb_typeof(m -> 'slots') is distinct from 'array'
        or (m ->> 'home') is null or (m ->> 'away') is null
        or not ((m ->> 'home') = any (v_labels)) or not ((m ->> 'away') = any (v_labels))
        or (m ->> 'home') = (m ->> 'away')
  ) then
    raise exception 'invalid_draft';
  end if;

  -- ── 이름 중복(정리한 이름 기준) ──
  if (select count(distinct public.clean_name(e ->> 'name')) from jsonb_array_elements(v_players) e) <> v_n then
    raise exception 'name_taken';
  end if;

  -- ── 쓰기 ──
  begin
    v_team := public.create_team(v_name, v_sport, null);

    for v_p in select e from jsonb_array_elements(v_players) e loop
      insert into public.players (team_id, display_name)
      values (v_team, public.clean_name(v_p ->> 'name'))
      returning id into v_pid;
      v_player := v_player || jsonb_build_object(v_p ->> 'key', v_pid);
    end loop;

    -- 시작 시각은 지금 다음 정시
    v_game := public.create_game(
      v_team, date_trunc('hour', now()) + interval '1 hour', null, v_sport, v_mode, v_format, v_tc,
      v_qmin, v_rental, v_brk,
      (select jsonb_agg(jsonb_build_array(m ->> 'home', m ->> 'away') order by o)
         from jsonb_array_elements(v_matches) with ordinality as x(m, o))
    );
  exception
    when check_violation then
      raise exception 'invalid_draft';
    when raise_exception then
      if sqlerrm = 'invalid_pairs' then
        raise exception 'invalid_draft';
      end if;
      raise;
  end;

  for v_p in select e from jsonb_array_elements(v_players) e loop
    insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (v_game, v_team, (v_player ->> (v_p ->> 'key'))::uuid, public.clean_name(v_p ->> 'name'))
    returning id into v_aid;
    v_att := v_att || jsonb_build_object(v_p ->> 'key', v_aid);
  end loop;

  -- 팀 배열 순서 = 팀 안 순서, 대진 배열 순서 = order_index. 모르는 key는 null(apply_draw가 거부한다)
  select coalesce(jsonb_agg(jsonb_build_object('attendee_id', v_att ->> k, 'label', l, 'order', o - 1)), '[]'::jsonb)
    into v_assign
    from unnest(v_labels) l, jsonb_array_elements_text(v_teams -> l) with ordinality as t(k, o);

  select coalesce(jsonb_agg(jsonb_build_object(
           'match_id', mt.id,
           'attendee_id', case when jsonb_typeof(s) = 'object' then v_att ->> (s ->> 'key') end,
           'role', s -> 'role', 'pos', s -> 'pos', 'x', s -> 'x', 'd', s -> 'd')), '[]'::jsonb)
    into v_slots
    from jsonb_array_elements(v_matches) with ordinality as x(m, o)
    join public.matches mt on mt.game_id = v_game and mt.order_index = o - 1
    cross join lateral jsonb_array_elements(m -> 'slots') s;

  begin
    perform public.apply_draw(v_game, v_assign, v_slots);
  exception when raise_exception then
    if sqlerrm = 'invalid_draw' then
      raise exception 'invalid_draft';
    end if;
    raise;
  end;

  perform public.publish_game(v_game);
  -- 같은 트랜잭션 끝에 기록한다(실패하면 기록도 남지 않는다). 동시에 같은 op id가 오면 PK가 하나만 통과시킨다
  insert into public.draft_imports (op_id, user_id, team_id, game_id)
  values (p_op_id, auth.uid(), v_team, v_game);
  return jsonb_build_object('team_id', v_team, 'game_id', v_game);
end;
$$;

revoke execute on function public.import_draft(text, jsonb, uuid) from public, anon;
grant execute on function public.import_draft(text, jsonb, uuid) to authenticated;

-- ───────── 최종 리뷰 수정: 첫 게시율 분자에서 지워진 모임 제외 ─────────
-- events에는 FK가 없어 모임을 지워도 game_published가 남는다. 분자를 지금 있는 모임으로 한정해 rate가 1을 넘지 않게 한다
create or replace view public.metrics_first_publish_rate as
select (select count(*) from public.teams) as teams_created,
       (select count(distinct e.team_id) from public.events e
         where e.name = 'game_published' and e.team_id is not null
           and exists (select 1 from public.teams t where t.id = e.team_id)) as teams_published,
       case when (select count(*) from public.teams) = 0 then null
            else round(
              (select count(distinct e.team_id) from public.events e
                where e.name = 'game_published' and e.team_id is not null
                  and exists (select 1 from public.teams t where t.id = e.team_id))::numeric
              / (select count(*) from public.teams), 4)
       end as rate;

revoke all on public.metrics_first_publish_rate from public, anon, authenticated;
