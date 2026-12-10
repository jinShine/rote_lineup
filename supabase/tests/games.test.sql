-- 경기 스키마 · RLS · create_game 검사
-- owner가 모임을 만들고 member가 가입한 뒤, outsider·anon과 권한을 비교한다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(219);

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
  '^[0-9a-f]{32}$', 'games.share_token: 32자리 hex'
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

-- ───────── 참석자 RPC: add_attendees · remove_attendee · rename_temp_attendee ─────────
-- 준비(postgres): 2팀 경기 하나, 팀원 김철수, 보관된 팀원 보관선수
do $$ declare v uuid; begin
  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v;
  perform set_config('t.game3', v::text, true);
  insert into public.sides (game_id, label) values (v, 'A'), (v, 'B');
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김철수') returning id into v;
  perform set_config('t.p3', v::text, true);
  insert into public.players (team_id, display_name, archived_at) values (current_setting('t.team')::uuid, '보관선수', now()) returning id into v;
  perform set_config('t.p4', v::text, true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p1')::uuid], '{}') $$,
  'P0001', 'not_authenticated', '로그인 없이 add_attendees → not_authenticated'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.add_attendees(
     current_setting('t.game3')::uuid,
     array[current_setting('t.p1')::uuid, current_setting('t.p3')::uuid, current_setting('t.p1')::uuid],
     array[' 용병1 '])),
  3, 'member: add_attendees → 팀원 2명 + 임시 1명 추가(같은 id 두 번은 한 번만)'
);
select results_eq(
  $$ select player_id, temp_name, name_snapshot from public.attendees
      where game_id = current_setting('t.game3')::uuid order by name_snapshot $$,
  $$ values (current_setting('t.p3')::uuid, null::text, '김철수'::text),
            (null::uuid, '용병1'::text, '용병1'::text),
            (current_setting('t.p1')::uuid, null::text, '홍길동'::text) $$,
  'attendees: 팀원은 현재 표시 이름으로, 임시 이름은 앞뒤 공백을 떼고 저장'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.game3')::uuid),
  1, 'add_attendees → bump_game(draft_rev + 1)'
);
select is(
  (select count(*)::int from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p1')::uuid], '{}')),
  0, '이미 참석 중인 팀원 추가는 무시한다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.game3')::uuid),
  1, '아무도 추가되지 않으면 draft_rev는 그대로'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p2')::uuid], '{}') $$,
  'P0001', 'invalid_player', '다른 모임 선수 id → invalid_player'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p4')::uuid], '{}') $$,
  'P0001', 'invalid_player', '보관된 선수 id → invalid_player'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[gen_random_uuid()], '{}') $$,
  'P0001', 'invalid_player', '없는 선수 id → invalid_player'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['김철수']) $$,
  'P0001', 'duplicate_name', '임시 이름이 팀원 이름과 같음 → duplicate_name'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['보관선수']) $$,
  'P0001', 'duplicate_name', '임시 이름이 보관된 팀원 이름과 같음 → duplicate_name'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['용병1']) $$,
  'P0001', 'duplicate_name', '임시 이름이 참석자 이름과 같음 → duplicate_name'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['용병2', '용병2']) $$,
  'P0001', 'duplicate_name', '같은 요청 안의 임시 이름 중복 → duplicate_name'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['  ']) $$,
  'P0001', 'invalid_name', '빈 임시 이름 → invalid_name'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array[repeat('가', 31)]) $$,
  'P0001', 'invalid_name', '31자 임시 이름 → invalid_name'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.game3')::uuid),
  3, '실패한 add_attendees는 아무것도 남기지 않는다'
);
select throws_ok(
  $$ select * from public.add_attendees(gen_random_uuid(), '{}', array['용병9']) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);

-- rename_temp_attendee
do $$ begin
  perform set_config('t.att_temp', (select id::text from public.attendees where game_id = current_setting('t.game3')::uuid and temp_name = '용병1'), true);
  perform set_config('t.att_p1', (select id::text from public.attendees where game_id = current_setting('t.game3')::uuid and player_id = current_setting('t.p1')::uuid), true);
  perform set_config('t.att_p3', (select id::text from public.attendees where game_id = current_setting('t.game3')::uuid and player_id = current_setting('t.p3')::uuid), true);
end $$;
select lives_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, ' 용병A ') $$,
  'member: 임시 선수 이름 수정'
);
select results_eq(
  $$ select temp_name, name_snapshot from public.attendees where id = current_setting('t.att_temp')::uuid $$,
  $$ values ('용병A'::text, '용병A'::text) $$,
  'rename_temp_attendee → temp_name과 name_snapshot이 함께 바뀐다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.game3')::uuid),
  2, 'rename_temp_attendee → bump_game'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, '김철수') $$,
  'P0001', 'duplicate_name', '이름 수정: 팀원 이름과 같음 → duplicate_name'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, '') $$,
  'P0001', 'invalid_name', '이름 수정: 빈 이름 → invalid_name'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_p1')::uuid, '길동이') $$,
  'P0001', 'not_temp', '저장된 팀원 참석자 이름 수정 → not_temp'
);
select throws_ok(
  $$ select public.rename_temp_attendee(gen_random_uuid(), '아무개') $$,
  'P0001', 'not_found', '없는 참석자 이름 수정 → not_found'
);

-- remove_attendee
select lives_ok(
  $$ select public.remove_attendee(current_setting('t.att_p3')::uuid) $$,
  'member: 참석자 빼기'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.game3')::uuid),
  2, 'remove_attendee → 1행 줄어든다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.game3')::uuid),
  3, 'remove_attendee → bump_game'
);
select throws_ok(
  $$ select public.remove_attendee(gen_random_uuid()) $$,
  'P0001', 'not_found', '없는 참석자 빼기 → not_found'
);

-- outsider: 남의 경기·참석자
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['침입자']) $$,
  'P0001', 'not_member', 'outsider: add_attendees → not_member'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p2')::uuid], '{}') $$,
  'P0001', 'not_member', 'outsider: 자기 선수를 남의 경기에 추가 → not_member'
);
select throws_ok(
  $$ select public.remove_attendee(current_setting('t.att_p1')::uuid) $$,
  'P0001', 'not_member', 'outsider: remove_attendee → not_member'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, '침입자') $$,
  'P0001', 'not_member', 'outsider: rename_temp_attendee → not_member'
);

-- 추첨 뒤: 한 명이라도 side_id가 있으면 참석자를 바꿀 수 없다
reset role;
update public.attendees set side_id = (select id from public.sides where game_id = current_setting('t.game3')::uuid and label = 'A')
 where id = current_setting('t.att_p1')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, array[current_setting('t.p3')::uuid], '{}') $$,
  'P0001', 'already_drawn', '추첨 뒤 add_attendees → already_drawn'
);
select throws_ok(
  $$ select public.remove_attendee(current_setting('t.att_temp')::uuid) $$,
  'P0001', 'already_drawn', '추첨 뒤 remove_attendee → already_drawn'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, '용병B') $$,
  'P0001', 'already_drawn', '추첨 뒤 rename_temp_attendee → already_drawn'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.game3')::uuid),
  2, '추첨 뒤 실패한 호출은 참석자를 바꾸지 않는다'
);
reset role;

-- ───────── 추첨: apply_draw · clear_draw ─────────
-- 준비(postgres): 3팀 경기 G(참석자 6명 + 제외된 1명, 쿼터 A-B, B-C)와 다른 경기 H(참석자 1명, 쿼터 1개)
reset role;
do $$ declare v_g uuid; v_h uuid; v_a uuid; v_b uuid; v_c uuid; v_m0 uuid; v_m1 uuid; v_hm uuid; v_ha uuid; v_hb uuid; begin
  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 3, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_g;
  insert into public.sides (game_id, label) values (v_g, 'A') returning id into v_a;
  insert into public.sides (game_id, label) values (v_g, 'B') returning id into v_b;
  insert into public.sides (game_id, label) values (v_g, 'C') returning id into v_c;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 0, v_a, v_b) returning id into v_m0;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 1, v_b, v_c) returning id into v_m1;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    select v_g, current_setting('t.team')::uuid, n, n from unnest(array['추1', '추2', '추3', '추4', '추5', '추6']) n;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, excluded_at)
    values (v_g, current_setting('t.team')::uuid, '제외', '제외', now());

  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_h;
  insert into public.sides (game_id, label) values (v_h, 'A') returning id into v_ha;
  insert into public.sides (game_id, label) values (v_h, 'B') returning id into v_hb;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_h, 0, v_ha, v_hb) returning id into v_hm;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot) values (v_h, current_setting('t.team')::uuid, '남1', '남1');

  perform set_config('t.dg', v_g::text, true);
  perform set_config('t.hm', v_hm::text, true);
  perform set_config('t.ha', (select id::text from public.attendees where game_id = v_h), true);
  perform set_config('t.excl', (select id::text from public.attendees where game_id = v_g and excluded_at is not null), true);
  -- 정상 입력: 추1·추2 → A, 추3·추4 → B, 추5·추6 → C
  perform set_config('t.assign', (
    select jsonb_agg(jsonb_build_object(
      'attendee_id', a.id,
      'label', case when a.name_snapshot in ('추1', '추2') then 'A' when a.name_snapshot in ('추3', '추4') then 'B' else 'C' end,
      'order', case when a.name_snapshot in ('추1', '추3', '추5') then 0 else 1 end
    ) order by a.name_snapshot)
    from public.attendees a where a.game_id = v_g and a.excluded_at is null
  )::text, true);
  -- 슬롯: 쿼터 0(A-B)에 추1~추4, 쿼터 1(B-C)에 추3~추6. 첫 원소는 (쿼터 0, 추1)
  perform set_config('t.slots', (
    select jsonb_agg(jsonb_build_object(
      'match_id', s.mid, 'attendee_id', a.id, 'role', 'field', 'pos', 'DF', 'x', 50, 'd', 0.4
    ) order by s.ord, a.name_snapshot)
    from (values (v_m0, 0, array['추1', '추2', '추3', '추4']), (v_m1, 1, array['추3', '추4', '추5', '추6'])) as s(mid, ord, names)
    join public.attendees a on a.game_id = v_g and a.name_snapshot = any (s.names)
  )::text, true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb, current_setting('t.slots')::jsonb) $$,
  'P0001', 'not_authenticated', '로그인 없이 apply_draw → not_authenticated'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb, current_setting('t.slots')::jsonb) $$,
  'P0001', 'not_member', 'outsider: apply_draw → not_member'
);
select throws_ok(
  $$ select public.clear_draw(current_setting('t.dg')::uuid) $$,
  'P0001', 'not_member', 'outsider: clear_draw → not_member'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb - 0, current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 참석자 하나가 빠짐 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid,
       current_setting('t.assign')::jsonb || (current_setting('t.assign')::jsonb -> 0), current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 같은 참석자 두 번 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid,
       jsonb_set(current_setting('t.assign')::jsonb, '{0,attendee_id}', to_jsonb(current_setting('t.ha'))), current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 다른 경기 참석자 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid,
       current_setting('t.assign')::jsonb || jsonb_build_array(jsonb_build_object('attendee_id', current_setting('t.excl'), 'label', 'A', 'order', 2)),
       current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 제외된 참석자 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid,
       jsonb_set(current_setting('t.assign')::jsonb, '{0,label}', '"D"'), current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 없는 팀 라벨 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid,
       jsonb_set(current_setting('t.assign')::jsonb, '{0,attendee_id}', '"not-a-uuid"'), current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign에 uuid가 아닌 값 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, '{}'::jsonb, current_setting('t.slots')::jsonb) $$,
  'P0001', 'invalid_draw', 'p_assign이 배열이 아님 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,match_id}', to_jsonb(current_setting('t.hm')))) $$,
  'P0001', 'invalid_draw', 'p_slots에 다른 경기의 match_id → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,attendee_id}', to_jsonb(current_setting('t.ha')))) $$,
  'P0001', 'invalid_draw', 'p_slots에 다른 경기 참석자 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,attendee_id}',
         to_jsonb((select id::text from public.attendees where game_id = current_setting('t.dg')::uuid and name_snapshot = '추5')))) $$,
  'P0001', 'invalid_draw', 'p_slots: C팀 선수를 A-B 쿼터에 배치 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb, current_setting('t.slots')::jsonb - 0) $$,
  'P0001', 'invalid_draw', 'p_slots에 쿼터 선수 하나가 빠짐 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       current_setting('t.slots')::jsonb || (current_setting('t.slots')::jsonb -> 0)) $$,
  'P0001', 'invalid_draw', 'p_slots에 같은 쿼터·선수 두 번 → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,role}', '"keeper"')) $$,
  'P0001', 'invalid_draw', 'p_slots에 잘못된 role → invalid_draw'
);
select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,x}', '500')) $$,
  'P0001', 'invalid_draw', 'p_slots에 범위 밖 좌표 → invalid_draw'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.dg')::uuid and side_id is not null)
  + (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id where m.game_id = current_setting('t.dg')::uuid)
  + (select draft_rev from public.games where id = current_setting('t.dg')::uuid),
  0, '실패한 apply_draw는 아무것도 바꾸지 않는다'
);

select lives_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb, current_setting('t.slots')::jsonb) $$,
  'member: apply_draw 성공'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.dg')::uuid),
  1, 'apply_draw → draft_rev + 1'
);
select results_eq(
  $$ select a.name_snapshot, s.label, a.side_order from public.attendees a
       left join public.sides s on s.id = a.side_id
      where a.game_id = current_setting('t.dg')::uuid order by a.name_snapshot $$,
  $$ values ('제외'::text, null::text, null::int), ('추1', 'A', 0), ('추2', 'A', 1), ('추3', 'B', 0), ('추4', 'B', 1), ('추5', 'C', 0), ('추6', 'C', 1) $$,
  'apply_draw: 참석자에 팀과 순서가 저장되고 제외된 참석자는 팀이 없다'
);
select is(
  (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id
     join public.attendees a on a.id = p.attendee_id
    where m.game_id = current_setting('t.dg')::uuid and p.side_id = a.side_id),
  8, 'apply_draw: placements 8행, side_id는 참석자의 팀'
);
select lives_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, current_setting('t.assign')::jsonb,
       jsonb_set(current_setting('t.slots')::jsonb, '{0,role}', '"bench"')) $$,
  'member: apply_draw 다시 실행'
);
select results_eq(
  $$ select count(*)::int, count(*) filter (where role = 'bench')::int
       from public.placements p join public.matches m on m.id = p.match_id
      where m.game_id = current_setting('t.dg')::uuid $$,
  $$ values (8, 1) $$,
  '다시 apply_draw → 기존 placements를 지우고 새로 넣는다'
);
select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.dg')::uuid, '{}', array['늦참']) $$,
  'P0001', 'already_drawn', '추첨 뒤 add_attendees → already_drawn'
);

select lives_ok($$ select public.clear_draw(current_setting('t.dg')::uuid) $$, 'member: clear_draw');
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.dg')::uuid and (side_id is not null or side_order is not null))
  + (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id where m.game_id = current_setting('t.dg')::uuid),
  0, 'clear_draw → 팀 배정과 placements가 비워진다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.dg')::uuid),
  3, 'clear_draw → draft_rev + 1'
);
select lives_ok(
  $$ select * from public.add_attendees(current_setting('t.dg')::uuid, '{}', array['늦참']) $$,
  'clear_draw 뒤에는 참석자를 다시 바꿀 수 있다'
);
reset role;

-- ───────── 라인업: save_slots · add_match (Task 9) ─────────
-- 준비(postgres): 3팀 경기 L(A: 라1·라2, B: 라3·라4, C: 라5, A팀이지만 제외된 라제), 쿼터 0(A-B) 배치 4행
reset role;
do $$ declare v_g uuid; v_a uuid; v_b uuid; v_c uuid; v_m0 uuid; begin
  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 3, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_g;
  insert into public.sides (game_id, label) values (v_g, 'A') returning id into v_a;
  insert into public.sides (game_id, label) values (v_g, 'B') returning id into v_b;
  insert into public.sides (game_id, label) values (v_g, 'C') returning id into v_c;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 0, v_a, v_b) returning id into v_m0;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (v_g, current_setting('t.team')::uuid, '라1', '라1', v_a, 0),
           (v_g, current_setting('t.team')::uuid, '라2', '라2', v_a, 1),
           (v_g, current_setting('t.team')::uuid, '라3', '라3', v_b, 0),
           (v_g, current_setting('t.team')::uuid, '라4', '라4', v_b, 1),
           (v_g, current_setting('t.team')::uuid, '라5', '라5', v_c, 0);
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order, excluded_at)
    values (v_g, current_setting('t.team')::uuid, '라제', '라제', v_a, 2, now());
  -- 라2는 일부러 배치가 없다(upsert의 insert 경로 검사)
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select v_m0, a.side_id, a.id, 'field', 'DF', 50, 0.4
      from public.attendees a where a.game_id = v_g and a.name_snapshot in ('라1', '라3', '라4');
  perform set_config('t.lg', v_g::text, true);
  perform set_config('t.lm0', v_m0::text, true);
  perform set_config('t.lsb', v_b::text, true);
  perform set_config('t.l1', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라1'), true);
  perform set_config('t.l2', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라2'), true);
  perform set_config('t.l3', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라3'), true);
  perform set_config('t.l4', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라4'), true);
  perform set_config('t.l5', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라5'), true);
  perform set_config('t.lx', (select id::text from public.attendees where game_id = v_g and name_snapshot = '라제'), true);
  -- 정상 입력 한 행: 라1을 FW로 옮긴다. side_id는 일부러 B팀 값을 넣는다(무시되어야 한다)
  perform set_config('t.lslot', jsonb_build_array(jsonb_build_object(
    'attendee_id', (select id from public.attendees where game_id = v_g and name_snapshot = '라1'),
    'side_id', v_b, 'role', 'field', 'pos', 'FW', 'x', 30, 'd', 0.8
  ))::text, true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, current_setting('t.lslot')::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'not_authenticated', '로그인 없이 save_slots → not_authenticated'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, current_setting('t.lslot')::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'not_member', 'outsider: save_slots → not_member'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'C', '[]'::jsonb, (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'not_member', 'outsider: add_match → not_member'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.save_slots('00000000-0000-0000-0000-000000000000'::uuid, current_setting('t.lslot')::jsonb, (select m.version from public.matches m where m.id = '00000000-0000-0000-0000-000000000000'::uuid)) $$,
  'P0001', 'not_found', '없는 쿼터 save_slots → not_found'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid,
       jsonb_set(current_setting('t.lslot')::jsonb, '{0,attendee_id}', to_jsonb(current_setting('t.l5'))), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 이 쿼터에 없는 팀(C) 선수 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid,
       jsonb_set(current_setting('t.lslot')::jsonb, '{0,attendee_id}', to_jsonb(current_setting('t.ha'))), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 다른 경기 참석자 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid,
       jsonb_set(current_setting('t.lslot')::jsonb, '{0,attendee_id}', to_jsonb(current_setting('t.lx'))), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 제외된 참석자 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid,
       jsonb_set(current_setting('t.lslot')::jsonb, '{0,attendee_id}', '"not-a-uuid"'), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: uuid가 아닌 값 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid,
       current_setting('t.lslot')::jsonb || current_setting('t.lslot')::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 같은 선수 두 번 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, jsonb_set(current_setting('t.lslot')::jsonb, '{0,role}', '"keeper"'), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 잘못된 role → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, jsonb_set(current_setting('t.lslot')::jsonb, '{0,pos}', '"ABCDEFGHIJK"'), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 10자 넘는 포지션 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, jsonb_set(current_setting('t.lslot')::jsonb, '{0,x}', '101'), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: x 범위 밖 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, jsonb_set(current_setting('t.lslot')::jsonb, '{0,d}', '1.2'), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: d 범위 밖 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, '{}'::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 배열이 아님 → invalid_slot'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, '[]'::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  'P0001', 'invalid_slot', 'save_slots: 빈 배열 → invalid_slot'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.lg')::uuid)
  + (select count(*)::int from public.placements where match_id = current_setting('t.lm0')::uuid and position_label <> 'DF'),
  0, '실패한 save_slots는 아무것도 바꾸지 않는다'
);

select is(
  public.save_slots(current_setting('t.lm0')::uuid, current_setting('t.lslot')::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)),
  1, 'member: save_slots 성공 → 새 쿼터 version(1)을 돌려준다'
);
select results_eq(
  $$ select p.role, p.position_label, p.x, p.d, s.label from public.placements p join public.sides s on s.id = p.side_id
      where p.match_id = current_setting('t.lm0')::uuid and p.attendee_id = current_setting('t.l1')::uuid $$,
  $$ values ('field'::text, 'FW'::text, 30::real, 0.8::real, 'A'::text) $$,
  'save_slots: 받은 행만 고치고 side_id는 참석자의 팀(A)에서 정한다'
);
select is(
  public.save_slots(current_setting('t.lm0')::uuid, jsonb_build_array(
    jsonb_build_object('attendee_id', current_setting('t.l2'), 'role', 'bench', 'pos', null, 'x', 0, 'd', 0),
    jsonb_build_object('attendee_id', current_setting('t.l3'), 'role', 'field', 'pos', '', 'x', 70, 'd', 0.3)
  ), (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)),
  2, 'member: 여러 행 save_slots(배치 없던 선수 포함) 성공'
);
select results_eq(
  $$ select a.name_snapshot, p.role, p.position_label, s.label from public.placements p
       join public.attendees a on a.id = p.attendee_id join public.sides s on s.id = p.side_id
      where p.match_id = current_setting('t.lm0')::uuid order by a.name_snapshot $$,
  $$ values ('라1'::text, 'field'::text, 'FW'::text, 'A'::text), ('라2', 'bench', null, 'A'), ('라3', 'field', null, 'B'), ('라4', 'field', 'DF', 'B') $$,
  'save_slots: 없던 행은 새로 넣고(upsert), 빈 포지션은 null'
);

-- add_match
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'B', '[]'::jsonb, (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'invalid_pairs', 'add_match: 같은 팀끼리 → invalid_pairs'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'D', '[]'::jsonb, (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'invalid_pairs', 'add_match: 없는 팀 라벨 → invalid_pairs'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'C', jsonb_build_array(
       jsonb_build_object('attendee_id', current_setting('t.l3'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03),
       jsonb_build_object('attendee_id', current_setting('t.l4'), 'role', 'field', 'pos', 'DF', 'x', 50, 'd', 0.4),
       jsonb_build_object('attendee_id', current_setting('t.l1'), 'role', 'field', 'pos', 'FW', 'x', 50, 'd', 0.8)), (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'invalid_slot', 'add_match: B-C 쿼터에 A팀 선수 → invalid_slot'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'C', jsonb_build_array(
       jsonb_build_object('attendee_id', current_setting('t.l3'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03),
       jsonb_build_object('attendee_id', current_setting('t.l5'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03)), (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'invalid_slot', 'add_match: 두 팀 선수 중 한 명이 빠짐 → invalid_slot'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'B', 'C', jsonb_build_array(
       jsonb_build_object('attendee_id', current_setting('t.l3'), 'role', 'field', 'pos', 'GK', 'x', 500, 'd', 0.03),
       jsonb_build_object('attendee_id', current_setting('t.l4'), 'role', 'field', 'pos', 'DF', 'x', 50, 'd', 0.4),
       jsonb_build_object('attendee_id', current_setting('t.l5'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03)), (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'invalid_slot', 'add_match: 범위 밖 좌표 → invalid_slot'
);
select is(
  (select count(*)::int from public.matches where game_id = current_setting('t.lg')::uuid)
  + (select draft_rev from public.games where id = current_setting('t.lg')::uuid),
  1 + 2, '실패한 add_match는 쿼터도 draft_rev도 바꾸지 않는다'
);
select lives_ok(
  $$ select set_config('t.lm1', public.add_match(current_setting('t.lg')::uuid, 'B', 'C', jsonb_build_array(
       jsonb_build_object('attendee_id', current_setting('t.l3'), 'side_id', current_setting('t.lsb'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03),
       jsonb_build_object('attendee_id', current_setting('t.l4'), 'role', 'bench', 'pos', null, 'x', 0, 'd', 0),
       jsonb_build_object('attendee_id', current_setting('t.l5'), 'role', 'field', 'pos', 'GK', 'x', 50, 'd', 0.03)), (select g.version from public.games g where g.id = current_setting('t.lg')::uuid))::text, true) $$,
  'member: add_match 성공'
);
select results_eq(
  $$ select m.order_index, h.label, a.label from public.matches m
       join public.sides h on h.id = m.home_side_id join public.sides a on a.id = m.away_side_id
      where m.id = current_setting('t.lm1')::uuid $$,
  $$ values (1, 'B'::text, 'C'::text) $$,
  'add_match: 새 쿼터는 맨 뒤 order_index(1)에 붙는다'
);
select results_eq(
  $$ select a.name_snapshot, p.role, s.label from public.placements p
       join public.attendees a on a.id = p.attendee_id join public.sides s on s.id = p.side_id
      where p.match_id = current_setting('t.lm1')::uuid order by a.name_snapshot $$,
  $$ values ('라3'::text, 'field'::text, 'B'::text), ('라4', 'bench', 'B'), ('라5', 'field', 'C') $$,
  'add_match: 두 팀 배치가 함께 저장되고 side_id는 참석자의 팀'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.lg')::uuid),
  3, 'add_match → draft_rev + 1'
);

-- 쿼터 30개 제한
reset role;
insert into public.matches (game_id, order_index, home_side_id, away_side_id)
select current_setting('t.lg')::uuid, i, h.id, a.id
  from generate_series(2, 29) as i
  join public.sides h on h.game_id = current_setting('t.lg')::uuid and h.label = 'A'
  join public.sides a on a.game_id = current_setting('t.lg')::uuid and a.label = 'B';
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'A', 'B', '[]'::jsonb, (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  'P0001', 'too_many_matches', '쿼터 30개에서 add_match → too_many_matches'
);
reset role;

-- ───────── 경기 설정: update_game_settings (Task 10) ─────────
-- 준비(postgres)
--   SG: 풋살 5대5 · 2팀 · 쿼터 2개(A-B), 추첨 완료. A: 설1~설5, B: 설6~설10, 전원 필드 배치
--   SN: 풋살 5대5 · 2팀 · 쿼터 1개, 추첨 전(참석자 2명)
reset role;
do $$ declare v_g uuid; v_a uuid; v_b uuid; v_m0 uuid; v_m1 uuid; v_n uuid; v_na uuid; v_nb uuid; begin
  insert into public.games (team_id, starts_at, venue, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, '2026-12-20 19:00+09', '상암', 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_g;
  insert into public.sides (game_id, label) values (v_g, 'A') returning id into v_a;
  insert into public.sides (game_id, label) values (v_g, 'B') returning id into v_b;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 0, v_a, v_b) returning id into v_m0;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 1, v_a, v_b) returning id into v_m1;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    select v_g, current_setting('t.team')::uuid, '설' || i, '설' || i, case when i <= 5 then v_a else v_b end, (i - 1) % 5
      from generate_series(1, 10) as i;
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select m.id, a.side_id, a.id, 'field', 'DF', 50, 0.4
      from public.attendees a cross join (values (v_m0), (v_m1)) as m(id)
     where a.game_id = v_g;

  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, '2026-12-21 19:00+09', 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_n;
  insert into public.sides (game_id, label) values (v_n, 'A') returning id into v_na;
  insert into public.sides (game_id, label) values (v_n, 'B') returning id into v_nb;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_n, 0, v_na, v_nb);
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (v_n, current_setting('t.team')::uuid, '전1', '전1'), (v_n, current_setting('t.team')::uuid, '전2', '전2');

  perform set_config('t.sg', v_g::text, true);
  perform set_config('t.sn', v_n::text, true);
  perform set_config('t.sm0', v_m0::text, true);
  -- 현재 설정 그대로인 p_fields
  perform set_config('t.sf', jsonb_build_object(
    'starts_at', '2026-12-20T19:00:00+09:00', 'venue', '상암', 'sport', 'futsal', 'period_mode', 'quarter',
    'format', 5, 'team_count', 2, 'qmin', 15, 'rental', 120, 'brk', 15
  )::text, true);
  perform set_config('t.snf', jsonb_build_object(
    'starts_at', '2026-12-21T19:00:00+09:00', 'venue', null, 'sport', 'futsal', 'period_mode', 'quarter',
    'format', 5, 'team_count', 2, 'qmin', 15, 'rental', 120, 'brk', 15
  )::text, true);
  -- 5대5 → 4대4 배치: 쿼터마다 팀별 side_order 4(설5·설10)를 벤치로. 쿼터 순서대로
  perform set_config('t.s4', (
    select jsonb_agg(jsonb_build_object('match_id', m.id, 'slots', (
      select jsonb_agg(jsonb_build_object(
        'attendee_id', a.id,
        'role', case when a.side_order = 4 then 'bench' else 'field' end,
        'pos', case when a.side_order = 4 then null else 'DF' end,
        'x', case when a.side_order = 4 then 0 else 40 end,
        'd', case when a.side_order = 4 then 0 else 0.4 end
      ) order by a.name_snapshot)
      from public.attendees a where a.game_id = v_g
    )) order by m.order_index)
    from public.matches m where m.game_id = v_g
  )::text, true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb, null) $$,
  'P0001', 'not_authenticated', '로그인 없이 update_game_settings → not_authenticated'
);
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb, null) $$,
  'P0001', 'not_member', 'outsider: update_game_settings → not_member'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.update_game_settings('00000000-0000-0000-0000-000000000000'::uuid, current_setting('t.sf')::jsonb, null) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);

-- 추첨 뒤 종목·팀 수 변경
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid,
       current_setting('t.sf')::jsonb || '{"sport":"soccer","format":11}', null) $$,
  'P0001', 'already_drawn', '추첨 뒤 종목 변경 → already_drawn'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid,
       current_setting('t.sf')::jsonb || '{"team_count":3,"pairs":[["A","B"],["B","C"],["A","C"]]}', null) $$,
  'P0001', 'already_drawn', '추첨 뒤 팀 수 변경 → already_drawn'
);

-- 값 검증
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, '[]'::jsonb, null) $$,
  'P0001', 'invalid_settings', 'p_fields가 객체가 아님 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb - 'qmin', null) $$,
  'P0001', 'invalid_settings', '필드 누락 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":9}', null) $$,
  'P0001', 'invalid_settings', '풋살에 9대9 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"period_mode":"half"}', null) $$,
  'P0001', 'invalid_settings', '풋살 전후반 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"qmin":3}', null) $$,
  'P0001', 'invalid_settings', '쿼터 길이 범위 밖 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"rental":"abc"}', null) $$,
  'P0001', 'invalid_settings', '숫자가 아닌 대관 시간 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"starts_at":"not-a-date"}', null) $$,
  'P0001', 'invalid_settings', '날짜 형식 오류 → invalid_settings'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid,
       current_setting('t.sf')::jsonb || jsonb_build_object('venue', repeat('가', 61)), null) $$,
  'P0001', 'invalid_settings', '61자 장소 → invalid_settings'
);

-- 추첨 뒤 경기 인원 변경: p_slots 검증
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}', null) $$,
  'P0001', 'invalid_slot', '추첨 뒤 인원 변경인데 p_slots 없음 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       current_setting('t.s4')::jsonb - 1) $$,
  'P0001', 'invalid_slot', 'p_slots에 쿼터 하나가 빠짐 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{1,match_id}', to_jsonb(current_setting('t.sm0')))) $$,
  'P0001', 'invalid_slot', 'p_slots에 같은 쿼터 두 번 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{1,match_id}', to_jsonb(current_setting('t.hm')))) $$,
  'P0001', 'invalid_slot', 'p_slots에 다른 경기 쿼터 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{1,match_id}', '"not-a-uuid"')) $$,
  'P0001', 'invalid_slot', 'p_slots의 match_id가 uuid가 아님 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{0,slots,0,attendee_id}', to_jsonb(current_setting('t.ha')))) $$,
  'P0001', 'invalid_slot', 'p_slots에 다른 경기 참석자 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{0,slots}', (current_setting('t.s4')::jsonb #> '{0,slots}') - 0)) $$,
  'P0001', 'invalid_slot', 'p_slots 한 쿼터에서 선수 한 명이 빠짐 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       jsonb_set(current_setting('t.s4')::jsonb, '{0,slots,1,role}', '"field"')) $$,
  'P0001', 'invalid_slot', '새 인원(4)보다 필드 선수가 많음 → invalid_slot'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb, current_setting('t.s4')::jsonb) $$,
  'P0001', 'invalid_slot', '인원을 바꾸지 않는데 p_slots를 보냄 → invalid_slot'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.sg')::uuid)
  + (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id
      where m.game_id = current_setting('t.sg')::uuid and p.role = 'bench'),
  0, '실패한 update_game_settings는 아무것도 바꾸지 않는다'
);

-- 시간 변경: 쿼터를 지우지도 더하지도 않는다(스펙 §9.4)
select lives_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid,
       current_setting('t.sf')::jsonb || '{"qmin":40,"rental":60,"brk":0,"venue":" 난지 ","starts_at":"2026-12-27T20:30:00+09:00"}', null) $$,
  'member: 시간·장소·날짜 변경 성공'
);
select results_eq(
  $$ select quarter_minutes, rental_minutes, break_minutes, venue, starts_at, format, draft_rev
       from public.games where id = current_setting('t.sg')::uuid $$,
  $$ values (40, 60, 0, '난지'::text, '2026-12-27 20:30+09'::timestamptz, 5, 1) $$,
  '시간·장소·날짜가 저장되고 draft_rev + 1'
);
select is(
  (select count(*)::int from public.matches where game_id = current_setting('t.sg')::uuid),
  2, '시간을 줄여도 쿼터 수(2)는 그대로'
);
select is(
  (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id
    where m.game_id = current_setting('t.sg')::uuid and p.role = 'field'),
  20, '시간 변경은 배치를 바꾸지 않는다'
);

-- 추첨 뒤 경기 인원 변경 5 → 4
select lives_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, current_setting('t.sf')::jsonb || '{"format":4}',
       current_setting('t.s4')::jsonb) $$,
  'member: 추첨 뒤 인원 변경(5→4) 성공'
);
select results_eq(
  $$ select m.order_index, s.label, count(*) filter (where p.role = 'field')::int, count(*) filter (where p.role = 'bench')::int
       from public.placements p join public.matches m on m.id = p.match_id join public.sides s on s.id = p.side_id
      where m.game_id = current_setting('t.sg')::uuid
      group by m.order_index, s.label order by m.order_index, s.label $$,
  $$ values (0, 'A'::text, 4, 1), (0, 'B', 4, 1), (1, 'A', 4, 1), (1, 'B', 4, 1) $$,
  '인원 변경: 쿼터·팀마다 필드 4 + 벤치 1'
);
select results_eq(
  $$ select format, (select count(*)::int from public.attendees where game_id = current_setting('t.sg')::uuid and side_id is not null)
       from public.games where id = current_setting('t.sg')::uuid $$,
  $$ values (4, 10) $$,
  '인원 변경: format 4, 팀 배정(10명)은 그대로'
);

-- 추첨 전: 팀 수 변경은 sides·matches를 새로 만든다
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid, current_setting('t.snf')::jsonb || '{"team_count":3}', null) $$,
  'P0001', 'invalid_pairs', '팀 수 변경에 pairs 없음 → invalid_pairs'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"team_count":3,"pairs":[["A","D"]]}', null) $$,
  'P0001', 'invalid_pairs', '없는 팀 라벨(D) → invalid_pairs'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"pairs":[["A","B"]]}', null) $$,
  'P0001', 'invalid_pairs', '팀 수를 바꾸지 않는데 pairs를 보냄 → invalid_pairs'
);
select lives_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"team_count":3,"pairs":[["A","B"],["B","C"],["A","C"]]}', null) $$,
  'member: 추첨 전 팀 수 변경(2→3) 성공'
);
select results_eq(
  $$ select m.order_index, h.label, a.label from public.matches m
       join public.sides h on h.id = m.home_side_id join public.sides a on a.id = m.away_side_id
      where m.game_id = current_setting('t.sn')::uuid order by m.order_index $$,
  $$ values (0, 'A'::text, 'B'::text), (1, 'B', 'C'), (2, 'A', 'C') $$,
  '팀 수 변경: sides A·B·C와 pairs대로 새 쿼터'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.sn')::uuid),
  2, '팀 수 변경: 참석자는 그대로'
);

-- 추첨 전: 종목 변경. 포맷이 새 종목에 맞아야 한다
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"team_count":3,"sport":"soccer"}', null) $$,
  'P0001', 'invalid_settings', '축구로 바꾸며 5대5 유지 → invalid_settings'
);
select lives_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"team_count":2,"sport":"soccer","format":11,"pairs":[["A","B"],["A","B"]]}', null) $$,
  'member: 추첨 전 종목·팀 수 변경(축구 11대11 · 2팀) 성공'
);
-- 전후반 전환은 쿼터 이름만 바꾼다
select lives_ok(
  $$ select public.update_game_settings(current_setting('t.sn')::uuid,
       current_setting('t.snf')::jsonb || '{"sport":"soccer","format":11,"period_mode":"half","qmin":40}', null) $$,
  'member: 전후반으로 전환 성공'
);
select results_eq(
  $$ select g.sport, g.format, g.team_count, g.period_mode, g.quarter_minutes,
            (select count(*)::int from public.matches m where m.game_id = g.id),
            (select count(*)::int from public.sides s where s.game_id = g.id)
       from public.games g where g.id = current_setting('t.sn')::uuid $$,
  $$ values ('soccer'::text, 11, 2, 'half'::text, 40, 2, 2) $$,
  '전후반 전환: 쿼터 수(2)·팀(2)은 그대로'
);
reset role;

-- ───────── 게시: publish_game · get_shared_game (Task 11) ─────────
-- 준비(postgres): 2팀 경기 P(A: 홍길동(팀원 p1)·피2, B: 피3·피4, A팀이지만 제외된 피제), 쿼터 0(A-B)
--   홍길동에게 사진·메모·전화를 넣어 게시본으로 새지 않는지 본다. 경기 Q는 추첨 전
reset role;
update public.players set photo_path = 'leak/secret-photo.jpg' where id = current_setting('t.p1')::uuid;
insert into public.player_private (player_id, memo, phone) values (current_setting('t.p1')::uuid, '비밀메모', '010-9999-0000')
  on conflict (player_id) do update set memo = excluded.memo, phone = excluded.phone;
do $$ declare v_g uuid; v_q uuid; v_a uuid; v_b uuid; v_m0 uuid; begin
  insert into public.games (team_id, starts_at, venue, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, '2026-12-13 19:00+09', '상암 B구장', 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_g;
  insert into public.sides (game_id, label) values (v_g, 'A') returning id into v_a;
  insert into public.sides (game_id, label) values (v_g, 'B') returning id into v_b;
  insert into public.matches (game_id, order_index, home_side_id, away_side_id) values (v_g, 0, v_a, v_b) returning id into v_m0;
  insert into public.attendees (game_id, team_id, player_id, name_snapshot, side_id, side_order)
    values (v_g, current_setting('t.team')::uuid, current_setting('t.p1')::uuid, '홍길동', v_a, 0);
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (v_g, current_setting('t.team')::uuid, '피2', '피2', v_a, 1),
           (v_g, current_setting('t.team')::uuid, '피3', '피3', v_b, 0),
           (v_g, current_setting('t.team')::uuid, '피4', '피4', v_b, 1);
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order, excluded_at)
    values (v_g, current_setting('t.team')::uuid, '피제', '피제', v_a, 2, now());
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select v_m0, a.side_id, a.id,
           case when a.name_snapshot = '피2' then 'bench' else 'field' end,
           case when a.name_snapshot = '피2' then null else 'GK' end,
           50, 0.5
      from public.attendees a where a.game_id = v_g and a.excluded_at is null;
  perform set_config('t.pg', v_g::text, true);
  perform set_config('t.pm0', v_m0::text, true);
  perform set_config('t.ptok', (select share_token from public.games where id = v_g), true);
  perform set_config('t.pslot', jsonb_build_array(jsonb_build_object(
    'attendee_id', (select id from public.attendees where game_id = v_g and name_snapshot = '피3'),
    'role', 'field', 'pos', 'FW', 'x', 20, 'd', 0.8
  ))::text, true);

  insert into public.games (team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (current_setting('t.team')::uuid, now(), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001')
    returning id into v_q;
  insert into public.sides (game_id, label) values (v_q, 'A'), (v_q, 'B');
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (v_q, current_setting('t.team')::uuid, '큐1', '큐1');
  perform set_config('t.pq', v_q::text, true);
  perform set_config('t.qtok', (select share_token from public.games where id = v_q), true);
end $$;

select matches(
  current_setting('t.ptok'), '^[0-9a-f]{32}$', 'games.share_token: 32자리 hex(16바이트)'
);

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.publish_game(current_setting('t.pg')::uuid) $$,
  'P0001', 'not_authenticated', '로그인 없이 publish_game → not_authenticated'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.publish_game(current_setting('t.pg')::uuid) $$,
  'P0001', 'not_member', 'outsider: publish_game → not_member'
);

set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.publish_game('00000000-0000-0000-0000-000000000000'::uuid) $$,
  'P0001', 'not_found', '없는 경기 publish_game → not_found'
);
select throws_ok(
  $$ select public.publish_game(current_setting('t.pq')::uuid) $$,
  'P0001', 'not_drawn', '추첨 전 경기 publish_game → not_drawn'
);
select is(
  public.get_shared_game(current_setting('t.ptok')),
  '{"unpublished": true}'::jsonb, '게시 전 get_shared_game → {"unpublished": true}'
);
select is(public.get_shared_game('nope'), null, '없는 토큰 get_shared_game → null');

-- 게시
select lives_ok(
  $$ select set_config('t.pat', public.publish_game(current_setting('t.pg')::uuid)::text, true) $$,
  'member: publish_game 성공'
);
select results_eq(
  $$ select status, published_rev = draft_rev, published_at = current_setting('t.pat')::timestamptz, share_token
       from public.games where id = current_setting('t.pg')::uuid $$,
  $$ values ('published'::text, true, true, current_setting('t.ptok')) $$,
  '게시 → status published, published_rev = draft_rev, published_at = 반환값, 토큰 그대로'
);
select is(
  (select (published_snapshot -> 'game') - 'starts_at' from public.games where id = current_setting('t.pg')::uuid),
  '{"venue":"상암 B구장","sport":"futsal","period_mode":"quarter","format":5,"team_count":2,"quarter_minutes":15,
    "published_by_name":null}'::jsonb,
  '스냅샷 game: 공개 경기 정보 + 게시자 표시 이름(이 사용자는 없음)'
);
select is(
  (select (published_snapshot #>> '{game,starts_at}')::timestamptz from public.games where id = current_setting('t.pg')::uuid),
  '2026-12-13 19:00+09'::timestamptz, '스냅샷 game.starts_at'
);
select is(
  (select published_snapshot -> 'attendees' from public.games where id = current_setting('t.pg')::uuid),
  '[{"key":"A1","name":"홍길동","side":"A"},{"key":"A2","name":"피2","side":"A"},
    {"key":"B1","name":"피3","side":"B"},{"key":"B2","name":"피4","side":"B"}]'::jsonb,
  '스냅샷 attendees: 팀·순서대로, 불투명 key, 제외된 참석자 없음'
);
-- 쿼터 key(match_key)는 scores_shared.test.sql에서 확인한다
select is(
  (select jsonb_agg(m - 'key') from public.games g, jsonb_array_elements(g.published_snapshot -> 'matches') m
    where g.id = current_setting('t.pg')::uuid),
  '[{"order":0,"home":"A","away":"B","slots":[
     {"key":"A1","role":"field","pos":"GK","x":50,"d":0.5},
     {"key":"A2","role":"bench","pos":null,"x":50,"d":0.5},
     {"key":"B1","role":"field","pos":"GK","x":50,"d":0.5},
     {"key":"B2","role":"field","pos":"GK","x":50,"d":0.5}]}]'::jsonb,
  '스냅샷 matches: 대진과 배치(key로)'
);
select doesnt_match(
  (select published_snapshot::text from public.games where id = current_setting('t.pg')::uuid),
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-',
  '스냅샷: uuid(참석자·선수·계정·경기 id)가 없다'
);
select doesnt_match(
  (select published_snapshot::text from public.games where id = current_setting('t.pg')::uuid),
  'player_id|photo|memo|phone|secret|비밀메모|010-|eeeeeeee',
  '스냅샷: player_id·사진·메모·전화·user id가 없다'
);

-- 게시 뒤 편집: 차이 1, 게시본은 그대로
select lives_ok(
  $$ select public.save_slots(current_setting('t.pm0')::uuid, current_setting('t.pslot')::jsonb, (select m.version from public.matches m where m.id = current_setting('t.pm0')::uuid)) $$,
  'member: 게시 뒤 save_slots'
);
select is(
  (select draft_rev - published_rev from public.games where id = current_setting('t.pg')::uuid),
  1, '게시 뒤 편집 → draft_rev - published_rev = 1'
);
select is(
  (select published_snapshot #> '{matches,0,slots,2}' from public.games where id = current_setting('t.pg')::uuid),
  '{"key":"B1","role":"field","pos":"GK","x":50,"d":0.5}'::jsonb,
  '게시 뒤 편집은 게시본에 들어가지 않는다'
);
select is(
  public.get_shared_game(current_setting('t.ptok')) #> '{snapshot,matches,0,slots,2}',
  '{"key":"B1","role":"field","pos":"GK","x":50,"d":0.5}'::jsonb,
  'get_shared_game: 게시 뒤 초안 편집이 보이지 않는다'
);
select results_eq(
  $$ select r ->> 'team_name', (r ->> 'published_at')::timestamptz = current_setting('t.pat')::timestamptz,
            r -> 'snapshot' = (select published_snapshot from public.games where id = current_setting('t.pg')::uuid),
            (select array_agg(k order by k) from jsonb_object_keys(r) as k)
       from (select public.get_shared_game(current_setting('t.ptok')) as r) x $$,
  $$ values ('FC 경기'::text, true, true, array['published_at', 'rev', 'snapshot', 'team_name']) $$,
  'get_shared_game: team_name · published_at · rev · snapshot만'
);

-- 다시 게시: 같은 토큰, 새 배치
select lives_ok(
  $$ select public.publish_game(current_setting('t.pg')::uuid) $$,
  'member: 다시 게시'
);
select results_eq(
  $$ select draft_rev - published_rev, share_token, published_snapshot #> '{matches,0,slots,2}'
       from public.games where id = current_setting('t.pg')::uuid $$,
  $$ values (0, current_setting('t.ptok'), '{"key":"B1","role":"field","pos":"FW","x":20,"d":0.8}'::jsonb) $$,
  '다시 게시 → 차이 0, 토큰 그대로, 게시본이 새 배치로 바뀐다'
);

-- 링크 닫힘
reset role;
update public.games set share_closed = true where id = current_setting('t.pg')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.get_shared_game(current_setting('t.ptok')),
  '{"closed": true}'::jsonb, '닫힌 링크 get_shared_game → {"closed": true}'
);
reset role;
update public.games set share_closed = false where id = current_setting('t.pg')::uuid;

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

select throws_ok(
  $$ select * from public.add_attendees(current_setting('t.game3')::uuid, '{}', array['익명']) $$,
  '42501', null, 'anon: add_attendees 실행 불가'
);
select throws_ok(
  $$ select public.remove_attendee(current_setting('t.att_temp')::uuid) $$,
  '42501', null, 'anon: remove_attendee 실행 불가'
);
select throws_ok(
  $$ select public.rename_temp_attendee(current_setting('t.att_temp')::uuid, '익명') $$,
  '42501', null, 'anon: rename_temp_attendee 실행 불가'
);

select throws_ok(
  $$ select public.apply_draw(current_setting('t.dg')::uuid, '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'anon: apply_draw 실행 불가'
);
select throws_ok(
  $$ select public.clear_draw(current_setting('t.dg')::uuid) $$,
  '42501', null, 'anon: clear_draw 실행 불가'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.lm0')::uuid, '[]'::jsonb, (select m.version from public.matches m where m.id = current_setting('t.lm0')::uuid)) $$,
  '42501', null, 'anon: save_slots 실행 불가'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.lg')::uuid, 'A', 'B', '[]'::jsonb, (select g.version from public.games g where g.id = current_setting('t.lg')::uuid)) $$,
  '42501', null, 'anon: add_match 실행 불가'
);
select throws_ok(
  $$ select public.update_game_settings(current_setting('t.sg')::uuid, '{}'::jsonb, null) $$,
  '42501', null, 'anon: update_game_settings 실행 불가'
);
select throws_ok(
  $$ select public.publish_game(current_setting('t.pg')::uuid) $$,
  '42501', null, 'anon: publish_game 실행 불가'
);
select is(
  public.get_shared_game(current_setting('t.ptok')) ->> 'team_name',
  'FC 경기', 'anon: get_shared_game으로 게시본을 읽는다'
);
select is(
  public.get_shared_game(current_setting('t.ptok')) #>> '{snapshot,attendees,0,name}',
  '홍길동', 'anon: 게시본에 선수 이름이 있다'
);
select doesnt_match(
  public.get_shared_game(current_setting('t.ptok'))::text,
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-|player_id|photo|memo|phone|secret|비밀메모|010-',
  'anon: get_shared_game 결과에 uuid·내부 정보가 없다'
);
select is(
  public.get_shared_game(current_setting('t.qtok')),
  '{"unpublished": true}'::jsonb, 'anon: 게시 전 → {"unpublished": true}'
);
select is(public.get_shared_game('nope'), null, 'anon: 없는 토큰 → null');
select throws_ok(
  $$ select published_snapshot from public.games where share_token = current_setting('t.ptok') $$,
  '42501', null, 'anon: 게시 뒤에도 games 직접 읽기 불가'
);

select * from finish();
rollback;
