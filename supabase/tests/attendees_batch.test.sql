-- remove_attendees: 참석자 여러 명을 한 번에 빼기([전체 해제])
-- owner가 모임·경기 두 개(G, H)를 만들고, outsider는 다른 모임을 가진다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

insert into auth.users (id, email) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b-owner@test.local'),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'b-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 일괄', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.h', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): 팀원 3명, G에 팀원 3명 + 임시 1명, H에 팀원 1명
reset role;
do $$ declare v uuid; begin
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김일') returning id into v;
  perform set_config('t.p1', v::text, true);
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김이') returning id into v;
  perform set_config('t.p2', v::text, true);
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김삼') returning id into v;
  perform set_config('t.p3', v::text, true);

  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, current_setting('t.p1')::uuid, '김일') returning id into v;
  perform set_config('t.g1', v::text, true);
  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, current_setting('t.p2')::uuid, '김이') returning id into v;
  perform set_config('t.g2', v::text, true);
  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, current_setting('t.p3')::uuid, '김삼') returning id into v;
  perform set_config('t.g3', v::text, true);
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '용병', '용병') returning id into v;
  perform set_config('t.gt', v::text, true);
  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.h')::uuid, current_setting('t.team')::uuid, current_setting('t.p1')::uuid, '김일') returning id into v;
  perform set_config('t.h1', v::text, true);
end $$;

-- 로그인 없음
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, array[current_setting('t.g1')::uuid]) $$,
  'P0001', 'not_authenticated', '로그인 없이 remove_attendees → not_authenticated'
);

-- 없는 경기
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.remove_attendees(gen_random_uuid(), array[current_setting('t.g1')::uuid]) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);

-- outsider
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, array[current_setting('t.g1')::uuid]) $$,
  'P0001', 'not_member', 'outsider: remove_attendees → not_member'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
-- 다른 경기의 참석자 id가 섞이면 아무것도 지우지 않고 거부한다
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, array[current_setting('t.g1')::uuid, current_setting('t.h1')::uuid]) $$,
  'P0001', 'invalid_attendee', '다른 경기 참석자 id → invalid_attendee'
);
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, array[null::uuid]) $$,
  'P0001', 'invalid_attendee', 'null id → invalid_attendee'
);
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, null) $$,
  'P0001', 'invalid_attendee', 'null 배열 → invalid_attendee'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.g')::uuid),
  4, '거부된 호출은 참석자를 바꾸지 않는다'
);

-- 성공: 팀원 2명 + 이미 없는 id(무시)
select is(
  public.remove_attendees(current_setting('t.g')::uuid,
    array[current_setting('t.g1')::uuid, current_setting('t.g2')::uuid, gen_random_uuid()]),
  2, '팀원 2명을 한 번에 뺀다(이미 없는 id는 무시)'
);
select results_eq(
  $$ select name_snapshot from public.attendees where game_id = current_setting('t.g')::uuid order by name_snapshot $$,
  $$ values ('김삼'::text), ('용병'::text) $$,
  '보내지 않은 참석자(팀원·임시)는 남는다'
);
select is(
  (select count(*)::int from public.attendees where id = current_setting('t.h1')::uuid),
  1, '다른 경기 참석자는 그대로'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  1, '뺀 행이 있으면 bump_game'
);
select is(
  public.remove_attendees(current_setting('t.g')::uuid, array[gen_random_uuid()]),
  0, '뺄 행이 없으면 0'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  1, '뺀 행이 없으면 리비전을 올리지 않는다'
);

-- 추첨 뒤
reset role;
update public.attendees set side_id = (select id from public.sides where game_id = current_setting('t.g')::uuid and label = 'A')
 where id = current_setting('t.g3')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.remove_attendees(current_setting('t.g')::uuid, array[current_setting('t.g3')::uuid]) $$,
  'P0001', 'already_drawn', '추첨 뒤 remove_attendees → already_drawn'
);

-- 실행 권한
reset role;
select ok(
  not has_function_privilege('anon', 'public.remove_attendees(uuid, uuid[])', 'execute'),
  'anon: remove_attendees 실행 권한 없음'
);
select ok(
  not has_function_privilege('public', 'public.remove_attendees(uuid, uuid[])', 'execute'),
  'public: remove_attendees 실행 권한 없음'
);
select ok(
  has_function_privilege('authenticated', 'public.remove_attendees(uuid, uuid[])', 'execute'),
  'authenticated: remove_attendees 실행 가능'
);

select * from finish();
rollback;
