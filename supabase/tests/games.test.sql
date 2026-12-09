-- 경기 스키마 · RLS · create_game 검사
-- owner가 모임을 만들고 member가 가입한 뒤, outsider·anon과 권한을 비교한다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(115);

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

select * from finish();
rollback;
