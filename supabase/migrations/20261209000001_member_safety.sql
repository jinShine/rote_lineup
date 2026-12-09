-- 내보내기 되돌리기 · 모임 만든 사람 보호 · 선수 정보 한 번에 저장
--   * team_bans에 내보낼 당시의 이름·사진을 남겨 "내보낸 사람" 목록에서 알아볼 수 있게 한다.
--   * list_bans/unban_member: owner만. 되돌리면 그 계정은 초대 링크로 다시 들어올 수 있다.
--   * kick_member/set_member_role: 대상이 teams.created_by이면 team_creator.
--   * save_player: players 필드와 player_private을 한 트랜잭션으로 저장한다.

-- ───────────────────────── team_bans: 이름·사진 ─────────────────────────

alter table public.team_bans
  add column display_name text check (char_length(display_name) <= 30),
  add column avatar_url   text check (avatar_url like 'https://%' and char_length(avatar_url) <= 2048);

-- ───────────────────────── kick_member: 만든 사람 보호 + 이름·사진 복사 ─────────────────────────

create or replace function public.kick_member(p_team uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_owner(p_team) then
    raise exception 'not_owner';
  end if;
  if p_user = v_uid then
    raise exception 'cannot_kick_self';
  end if;

  -- set_member_role과 같은 잠금: 역할 변경과 내보내기가 동시에 일어나 owner가 0명이 되는 것을 막는다
  perform 1 from public.teams where id = p_team for update;

  if exists (
    select 1 from public.team_members m
    where m.team_id = p_team and m.user_id = p_user and m.role = 'owner'
  ) and (
    select count(*) from public.team_members m
    where m.team_id = p_team and m.role = 'owner'
  ) <= 1 then
    raise exception 'last_owner';
  end if;

  -- 모임을 만든 사람은 다른 운영자도 내보낼 수 없다
  if exists (select 1 from public.teams t where t.id = p_team and t.created_by = p_user) then
    raise exception 'team_creator';
  end if;

  -- "내보낸 사람" 목록에서 알아볼 수 있도록 멤버십의 이름·사진을 남긴다
  insert into public.team_bans (team_id, user_id, display_name, avatar_url)
  select p_team, p_user, m.display_name, m.avatar_url
    from (select 1) one
    left join public.team_members m on m.team_id = p_team and m.user_id = p_user
  on conflict (team_id, user_id) do update
    set display_name = coalesce(excluded.display_name, team_bans.display_name),
        avatar_url   = coalesce(excluded.avatar_url, team_bans.avatar_url),
        banned_at    = now();

  delete from public.team_members where team_id = p_team and user_id = p_user;
end;
$$;

-- ───────────────────────── set_member_role: 만든 사람 보호 ─────────────────────────

create or replace function public.set_member_role(p_team uuid, p_user uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_owner(p_team) then
    raise exception 'not_owner';
  end if;
  if p_role is null or p_role not in ('owner', 'member') then
    raise exception 'invalid_role';
  end if;

  -- owner 두 명이 서로를 동시에 내리는 경쟁을 막기 위해 모임 행을 잠근다
  perform 1 from public.teams where id = p_team for update;

  select m.role into v_current
    from public.team_members m
   where m.team_id = p_team and m.user_id = p_user;
  if v_current is null then
    raise exception 'not_member';
  end if;

  -- 마지막 운영자 검사가 먼저: 혼자 남은 만든 사람이 스스로 내리려 하면 last_owner로 안내한다
  if v_current = 'owner' and p_role = 'member' and (
    select count(*) from public.team_members m
    where m.team_id = p_team and m.role = 'owner'
  ) <= 1 then
    raise exception 'last_owner';
  end if;

  -- 모임을 만든 사람의 권한은 바꿀 수 없다
  if exists (select 1 from public.teams t where t.id = p_team and t.created_by = p_user) then
    raise exception 'team_creator';
  end if;

  update public.team_members
     set role = p_role
   where team_id = p_team and user_id = p_user;
end;
$$;

-- ───────────────────────── 내보낸 사람 목록 · 되돌리기 ─────────────────────────

create function public.list_bans(p_team uuid)
returns table (user_id uuid, display_name text, avatar_url text, banned_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_owner(p_team) then
    raise exception 'not_owner';
  end if;

  return query
    select b.user_id, b.display_name, b.avatar_url, b.banned_at
      from public.team_bans b
     where b.team_id = p_team
     order by b.banned_at desc;
end;
$$;

-- 되돌리기: 차단 기록만 지운다. 다시 들어오려면 초대 링크로 가입해야 한다
create function public.unban_member(p_team uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_owner(p_team) then
    raise exception 'not_owner';
  end if;

  delete from public.team_bans where team_id = p_team and user_id = p_user;
end;
$$;

-- ───────────────────────── save_player ─────────────────────────
-- p_fields: display_name/main_pos/sub_pos 중 넘긴 키만 바꾼다(모든 멤버).
-- p_private: null이 아니면 memo/phone 중 넘긴 키만 바꾼다(owner만).
-- 하나라도 실패하면 함수 전체가 롤백된다. 포지션 값 검증은 서버 액션이 모임 종목 기준으로 한다.
create function public.save_player(p_player uuid, p_fields jsonb, p_private jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team   uuid;
  v_fields jsonb := coalesce(p_fields, '{}'::jsonb);
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select p.team_id into v_team from public.players p where p.id = p_player;
  if v_team is null or not public.is_team_member(v_team) then
    raise exception 'not_member';
  end if;
  if p_private is not null and not public.is_team_owner(v_team) then
    raise exception 'not_owner';
  end if;

  if v_fields ?| array['display_name', 'main_pos', 'sub_pos'] then
    update public.players p
       set display_name = case when v_fields ? 'display_name' then v_fields ->> 'display_name' else p.display_name end,
           main_pos     = case when v_fields ? 'main_pos' then v_fields ->> 'main_pos' else p.main_pos end,
           sub_pos      = case when v_fields ? 'sub_pos' then v_fields ->> 'sub_pos' else p.sub_pos end
     where p.id = p_player;
  end if;

  if p_private is not null and p_private ?| array['memo', 'phone'] then
    insert into public.player_private as pp (player_id, memo, phone)
    values (p_player, p_private ->> 'memo', p_private ->> 'phone')
    on conflict (player_id) do update
      set memo  = case when p_private ? 'memo' then excluded.memo else pp.memo end,
          phone = case when p_private ? 'phone' then excluded.phone else pp.phone end;
  end if;
end;
$$;

-- 함수 실행 권한: 기본(PUBLIC/anon) 회수 후 authenticated에만 준다
revoke execute on function
  public.list_bans(uuid),
  public.unban_member(uuid, uuid),
  public.save_player(uuid, jsonb, jsonb)
from public, anon;

grant execute on function
  public.list_bans(uuid),
  public.unban_member(uuid, uuid),
  public.save_player(uuid, jsonb, jsonb)
to authenticated;
