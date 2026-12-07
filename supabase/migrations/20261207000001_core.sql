-- 핵심 스키마: 모임(teams) · 멤버십(team_members) · 팀원 명단(players) · 운영자 전용 정보(player_private)
-- 원칙
--   * 모든 테이블에 RLS를 켠다. anon은 어떤 테이블도 직접 읽지 못한다(권한 자체를 회수).
--   * teams/team_members 쓰기는 security definer RPC로만 한다.
--   * RPC 오류는 `raise exception '<code>'`(SQLSTATE P0001)로 던진다. supabase-js의 error.message가 곧 코드다.

create extension if not exists pgcrypto with schema extensions;

-- 이후 public에 만드는 테이블·시퀀스·함수는 anon에게 자동으로 열리지 않는다.
-- 이후 마이그레이션에서 anon이 써야 하는 객체(예: 보기 링크 RPC)는 반드시 명시적으로 GRANT한다.
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
-- 주의: PUBLIC의 EXECUTE는 Postgres 전역 기본값이라 `in schema` 기본 권한으로는 회수되지 않는다.
-- (anon은 PUBLIC을 통해 여전히 실행할 수 있으므로) 함수마다 `revoke execute ... from public, anon`을 직접 해야 한다.

-- ───────────────────────── 테이블 ─────────────────────────

create table public.teams (
  id            uuid primary key default gen_random_uuid(),
  -- 길이 제한은 화면·Server Action과 같다(PostgREST로 직접 써도 막힌다)
  name          text not null check (length(btrim(name)) > 0 and char_length(name) <= 30),
  default_sport text not null default 'futsal' check (default_sport in ('futsal', 'soccer')),
  home_venue    text check (char_length(home_venue) <= 60),
  invite_token  text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  photo_public  boolean not null default false,
  created_by    uuid not null,
  created_at    timestamptz not null default now()
);

create table public.players (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references public.teams (id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) > 0 and char_length(display_name) <= 30),
  photo_path   text,
  main_pos     text,
  sub_pos      text,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  -- 동명이인 원칙: 모임 안에서 표시 이름은 고유하다(보관된 선수 포함)
  unique (team_id, display_name),
  -- team_members의 (team_id, player_id) 복합 FK 대상
  unique (team_id, id)
);

create table public.team_members (
  team_id   uuid not null references public.teams (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  player_id uuid,
  -- 운영자가 계정을 구분할 수 있도록 가입 시점의 카카오 닉네임·프로필 사진을 복사해 둔다.
  -- create_team/join_team이 JWT user_metadata에서 채우고, join_team을 다시 부를 때마다 갱신한다.
  display_name text check (char_length(display_name) <= 30),
  avatar_url   text check (avatar_url like 'https://%' and char_length(avatar_url) <= 2048),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id),
  -- 연결 선수는 반드시 같은 모임의 선수여야 한다
  foreign key (team_id, player_id) references public.players (team_id, id) on delete set null (player_id)
);

-- 한 선수는 모임 안에서 한 계정에만 연결된다(동시 선택 경쟁의 최종 방어선)
create unique index team_members_team_player_key
  on public.team_members (team_id, player_id) where player_id is not null;
create index team_members_user_id_idx on public.team_members (user_id);

-- 내보낸 멤버 기록. 여기 있는 계정은 초대 링크로 다시 가입하지 못한다.
-- 직접 접근 권한은 없고 RPC(kick_member/join_team)만 읽고 쓴다.
create table public.team_bans (
  team_id   uuid not null references public.teams (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  banned_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- 운영자 전용 정보. 스펙의 players.memo/phone을 열 단위 권한 때문에 분리했다.
create table public.player_private (
  player_id uuid primary key references public.players (id) on delete cascade,
  memo      text check (char_length(memo) <= 500),
  phone     text check (char_length(phone) <= 30)
);

-- ───────────────────────── 권한 헬퍼 ─────────────────────────
-- RLS 정책 안에서 team_members를 다시 RLS로 읽으면 재귀가 생기므로 security definer로 우회한다.

create function public.is_team_member(team uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.team_id = team and m.user_id = auth.uid()
  );
$$;

create function public.is_team_owner(team uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.team_id = team and m.user_id = auth.uid() and m.role = 'owner'
  );
$$;

-- ───────────────────────── 테이블 권한(GRANT) ─────────────────────────
-- Supabase 기본값은 anon/authenticated에 모든 권한을 준다. 필요한 것만 다시 준다.

revoke all on public.teams, public.team_members, public.players, public.player_private, public.team_bans
  from anon, authenticated;

grant select on public.teams to authenticated;
-- invite_token, created_by 등은 직접 수정할 수 없다(invite_token은 regenerate_invite로만)
grant update (name, default_sport, home_venue, photo_public) on public.teams to authenticated;

grant select on public.team_members to authenticated;

grant select on public.players to authenticated;
grant insert (team_id, display_name, photo_path, main_pos, sub_pos) on public.players to authenticated;
-- team_id는 옮길 수 없다. archived_at은 트리거가 owner만 허용한다.
grant update (display_name, photo_path, main_pos, sub_pos, archived_at) on public.players to authenticated;

grant select, insert, update, delete on public.player_private to authenticated;

-- ───────────────────────── RLS ─────────────────────────

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.players enable row level security;
alter table public.player_private enable row level security;
alter table public.team_bans enable row level security;  -- 정책 없음: RPC로만 접근

create policy teams_select on public.teams
  for select to authenticated
  using (public.is_team_member(id));

create policy teams_update on public.teams
  for update to authenticated
  using (public.is_team_owner(id))
  with check (public.is_team_owner(id));

create policy team_members_select on public.team_members
  for select to authenticated
  using (public.is_team_member(team_id));

create policy players_select on public.players
  for select to authenticated
  using (public.is_team_member(team_id));

create policy players_insert on public.players
  for insert to authenticated
  with check (public.is_team_member(team_id));

create policy players_update on public.players
  for update to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy player_private_all on public.player_private
  for all to authenticated
  using (exists (
    select 1 from public.players p
    where p.id = player_id and public.is_team_owner(p.team_id)
  ))
  with check (exists (
    select 1 from public.players p
    where p.id = player_id and public.is_team_owner(p.team_id)
  ));

-- 보관(archived_at) 변경은 owner만. 열 권한만으로는 역할 구분이 안 되므로 트리거로 검사한다.
-- security definer RPC(소유자 postgres)나 service_role 경로는 자체 검사를 하므로 통과시킨다.
create function public.players_guard_archive()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.archived_at is distinct from old.archived_at
     and current_user in ('authenticated', 'anon')
     and not public.is_team_owner(old.team_id) then
    raise exception 'owner_only';
  end if;
  return new;
end;
$$;

create trigger players_guard_archive
  before update on public.players
  for each row execute function public.players_guard_archive();

-- ───────────────────────── RPC ─────────────────────────

-- 로그인 JWT의 user_metadata에서 표시 이름·프로필 사진을 꺼낸다(카카오: name/full_name/nickname, avatar_url/picture).
-- 카카오 프로필 사진은 http://로 오는 경우가 많아 https://로 바꾸고, https가 아니면 버린다.
-- security definer RPC 안에서만 부른다(직접 실행 권한 없음).
create function public.jwt_member_profile(out display_name text, out avatar_url text)
language plpgsql
stable
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(auth.jwt() -> 'user_metadata', '{}'::jsonb);
begin
  display_name := left(coalesce(
    nullif(btrim(v_meta ->> 'name'), ''),
    nullif(btrim(v_meta ->> 'full_name'), ''),
    nullif(btrim(v_meta ->> 'nickname'), '')
  ), 30);
  avatar_url := coalesce(
    nullif(btrim(v_meta ->> 'avatar_url'), ''),
    nullif(btrim(v_meta ->> 'picture'), '')
  );
  if avatar_url like 'http://%' then
    avatar_url := 'https://' || substr(avatar_url, 8);
  end if;
  if avatar_url not like 'https://%' or char_length(avatar_url) > 2048 then
    avatar_url := null;
  end if;
end;
$$;

-- 모임 + owner 멤버십을 한 트랜잭션으로 만든다
create function public.create_team(p_name text, p_sport text, p_venue text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_team uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  insert into public.teams (name, default_sport, home_venue, created_by)
  values (btrim(p_name), coalesce(p_sport, 'futsal'), nullif(btrim(p_venue), ''), v_uid)
  returning id into v_team;

  insert into public.team_members (team_id, user_id, role, display_name, avatar_url)
  select v_team, v_uid, 'owner', p.display_name, p.avatar_url
    from public.jwt_member_profile() p;

  return v_team;
end;
$$;

-- 초대 토큰으로 가입. 이미 멤버면 역할·연결은 그대로 두고 표시 이름·사진만 갱신한 뒤 team_id를 돌려준다.
create function public.join_team(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_team uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select t.id into v_team from public.teams t where t.invite_token = p_token;
  if v_team is null then
    raise exception 'invite_invalid';
  end if;
  -- 내보낸 멤버는 현재 토큰으로도 다시 들어오지 못한다
  if exists (select 1 from public.team_bans b where b.team_id = v_team and b.user_id = v_uid) then
    raise exception 'invite_invalid';
  end if;

  insert into public.team_members (team_id, user_id, role, display_name, avatar_url)
  select v_team, v_uid, 'member', p.display_name, p.avatar_url
    from public.jwt_member_profile() p
  on conflict (team_id, user_id) do update
    set display_name = coalesce(excluded.display_name, team_members.display_name),
        avatar_url   = coalesce(excluded.avatar_url, team_members.avatar_url);

  return v_team;
end;
$$;

-- 나는 누구? — 본인 계정을 선수에 연결한다
create function public.claim_player(p_team uuid, p_player uuid)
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
  if not public.is_team_member(p_team) then
    raise exception 'not_member';
  end if;
  if not exists (
    select 1 from public.players p
    where p.id = p_player and p.team_id = p_team and p.archived_at is null
  ) then
    raise exception 'player_not_found';
  end if;
  if exists (
    select 1 from public.team_members m
    where m.team_id = p_team and m.player_id = p_player and m.user_id <> v_uid
  ) then
    raise exception 'player_taken';
  end if;
  -- 이미 다른 선수와 연결돼 있으면 본인이 바꿀 수 없다(운영자가 relink_member로 고친다)
  if exists (
    select 1 from public.team_members m
    where m.team_id = p_team and m.user_id = v_uid
      and m.player_id is not null and m.player_id <> p_player
  ) then
    raise exception 'already_linked';
  end if;

  begin
    update public.team_members
       set player_id = p_player
     where team_id = p_team and user_id = v_uid;
  exception when unique_violation then
    -- 동시에 같은 선수를 고른 경우: 늦은 쪽은 부분 unique 인덱스에 걸린다
    raise exception 'player_taken';
  end;
end;
$$;

-- 초대 링크 재발급(owner만). 옛 토큰은 즉시 무효가 된다.
create function public.regenerate_invite(p_team uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_owner(p_team) then
    raise exception 'not_owner';
  end if;

  update public.teams
     set invite_token = encode(extensions.gen_random_bytes(12), 'hex')
   where id = p_team
  returning invite_token into v_token;

  return v_token;
end;
$$;

-- 멤버 내보내기(owner만, 자기 자신 불가)
create function public.kick_member(p_team uuid, p_user uuid)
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

  delete from public.team_members where team_id = p_team and user_id = p_user;

  insert into public.team_bans (team_id, user_id)
  values (p_team, p_user)
  on conflict (team_id, user_id) do nothing;
end;
$$;

-- 계정-선수 연결 수정(owner만). p_player가 null이면 연결을 끊는다.
create function public.relink_member(p_team uuid, p_user uuid, p_player uuid)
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
  if not exists (
    select 1 from public.team_members m where m.team_id = p_team and m.user_id = p_user
  ) then
    raise exception 'not_member';
  end if;

  if p_player is not null then
    if not exists (
      select 1 from public.players p
      where p.id = p_player and p.team_id = p_team and p.archived_at is null
    ) then
      raise exception 'player_not_found';
    end if;
    if exists (
      select 1 from public.team_members m
      where m.team_id = p_team and m.player_id = p_player and m.user_id <> p_user
    ) then
      raise exception 'player_taken';
    end if;
  end if;

  begin
    update public.team_members
       set player_id = p_player
     where team_id = p_team and user_id = p_user;
  exception when unique_violation then
    raise exception 'player_taken';
  end;
end;
$$;

-- 역할 변경(owner만). 마지막 owner는 member로 내릴 수 없다.
create function public.set_member_role(p_team uuid, p_user uuid, p_role text)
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

  if v_current = 'owner' and p_role = 'member' and (
    select count(*) from public.team_members m
    where m.team_id = p_team and m.role = 'owner'
  ) <= 1 then
    raise exception 'last_owner';
  end if;

  update public.team_members
     set role = p_role
   where team_id = p_team and user_id = p_user;
end;
$$;

-- 함수 실행 권한: 기본(PUBLIC/anon) 회수 후 authenticated에만 준다
revoke execute on function
  public.is_team_member(uuid),
  public.is_team_owner(uuid),
  public.players_guard_archive(),
  public.jwt_member_profile(),
  public.create_team(text, text, text),
  public.join_team(text),
  public.claim_player(uuid, uuid),
  public.regenerate_invite(uuid),
  public.kick_member(uuid, uuid),
  public.relink_member(uuid, uuid, uuid),
  public.set_member_role(uuid, uuid, text)
from public, anon;

grant execute on function
  public.is_team_member(uuid),
  public.is_team_owner(uuid),
  public.create_team(text, text, text),
  public.join_team(text),
  public.claim_player(uuid, uuid),
  public.regenerate_invite(uuid),
  public.kick_member(uuid, uuid),
  public.relink_member(uuid, uuid, uuid),
  public.set_member_role(uuid, uuid, text)
to authenticated;

-- 내부 헬퍼: Supabase 기본 권한이 authenticated에도 실행 권한을 주므로 따로 회수한다(RPC 안에서만 쓴다)
revoke execute on function public.jwt_member_profile() from authenticated;

-- ───────────────────────── Storage: player-photos ─────────────────────────
-- 비공개 버킷. 경로는 `{team_id}/{player_id}.jpg`. 첫 폴더(team_id)의 모임 멤버만 읽고 쓴다.
-- 폴더 이름을 uuid로 캐스팅하지 않고 문자열로 비교한다(잘못된 경로가 캐스팅 오류를 내지 않도록).

-- 클라이언트가 줄인 JPEG만 받는다(1MB 이하)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('player-photos', 'player-photos', false, 1048576, '{image/jpeg}')
on conflict (id) do nothing;

create function public.is_team_member_folder(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.user_id = auth.uid()
      and m.team_id::text = (storage.foldername(object_name))[1]
  );
$$;

revoke execute on function public.is_team_member_folder(text) from public, anon;
grant execute on function public.is_team_member_folder(text) to authenticated;

create policy player_photos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'player-photos' and public.is_team_member_folder(name));

create policy player_photos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'player-photos' and public.is_team_member_folder(name));

create policy player_photos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'player-photos' and public.is_team_member_folder(name))
  with check (bucket_id = 'player-photos' and public.is_team_member_folder(name));

create policy player_photos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'player-photos' and public.is_team_member_folder(name));
