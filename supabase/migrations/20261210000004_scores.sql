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
