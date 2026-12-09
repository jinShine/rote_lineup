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
  -- 보기 링크 토큰. invite_token과 같은 방식(24자리 hex)
  share_token        text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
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
