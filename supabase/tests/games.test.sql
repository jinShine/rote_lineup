-- 경기 스키마 · RLS · create_game 검사
-- owner가 모임을 만들고 member가 가입한 뒤, outsider·anon과 권한을 비교한다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(45);

insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'g-owner@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'g-member@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000003', 'g-outsider@test.local');

set local role authenticated;

-- ───────── 준비: 모임 2개(두 번째는 outsider 소유) ─────────
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ declare v uuid; begin
  perform set_config('t.team', public.create_team('FC 경기', 'futsal', null)::text, true);
  perform set_config('t.token', (select invite_token from public.teams where id = current_setting('t.team')::uuid), true);
  insert into public.players (team_id, display_name)
    values (current_setting('t.team')::uuid, '홍길동') returning id into v;
  perform set_config('t.p1', v::text, true);
end $$;

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
do $$ declare v uuid; begin
  perform set_config('t.team2', public.create_team('남의 모임', 'futsal', null)::text, true);
  insert into public.players (team_id, display_name)
    values (current_setting('t.team2')::uuid, '남의선수') returning id into v;
  perform set_config('t.p2', v::text, true);
end $$;

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'member: 가입');

-- ───────── create_game: 로그인 없음 ─────────
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  'P0001', 'not_authenticated', '로그인 없이 create_game → not_authenticated'
);

-- ───────── create_game: member, 3팀 ─────────
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
do $$ begin
  perform set_config('t.game', public.create_game(
    current_setting('t.team')::uuid, '2026-12-10 20:00+09', ' 상암 풋살장 ', 'futsal', 'quarter', 5, 3, 15, 120, 15,
    '[["A","B"],["B","C"],["A","C"],["A","B"],["B","C"],["A","C"]]'::jsonb
  )::text, true);
end $$;

select is(
  (select count(*)::int from public.games where id = current_setting('t.game')::uuid),
  1, 'member: create_game → games 1행(멤버는 읽을 수 있다)'
);
select results_eq(
  $$ select team_id, venue, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes,
            status, draft_rev, published_rev, version, share_closed, created_by
       from public.games where id = current_setting('t.game')::uuid $$,
  $$ values (current_setting('t.team')::uuid, '상암 풋살장'::text, 'futsal'::text, 'quarter'::text, 5, 3, 15, 120, 15,
             'draft'::text, 0, 0, 0, false, 'eeeeeeee-0000-0000-0000-000000000002'::uuid) $$,
  'games: 넘긴 값과 기본값이 저장된다(venue는 앞뒤 공백 제거)'
);
select matches(
  (select share_token from public.games where id = current_setting('t.game')::uuid),
  '^[0-9a-f]{24}$', 'games.share_token: 24자리 hex'
);
select results_eq(
  $$ select label from public.sides where game_id = current_setting('t.game')::uuid order by label $$,
  $$ values ('A'::text), ('B'), ('C') $$,
  '3팀 경기 → sides A, B, C'
);
select results_eq(
  $$ select m.order_index, h.label, a.label
       from public.matches m
       join public.sides h on h.id = m.home_side_id
       join public.sides a on a.id = m.away_side_id
      where m.game_id = current_setting('t.game')::uuid
      order by m.order_index $$,
  $$ values (0, 'A'::text, 'B'::text), (1, 'B', 'C'), (2, 'A', 'C'), (3, 'A', 'B'), (4, 'B', 'C'), (5, 'A', 'C') $$,
  'matches: p_pairs 순서대로 order_index 0..n-1'
);

-- 2팀 · 축구 · 전후반
do $$ begin
  perform set_config('t.game2', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'soccer', 'half', 11, 2, 40, 120, 15, '[["A","B"],["A","B"]]'::jsonb
  )::text, true);
end $$;
select results_eq(
  $$ select label from public.sides where game_id = current_setting('t.game2')::uuid order by label $$,
  $$ values ('A'::text), ('B') $$,
  '2팀 경기 → sides A, B'
);
select is(
  (select venue from public.games where id = current_setting('t.game2')::uuid),
  null, '빈 venue는 null'
);

-- ───────── create_game: 입력 검증 ─────────
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","C"]]'::jsonb) $$,
  'P0001', 'invalid_pairs', '2팀 경기에 없는 팀(C) → invalid_pairs'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[]'::jsonb) $$,
  'P0001', 'invalid_pairs', '빈 p_pairs → invalid_pairs'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","A"]]'::jsonb) $$,
  'P0001', 'invalid_pairs', '같은 팀끼리 → invalid_pairs'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '{"a":1}'::jsonb) $$,
  'P0001', 'invalid_pairs', '배열이 아닌 p_pairs → invalid_pairs'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'soccer', 'half', 11, 3, 40, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, '3팀 + 전후반 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'half', 5, 2, 20, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, '풋살 + 전후반 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 8, 2, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, '풋살 format 8 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'soccer', 'quarter', 10, 2, 25, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, '축구 format 10 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 4, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, 'team_count 4 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 4, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, 'quarter_minutes 4 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 601, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, 'rental_minutes 601 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 121, '[["A","B"]]'::jsonb) $$,
  '23514', null, 'break_minutes 121 → CHECK 위반'
);
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), repeat('가', 61), 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  '23514', null, 'venue 61자 → CHECK 위반'
);

-- ───────── 직접 쓰기 불가 ─────────
select throws_ok(
  $$ insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
     values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000002') $$,
  '42501', null, 'member: games 직접 insert 불가'
);
select throws_ok(
  $$ update public.games set status = 'published' where id = current_setting('t.game')::uuid $$,
  '42501', null, 'member: games 직접 update 불가'
);
select throws_ok(
  $$ insert into public.sides (game_id, label) values (current_setting('t.game2')::uuid, 'C') $$,
  '42501', null, 'member: sides 직접 insert 불가'
);
select throws_ok(
  $$ insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team')::uuid, '용병', '용병') $$,
  '42501', null, 'member: attendees 직접 insert 불가'
);
select throws_ok(
  $$ delete from public.matches where game_id = current_setting('t.game')::uuid $$,
  '42501', null, 'member: matches 직접 delete 불가'
);
select throws_ok(
  $$ update public.placements set x = 50 $$,
  '42501', null, 'member: placements 직접 update 불가'
);
select is(
  (select count(*)::int from public.matches where game_id = current_setting('t.game')::uuid),
  6, 'member: 직접 쓰기 실패 뒤에도 matches 6행'
);
select throws_ok(
  $$ select public.bump_game(current_setting('t.game')::uuid) $$,
  '42501', null, 'authenticated: bump_game 실행 불가'
);

-- ───────── outsider ─────────
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  'P0001', 'not_member', 'outsider: create_game → not_member'
);
select is(
  (select count(*)::int from public.games where team_id = current_setting('t.team')::uuid)
  + (select count(*)::int from public.sides where game_id = current_setting('t.game')::uuid)
  + (select count(*)::int from public.matches where game_id = current_setting('t.game')::uuid),
  0, 'outsider: 남의 games/sides/matches 0행'
);

-- ───────── 참석자 무결성(테이블 수준, postgres 권한) ─────────
reset role;
select throws_ok(
  $$ insert into public.attendees (game_id, team_id, player_id, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team')::uuid, current_setting('t.p2')::uuid, '남의선수') $$,
  '23503', null, '다른 모임 선수는 참석자가 될 수 없다(복합 FK)'
);
select throws_ok(
  $$ insert into public.attendees (game_id, team_id, player_id, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team2')::uuid, current_setting('t.p2')::uuid, '남의선수') $$,
  '23503', null, '참석자의 team_id는 경기의 team_id와 같아야 한다(복합 FK)'
);
select throws_ok(
  $$ insert into public.attendees (game_id, team_id, player_id, temp_name, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team')::uuid, current_setting('t.p1')::uuid, '용병', '홍길동') $$,
  '23514', null, 'player_id와 temp_name 둘 다 있으면 CHECK 위반'
);
select lives_ok(
  $$ insert into public.attendees (game_id, team_id, player_id, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team')::uuid, current_setting('t.p1')::uuid, '홍길동') $$,
  '같은 모임 선수는 참석자가 될 수 있다'
);
select throws_ok(
  $$ insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
     values (current_setting('t.game')::uuid, current_setting('t.team')::uuid, '홍길동', '홍길동') $$,
  '23505', null, '같은 경기에서 이름이 겹치면 unique 위반'
);
select lives_ok(
  $$ select public.bump_game(current_setting('t.game')::uuid) $$,
  'postgres: bump_game 실행'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.game')::uuid),
  1, 'bump_game → draft_rev + 1'
);

-- ───────── anon ─────────
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select count(*) from public.games $$, '42501', null, 'anon: games 읽기 불가');
select throws_ok($$ select count(*) from public.sides $$, '42501', null, 'anon: sides 읽기 불가');
select throws_ok($$ select count(*) from public.attendees $$, '42501', null, 'anon: attendees 읽기 불가');
select throws_ok($$ select count(*) from public.matches $$, '42501', null, 'anon: matches 읽기 불가');
select throws_ok($$ select count(*) from public.placements $$, '42501', null, 'anon: placements 읽기 불가');
select throws_ok(
  $$ select public.create_game(current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb) $$,
  '42501', null, 'anon: create_game 실행 불가'
);

select * from finish();
rollback;
