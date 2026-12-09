-- 경기 스키마: games · sides · attendees · matches · placements (스펙 §8)
-- 원칙
--   * 다섯 테이블 모두 RLS를 켠다. authenticated는 그 경기 모임의 멤버일 때 select만 한다.
--   * insert/update/delete 권한은 주지 않는다. 쓰기는 security definer RPC로만 한다.
--   * anon은 어떤 경기 테이블도 직접 읽지 못한다(보기 링크는 이후 RPC가 게시본 스냅샷만 돌려준다).
--   * 값 범위는 src/lib/game의 FORMATS·TIME_RANGE와 같다. 바꿀 때는 양쪽을 함께 고친다.
--   * 이후 Task(7~11)의 경기 RPC는 이 파일 아래쪽 섹션에 덧붙인다.

-- ───────────────────────── 테이블 ─────────────────────────

create table public.games (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid not null references public.teams (id) on delete cascade,
  starts_at          timestamptz not null,
  venue              text check (char_length(venue) <= 60),
  sport              text not null check (sport in ('futsal', 'soccer')),
  period_mode        text not null check (period_mode in ('quarter', 'half')),
  format             int  not null,
  team_count         int  not null check (team_count in (2, 3)),
  -- 전후반 경기에서는 하프 길이(분)를 담는다
  quarter_minutes    int  not null check (quarter_minutes between 5 and 90),
  rental_minutes     int  not null check (rental_minutes between 10 and 600),
  break_minutes      int  not null check (break_minutes between 0 and 120),
  -- 보기 링크 토큰. 로그인 없이 열리는 공개 링크라 16바이트(32자리 hex, URL 그대로 사용 가능). 다시 게시해도 바뀌지 않는다
  share_token        text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  share_closed       boolean not null default false,
  status             text not null default 'draft' check (status in ('draft', 'published')),
  -- 초안이 바뀔 때마다 bump_game이 올린다. 게시 시점의 값을 published_rev에 남겨 "게시 후 수정됨"을 판단한다
  draft_rev          int  not null default 0,
  published_rev      int  not null default 0,
  published_snapshot jsonb,
  published_at       timestamptz,
  -- 낙관적 잠금용 버전
  version            int  not null default 0,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  -- 포맷은 종목에 맞아야 한다(FORMATS: 풋살 4~7, 축구 8/9/11)
  constraint games_format_fits_sport check (
    (sport = 'futsal' and format between 4 and 7)
    or (sport = 'soccer' and format in (8, 9, 11))
  ),
  -- 전후반은 축구 2팀 경기에서만(canUseHalf)
  constraint games_half_soccer_two_teams check (
    period_mode = 'quarter' or (sport = 'soccer' and team_count = 2)
  ),
  -- attendees의 (game_id, team_id) 복합 FK 대상
  unique (id, team_id)
);

create index games_team_id_idx on public.games (team_id, starts_at desc);

-- 경기 내 팀. 색은 label로 정해진다
create table public.sides (
  id      uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  label   text not null check (label in ('A', 'B', 'C')),
  unique (game_id, label)
);

-- 경기 참석자. 저장된 팀원(player_id) 또는 임시 선수(temp_name) 중 정확히 하나.
-- "같은 모임 선수만" 보장: team_id를 함께 저장하고 복합 FK 두 개로 묶는다.
--   (game_id, team_id) → games(id, team_id)   : 참석자의 team_id = 경기의 team_id
--   (team_id, player_id) → players(team_id, id): 선수가 그 모임 소속
-- player_id가 null이면(임시 선수) 두 번째 FK는 MATCH SIMPLE 규칙으로 검사하지 않는다.
create table public.attendees (
  id            uuid primary key default gen_random_uuid(),
  game_id       uuid not null,
  team_id       uuid not null,
  player_id     uuid,
  temp_name     text check (length(btrim(temp_name)) > 0 and char_length(temp_name) <= 30),
  -- 선수 이름이 바뀌거나 보관돼도 과거 기록에 남는 이름
  name_snapshot text not null check (length(btrim(name_snapshot)) > 0 and char_length(name_snapshot) <= 30),
  side_id       uuid references public.sides (id) on delete set null,
  side_order    int,
  excluded_at   timestamptz,
  created_at    timestamptz not null default now(),
  constraint attendees_player_or_temp check ((player_id is null) <> (temp_name is null)),
  foreign key (game_id, team_id) references public.games (id, team_id) on delete cascade,
  -- 선수는 지우지 않고 보관만 하므로 기본(no action)으로 둔다. 모임 삭제 시에는 경기와 함께 지워진다
  foreign key (team_id, player_id) references public.players (team_id, id),
  unique (game_id, player_id),
  unique (game_id, name_snapshot)
);

create index attendees_side_id_idx on public.attendees (side_id);

-- 쿼터(한 경기 슬롯). 라인업은 matches에 붙는다. 순서 변경은 order_index만 바꾼다
create table public.matches (
  id           uuid primary key default gen_random_uuid(),
  game_id      uuid not null references public.games (id) on delete cascade,
  order_index  int  not null check (order_index >= 0),
  home_side_id uuid not null references public.sides (id) on delete cascade,
  away_side_id uuid not null references public.sides (id) on delete cascade,
  draw_marked  boolean not null default false,
  version      int  not null default 0,
  constraint matches_sides_differ check (home_side_id <> away_side_id),
  -- 순서 바꾸기 RPC가 트랜잭션 안에서 잠시 겹치게 할 수 있도록 지연 가능
  constraint matches_game_order_key unique (game_id, order_index) deferrable initially immediate
);

-- 배치. role=field는 좌표(x: 좌우 %, d: 팀 기준 깊이)를 쓴다
create table public.placements (
  id             uuid primary key default gen_random_uuid(),
  match_id       uuid not null references public.matches (id) on delete cascade,
  side_id        uuid not null references public.sides (id) on delete cascade,
  attendee_id    uuid not null references public.attendees (id) on delete cascade,
  role           text not null check (role in ('field', 'bench')),
  position_label text check (char_length(position_label) <= 10),
  x              real check (x between 0 and 100),
  d              real check (d between -0.05 and 1.05),
  unique (match_id, attendee_id)
);

create index placements_attendee_id_idx on public.placements (attendee_id);

-- ───────────────────────── 권한 헬퍼 ─────────────────────────
-- RLS 정책에서 경기 → 모임 멤버십을 확인한다(games RLS를 다시 타지 않도록 security definer)

create function public.is_game_member(game uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.games g
    where g.id = game and public.is_team_member(g.team_id)
  );
$$;

-- ───────────────────────── 테이블 권한(GRANT) ─────────────────────────
-- authenticated는 select만. 쓰기는 RPC로만 한다.

revoke all on public.games, public.sides, public.attendees, public.matches, public.placements
  from anon, authenticated;

grant select on public.games, public.sides, public.attendees, public.matches, public.placements
  to authenticated;

-- ───────────────────────── RLS ─────────────────────────

alter table public.games enable row level security;
alter table public.sides enable row level security;
alter table public.attendees enable row level security;
alter table public.matches enable row level security;
alter table public.placements enable row level security;

create policy games_select on public.games
  for select to authenticated
  using (public.is_team_member(team_id));

create policy sides_select on public.sides
  for select to authenticated
  using (public.is_game_member(game_id));

create policy attendees_select on public.attendees
  for select to authenticated
  using (public.is_team_member(team_id));

create policy matches_select on public.matches
  for select to authenticated
  using (public.is_game_member(game_id));

create policy placements_select on public.placements
  for select to authenticated
  using (exists (
    select 1 from public.matches m
    where m.id = match_id and public.is_game_member(m.game_id)
  ));

-- ───────────────────────── 내부 헬퍼: bump_game ─────────────────────────
-- 초안을 바꾸는 RPC가 끝에 부른다. 직접 실행 권한은 아무에게도 주지 않는다.

create function public.bump_game(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.games
     set draft_rev = draft_rev + 1
   where id = p_game;
end;
$$;

-- ───────────────────────── RPC: create_game ─────────────────────────
-- 경기 + sides(A, B[, C]) + matches를 한 트랜잭션으로 만든다.
-- p_pairs는 쿼터 순서대로의 [home, away] 라벨 목록(호출 측이 pairingAt으로 계산). 예: [["A","B"],["B","C"]]

create function public.create_game(
  p_team        uuid,
  p_starts_at   timestamptz,
  p_venue       text,
  p_sport       text,
  p_period_mode text,
  p_format      int,
  p_team_count  int,
  p_qmin        int,
  p_rental      int,
  p_break       int,
  p_pairs       jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_game  uuid;
  v_pair  jsonb;
  v_idx   int;
  v_home  uuid;
  v_away  uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_team_member(p_team) then
    raise exception 'not_member';
  end if;

  -- 값 범위·조합은 games의 CHECK가 검사한다
  insert into public.games (
    team_id, starts_at, venue, sport, period_mode, format, team_count,
    quarter_minutes, rental_minutes, break_minutes, created_by
  ) values (
    p_team, p_starts_at, nullif(btrim(p_venue), ''), p_sport, p_period_mode, p_format, p_team_count,
    p_qmin, p_rental, p_break, v_uid
  )
  returning id into v_game;

  insert into public.sides (game_id, label)
  select v_game, l
    from unnest(case when p_team_count = 3 then array['A', 'B', 'C'] else array['A', 'B'] end) as l;

  -- OR은 평가 순서가 보장되지 않으므로 배열 여부를 먼저 따로 검사한다
  if jsonb_typeof(p_pairs) is distinct from 'array' then
    raise exception 'invalid_pairs';
  end if;
  if jsonb_array_length(p_pairs) < 1 then
    raise exception 'invalid_pairs';
  end if;

  for v_pair, v_idx in
    select e.value, (e.ordinality - 1)::int
      from jsonb_array_elements(p_pairs) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_pair) <> 'array' then
      raise exception 'invalid_pairs';
    end if;
    if jsonb_array_length(v_pair) <> 2 then
      raise exception 'invalid_pairs';
    end if;
    -- 라벨이 이 경기의 side에 없으면 null이 된다
    select s.id into v_home from public.sides s where s.game_id = v_game and s.label = v_pair ->> 0;
    select s.id into v_away from public.sides s where s.game_id = v_game and s.label = v_pair ->> 1;
    if v_home is null or v_away is null or v_home = v_away then
      raise exception 'invalid_pairs';
    end if;

    insert into public.matches (game_id, order_index, home_side_id, away_side_id)
    values (v_game, v_idx, v_home, v_away);
  end loop;

  return v_game;
end;
$$;

-- ───────────────────────── 함수 실행 권한 ─────────────────────────
-- 기본(PUBLIC/anon) 회수 후 authenticated에만 준다. bump_game은 내부 전용이라 아무에게도 주지 않는다.

revoke execute on function
  public.is_game_member(uuid),
  public.bump_game(uuid),
  public.create_game(uuid, timestamptz, text, text, text, int, int, int, int, int, jsonb)
from public, anon;

grant execute on function
  public.is_game_member(uuid),
  public.create_game(uuid, timestamptz, text, text, text, int, int, int, int, int, jsonb)
to authenticated;

-- Supabase 기본 권한이 authenticated에도 실행 권한을 주므로 따로 회수한다
revoke execute on function public.bump_game(uuid) from authenticated;

-- ═════════════════════════ Task 7: 참석자 ═════════════════════════
-- 규칙
--   * 받은 id는 모두 대상 경기·모임 소속인지 검사한다(다른 경기·모임 id 거부).
--   * 추첨 뒤(그 경기 참석자 중 side_id가 있는 사람이 있으면)에는 참석자를 바꾸지 못한다: already_drawn.
--   * 임시 이름은 NFC + 앞뒤 공백 제거 후 1~30자. 팀원 이름(보관 포함)·그 경기 참석자 이름과 겹치면 duplicate_name.
--   * 보관된 팀원은 참석자로 추가할 수 없다: invalid_player(조용히 무시하지 않고 거부한다).

-- 내부 헬퍼: 경기를 잠그고(동시 수정 직렬화) 로그인·멤버 여부를 검사한 뒤 team_id를 돌려준다
create function public.lock_game_for_member(p_game uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select g.team_id into v_team from public.games g where g.id = p_game;
  if v_team is null then
    raise exception 'not_found';
  end if;
  if not public.is_team_member(v_team) then
    raise exception 'not_member';
  end if;
  perform 1 from public.games g where g.id = p_game for update;
  return v_team;
end;
$$;

-- 내부 헬퍼: 추첨이 끝난 경기면 already_drawn
create function public.assert_not_drawn(p_game uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.attendees a where a.game_id = p_game and a.side_id is not null) then
    raise exception 'already_drawn';
  end if;
end;
$$;

-- 내부 헬퍼: 표시 이름 정규화(NFC + 앞뒤 공백 제거). JS의 normalize('NFC').trim()과 맞춘다
create function public.clean_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select regexp_replace(normalize(p_name, nfc), '^\s+|\s+$', '', 'g');
$$;

-- 내부 헬퍼: 이 경기에서 이름이 이미 쓰였는지(팀원 이름·참석자 이름). p_except 참석자는 제외
create function public.attendee_name_taken(p_game uuid, p_team uuid, p_name text, p_except uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.players p where p.team_id = p_team and normalize(p.display_name, nfc) = p_name)
      or exists (
        select 1 from public.attendees a
         where a.game_id = p_game and normalize(a.name_snapshot, nfc) = p_name
           and a.id is distinct from p_except
      );
$$;

-- ───────────────────────── RPC: add_attendees ─────────────────────────
-- p_players: 저장된 팀원 id(이미 참석 중이면 무시). p_temps: 임시 선수 이름.
-- 새로 추가된 참석자 행만 돌려준다.
create function public.add_attendees(p_game uuid, p_players uuid[], p_temps text[])
returns setof public.attendees
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team    uuid;
  v_players uuid[] := coalesce(p_players, '{}');
  v_temps   text[];
  v_name    text;
  v_n       int;
  v_total   int := 0;
begin
  v_team := public.lock_game_for_member(p_game);
  perform public.assert_not_drawn(p_game);

  -- 선수 id: null, 없는 id, 다른 모임 선수, 보관된 선수는 모두 거부
  if exists (
    select 1 from unnest(v_players) as u(pid)
     where u.pid is null
        or not exists (
          select 1 from public.players p
           where p.id = u.pid and p.team_id = v_team and p.archived_at is null
        )
  ) then
    raise exception 'invalid_player';
  end if;

  select coalesce(array_agg(public.clean_name(t) order by o), '{}')
    into v_temps
    from unnest(coalesce(p_temps, '{}')) with ordinality as x(t, o);

  if exists (select 1 from unnest(v_temps) as n where n is null or char_length(n) < 1 or char_length(n) > 30) then
    raise exception 'invalid_name';
  end if;
  if (select count(*) <> count(distinct n) from unnest(v_temps) as n) then
    raise exception 'duplicate_name';
  end if;
  foreach v_name in array v_temps loop
    if public.attendee_name_taken(p_game, v_team, v_name) then
      raise exception 'duplicate_name';
    end if;
  end loop;

  begin
    return query
      with ins as (
        insert into public.attendees (game_id, team_id, player_id, name_snapshot)
        select p_game, v_team, p.id, p.display_name
          from public.players p
         where p.id = any (v_players) and p.team_id = v_team
           and not exists (select 1 from public.attendees a where a.game_id = p_game and a.player_id = p.id)
        returning *
      )
      select * from ins;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;

    return query
      with ins as (
        insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
        select p_game, v_team, n, n from unnest(v_temps) as n
        returning *
      )
      select * from ins;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
  exception when unique_violation then
    -- 팀원 이름이 임시 선수 이름으로 바뀐 경우 등 사전 검사를 빠져나간 이름 충돌
    raise exception 'duplicate_name';
  end;

  if v_total > 0 then
    perform public.bump_game(p_game);
  end if;
end;
$$;

-- ───────────────────────── RPC: remove_attendee ─────────────────────────
-- 경기는 참석자 행에서 찾는다(클라이언트가 보낸 경기 id를 믿지 않는다)
create function public.remove_attendee(p_attendee uuid)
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
  select a.game_id into v_game from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  perform public.assert_not_drawn(v_game);

  delete from public.attendees a where a.id = p_attendee;
  perform public.bump_game(v_game);
end;
$$;

-- ───────────────────────── RPC: remove_attendees ─────────────────────────
-- 참석자 여러 명을 한 번에 뺀다(참석자 화면 [전체 해제]). 뺀 행 수를 돌려준다.
--   * null id·null 배열이나 다른 경기의 참석자 id가 섞이면 아무것도 지우지 않고 invalid_attendee.
--   * 이미 없는 id는 무시한다(다른 사람이 먼저 뺀 경우. remove_attendee의 not_found를 화면이 성공으로 보는 것과 같다).
create function public.remove_attendees(p_game uuid, p_attendees uuid[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  perform public.lock_game_for_member(p_game);
  perform public.assert_not_drawn(p_game);

  if p_attendees is null
     or exists (select 1 from unnest(p_attendees) as u(aid) where u.aid is null)
     or exists (
       select 1 from public.attendees a
        where a.id = any (p_attendees) and a.game_id <> p_game
     ) then
    raise exception 'invalid_attendee';
  end if;

  delete from public.attendees a where a.game_id = p_game and a.id = any (p_attendees);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.bump_game(p_game);
  end if;
  return v_n;
end;
$$;

-- ───────────────────────── RPC: rename_temp_attendee ─────────────────────────
-- 임시 선수만 이름을 바꾼다(저장된 팀원은 멤버 관리에서 바꾼다): 아니면 not_temp
create function public.rename_temp_attendee(p_attendee uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
  v_team uuid;
  v_temp text;
  v_name text := public.clean_name(p_name);
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select a.game_id, a.temp_name into v_game, v_temp from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  v_team := public.lock_game_for_member(v_game);
  perform public.assert_not_drawn(v_game);
  if v_temp is null then
    raise exception 'not_temp';
  end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception 'invalid_name';
  end if;
  if public.attendee_name_taken(v_game, v_team, v_name, p_attendee) then
    raise exception 'duplicate_name';
  end if;

  begin
    update public.attendees a
       set temp_name = v_name, name_snapshot = v_name
     where a.id = p_attendee;
  exception when unique_violation then
    raise exception 'duplicate_name';
  end;
  perform public.bump_game(v_game);
end;
$$;

-- 실행 권한: 헬퍼는 아무에게도, RPC는 authenticated에만
revoke execute on function
  public.lock_game_for_member(uuid),
  public.assert_not_drawn(uuid),
  public.clean_name(text),
  public.attendee_name_taken(uuid, uuid, text, uuid),
  public.add_attendees(uuid, uuid[], text[]),
  public.remove_attendee(uuid),
  public.remove_attendees(uuid, uuid[]),
  public.rename_temp_attendee(uuid, text)
from public, anon;

revoke execute on function
  public.lock_game_for_member(uuid),
  public.assert_not_drawn(uuid),
  public.clean_name(text),
  public.attendee_name_taken(uuid, uuid, text, uuid)
from authenticated;

grant execute on function
  public.add_attendees(uuid, uuid[], text[]),
  public.remove_attendee(uuid),
  public.remove_attendees(uuid, uuid[]),
  public.rename_temp_attendee(uuid, text)
to authenticated;

-- ═════════════════════════ Task 8: 팀 추첨 ═════════════════════════
-- 규칙
--   * 추첨 결과는 화면에서 계산하고, [라인업 짜기]에서 apply_draw로 한 번에 확정한다.
--   * 받은 id는 모두 대상 경기 소속인지 검사한다. 어긋나면 invalid_draw.
--     - p_assign: 제외되지 않은 참석자 전원을 정확히 한 번씩, 라벨은 그 경기 sides 중 하나
--     - p_slots: match_id는 그 경기 쿼터, 선수는 그 쿼터의 두 팀 중 한 팀에 배정된 사람,
--       쿼터마다 두 팀 선수 전원을 정확히 한 번씩
--   * placements.side_id는 클라이언트 값이 아니라 p_assign의 팀에서 정한다.

-- ───────────────────────── RPC: apply_draw ─────────────────────────
-- p_assign = [{attendee_id, label, order}], p_slots = [{match_id, attendee_id, role, pos, x, d}]
create function public.apply_draw(p_game uuid, p_assign jsonb, p_slots jsonb)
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

  perform public.bump_game(p_game);
end;
$$;

-- ───────────────────────── RPC: clear_draw ─────────────────────────
-- 팀 배정과 모든 쿼터의 배치를 비운다(참석자를 다시 고르기 위해)
create function public.clear_draw(p_game uuid)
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
     set side_id = null, side_order = null
   where t.game_id = p_game;

  perform public.bump_game(p_game);
end;
$$;

revoke execute on function
  public.apply_draw(uuid, jsonb, jsonb),
  public.clear_draw(uuid)
from public, anon;

grant execute on function
  public.apply_draw(uuid, jsonb, jsonb),
  public.clear_draw(uuid)
to authenticated;

-- ═════════════════════════ Task 9: 라인업 편집 ═════════════════════════
-- 규칙
--   * 받은 선수는 모두 그 경기의 제외되지 않은 참석자이고, 그 쿼터 두 팀 중 한 팀에 배정돼 있어야 한다. 아니면 invalid_slot.
--   * placements.side_id는 클라이언트 값이 아니라 참석자의 팀(attendees.side_id)에서 정한다.
--   * 한 경기의 쿼터는 30개까지: too_many_matches.

-- 내부 헬퍼: p_slots = [{attendee_id, role, pos, x, d}]를 검사해 행으로 돌려준다(쓰기는 호출 측이 한다)
create function public.parse_slots(p_game uuid, p_home uuid, p_away uuid, p_slots jsonb)
returns table (o_aid uuid, o_side uuid, o_role text, o_pos text, o_x real, o_d real)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_aid  uuid[];
  v_role text[];
  v_pos  text[];
  v_x    real[];
  v_d    real[];
begin
  if jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception 'invalid_slot';
  end if;

  begin
    select coalesce(array_agg((e ->> 'attendee_id')::uuid order by o), '{}'),
           coalesce(array_agg(e ->> 'role' order by o), '{}'),
           coalesce(array_agg(nullif(e ->> 'pos', '') order by o), '{}'),
           coalesce(array_agg((e ->> 'x')::real order by o), '{}'),
           coalesce(array_agg((e ->> 'd')::real order by o), '{}')
      into v_aid, v_role, v_pos, v_x, v_d
      from jsonb_array_elements(p_slots) with ordinality as j(e, o);
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_slot';
  end;

  -- 빈 값, 잘못된 role·포지션·좌표, 이 쿼터 두 팀의 (제외되지 않은) 참석자가 아닌 선수
  if exists (
    select 1 from unnest(v_aid, v_role, v_pos, v_x, v_d) as s(aid, role, pos, x, d)
     where s.aid is null or s.role is null or s.role not in ('field', 'bench')
        or (s.pos is not null and char_length(s.pos) > 10)
        or s.x is null or s.d is null
        or not (s.x between 0 and 100) or not (s.d between -0.05 and 1.05)
        or not exists (
          select 1 from public.attendees t
           where t.id = s.aid and t.game_id = p_game and t.excluded_at is null
             and t.side_id in (p_home, p_away)
        )
  ) then
    raise exception 'invalid_slot';
  end if;
  -- 같은 선수 중복 금지
  if (select count(distinct aid) from unnest(v_aid) as aid) <> cardinality(v_aid) then
    raise exception 'invalid_slot';
  end if;

  return query
    select s.aid, t.side_id, s.role, s.pos, s.x, s.d
      from unnest(v_aid, v_role, v_pos, v_x, v_d) as s(aid, role, pos, x, d)
      join public.attendees t on t.id = s.aid;
end;
$$;

-- ───────────────────────── RPC: save_slots ─────────────────────────
-- 받은 선수의 행만 upsert한다(드래그·교체·포지션 변경). 경기는 쿼터에서 찾는다. 새 draft_rev를 돌려준다
create function public.save_slots(p_match uuid, p_slots jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
  v_home uuid;
  v_away uuid;
  v_rev  int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select m.game_id, m.home_side_id, m.away_side_id into v_game, v_home, v_away
    from public.matches m where m.id = p_match;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);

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

  perform public.bump_game(v_game);
  select g.draft_rev into v_rev from public.games g where g.id = v_game;
  return v_rev;
end;
$$;

-- ───────────────────────── RPC: add_match ─────────────────────────
-- 맨 뒤에 쿼터를 하나 붙이고 두 팀의 배치를 함께 넣는다. 배치는 두 팀 선수 전원을 정확히 한 번씩
create function public.add_match(p_game uuid, p_home text, p_away text, p_slots jsonb)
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

revoke execute on function
  public.parse_slots(uuid, uuid, uuid, jsonb),
  public.save_slots(uuid, jsonb),
  public.add_match(uuid, text, text, jsonb)
from public, anon;

revoke execute on function public.parse_slots(uuid, uuid, uuid, jsonb) from authenticated;

grant execute on function
  public.save_slots(uuid, jsonb),
  public.add_match(uuid, text, text, jsonb)
to authenticated;

-- ═════════════════════════ Task 10: 경기 설정 바꾸기 ═════════════════════════
-- 규칙(스펙 §9.4, §9.5)
--   * 시간·장소·날짜·진행 방식(period_mode)을 바꿔도 쿼터를 더하거나 지우지 않는다. 진행 방식은 이름만 바꾼다.
--   * 추첨 뒤에는 종목·팀 수를 바꾸지 못한다: already_drawn.
--   * 추첨 전 팀 수 변경은 sides·matches를 p_fields.pairs로 새로 만든다(create_game과 같은 검사).
--   * 추첨 뒤 경기 인원(format)이 바뀌면 p_slots가 그 경기 모든 쿼터의 배치 전체를 담아야 한다.
--     쿼터마다 두 팀 선수 전원을 정확히 한 번씩, 팀마다 필드 선수는 새 인원 이하. 아니면 invalid_slot.
--     그 밖의 경우 p_slots는 null이어야 한다: invalid_slot.
--   * 모든 검사는 경기 잠금 뒤, 쓰기 전에 끝낸다.
-- 오류: not_authenticated, not_found, not_member, invalid_settings, already_drawn, invalid_pairs, invalid_slot

-- ───────────────────────── RPC: update_game_settings ─────────────────────────
-- p_fields = {starts_at, venue, sport, period_mode, format, team_count, qmin, rental, brk[, pairs]}
--   pairs는 팀 수를 바꿀 때만: 쿼터 순서대로의 [home, away] 라벨 목록
-- p_slots = null 또는 [{match_id, slots: [{attendee_id, role, pos, x, d}]}]
create function public.update_game_settings(p_game uuid, p_fields jsonb, p_slots jsonb)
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

  v_drawn := exists (select 1 from public.attendees a where a.game_id = p_game and a.side_id is not null);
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

revoke execute on function public.update_game_settings(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.update_game_settings(uuid, jsonb, jsonb) to authenticated;

-- ═════════════════════════ Task 11: 게시 · 보기 링크 ═════════════════════════
-- 규칙(스펙 §9.7)
--   * 게시는 경기 잠금 아래에서 DB 상태로 published_snapshot을 만든다. 클라이언트 값은 받지 않는다.
--   * 스냅샷에는 공개 필드만 넣는다: 경기 정보, 참석자 이름·팀, 대진, 배치.
--     uuid(참석자·선수·계정·경기·팀)·player_id·사진·메모·전화는 넣지 않는다.
--     참석자는 경기 안에서만 쓰는 불투명 key(팀 라벨 + 팀 안 순번, 예: "A3")로 가리킨다.
--   * 다시 게시하면 스냅샷을 통째로 바꾼다. share_token은 그대로다.
--   * 보기 링크는 get_shared_game만 쓴다(anon 포함). 초안 테이블은 여전히 직접 읽지 못한다.
-- 오류: not_authenticated, not_found, not_member, not_drawn

-- ───────────────────────── RPC: publish_game ─────────────────────────
-- 게시 시각을 돌려준다. published_rev = draft_rev로 "게시 안 된 변경"을 0으로 만든다
create function public.publish_game(p_game uuid)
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

  if not exists (
    select 1 from public.attendees a
     where a.game_id = p_game and a.side_id is not null and a.excluded_at is null
  ) then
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

-- ───────────────────────── RPC: get_shared_game ─────────────────────────
-- 보기 링크(/s/{token}). 로그인 없이 부른다. 게시본 스냅샷과 모임 이름만 돌려준다.
-- 없는 토큰은 null(존재 여부 외의 정보를 주지 않는다), 닫힌 링크는 {"closed": true}, 게시 전은 {"unpublished": true}
create function public.get_shared_game(p_token text)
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
  v_team   text;
begin
  select g.share_closed, g.published_snapshot, g.published_at, t.name
    into v_closed, v_snap, v_at, v_team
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
  return jsonb_build_object('team_name', v_team, 'published_at', v_at, 'snapshot', v_snap);
end;
$$;

revoke execute on function
  public.publish_game(uuid),
  public.get_shared_game(text)
from public, anon;

grant execute on function public.publish_game(uuid) to authenticated;
-- 보기 링크는 로그인 없이 연다
grant execute on function public.get_shared_game(text) to anon, authenticated;

-- ═════════════════════════ 쿼터 삭제 ═════════════════════════
-- 규칙
--   * 경기는 쿼터에서 찾는다(클라이언트가 보낸 경기 id를 믿지 않는다).
--   * 경기에는 쿼터가 하나 이상 남아야 한다: last_match.
--   * 그 쿼터의 배치도 함께 지운다(placements.match_id on delete cascade). 참석자·팀은 그대로다.
--   * 뒤 쿼터의 order_index를 하나씩 당겨 0부터 빈틈없이 유지한다.
--   * 게시본(published_snapshot)은 바꾸지 않는다. draft_rev만 올려 "게시 안 된 변경"으로 보인다.
-- 오류: not_authenticated, not_found, not_member, last_match

-- ───────────────────────── RPC: delete_match ─────────────────────────
create function public.delete_match(p_match uuid)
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

revoke execute on function public.delete_match(uuid) from public, anon;
grant execute on function public.delete_match(uuid) to authenticated;
