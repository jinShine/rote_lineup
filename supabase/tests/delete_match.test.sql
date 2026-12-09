-- delete_match: 쿼터 하나 지우기(라인업 [⋯] → 쿼터 삭제)
-- owner가 모임과 경기 G(쿼터 3개, 게시됨)·H(쿼터 1개)·K(쿼터 2개)를 가지고, outsider는 모임 밖이다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

insert into auth.users (id, email) values
  ('dddddddd-0000-0000-0000-000000000001', 'd-owner@test.local'),
  ('dddddddd-0000-0000-0000-000000000003', 'd-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 쿼터 삭제', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.h', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.k', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"],["A","B"]]'::jsonb)::text, true);
end $$;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000003","role":"authenticated"}';
do $$ begin
  perform public.create_team('남의 모임', 'futsal', null);
end $$;

-- 준비(postgres): G·K에 팀이 정해진 참석자 2명과 쿼터마다 배치, G는 게시본이 있다
reset role;
do $$ declare v_game uuid; v_a uuid; v_b uuid; begin
  foreach v_game in array array[current_setting('t.g')::uuid, current_setting('t.k')::uuid] loop
    select id into v_a from public.sides where game_id = v_game and label = 'A';
    select id into v_b from public.sides where game_id = v_game and label = 'B';
    insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
      values (v_game, current_setting('t.team')::uuid, '갑', '갑', v_a, 0),
             (v_game, current_setting('t.team')::uuid, '을', '을', v_b, 0);
    insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
      select m.id, a.side_id, a.id, 'field', 'FW', 50, 0.5
        from public.matches m cross join public.attendees a
       where m.game_id = v_game and a.game_id = v_game;
  end loop;
  perform set_config('t.m0', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 1), true);
  perform set_config('t.m2', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 2), true);
  perform set_config('t.hm', (select id::text from public.matches where game_id = current_setting('t.h')::uuid), true);
  update public.games set published_snapshot = '{"marker": 1}'::jsonb, published_rev = draft_rev
   where id = current_setting('t.g')::uuid;
end $$;

-- 로그인 없음
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.delete_match(current_setting('t.m1')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m1')::uuid)) $$,
  'P0001', 'not_authenticated', '로그인 없이 delete_match → not_authenticated'
);

-- 없는 쿼터
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.delete_match(gen_random_uuid(), (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = gen_random_uuid())) $$,
  'P0001', 'not_found', '없는 쿼터 → not_found'
);

-- outsider
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.delete_match(current_setting('t.m1')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m1')::uuid)) $$,
  'P0001', 'not_member', 'outsider: delete_match → not_member'
);

-- 마지막 쿼터
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.delete_match(current_setting('t.hm')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.hm')::uuid)) $$,
  'P0001', 'last_match', '쿼터가 하나뿐이면 → last_match'
);
select is(
  (select count(*)::int from public.matches where game_id = current_setting('t.h')::uuid),
  1, '거부된 호출은 쿼터를 지우지 않는다'
);

-- 성공: 가운데 쿼터(order 1)
select set_config('t.rev', (select draft_rev::text from public.games where id = current_setting('t.g')::uuid), true);
select lives_ok(
  $$ select public.delete_match(current_setting('t.m1')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m1')::uuid)) $$,
  'member: 가운데 쿼터 삭제'
);
select results_eq(
  $$ select id, order_index from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m0')::uuid, 0), (current_setting('t.m2')::uuid, 1) $$,
  '뒤 쿼터의 order_index가 하나씩 당겨져 빈틈이 없다'
);
select is(
  (select count(*)::int from public.placements where match_id = current_setting('t.m1')::uuid),
  0, '지운 쿼터의 배치도 지워진다'
);
select is(
  (select count(*)::int from public.placements where match_id in (current_setting('t.m0')::uuid, current_setting('t.m2')::uuid)),
  4, '남은 쿼터의 배치는 그대로'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  current_setting('t.rev')::int + 1, 'delete_match → draft_rev + 1'
);
select is(
  (select published_snapshot from public.games where id = current_setting('t.g')::uuid),
  '{"marker": 1}'::jsonb, '게시본(published_snapshot)은 바꾸지 않는다'
);
select results_eq(
  $$ select m.order_index, (select count(*)::int from public.placements p where p.match_id = m.id)
       from public.matches m where m.game_id = current_setting('t.k')::uuid order by m.order_index $$,
  $$ values (0, 2), (1, 2) $$,
  '다른 경기의 쿼터·배치는 그대로'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.g')::uuid),
  2, '참석자는 지우지 않는다'
);

-- 이미 지운 쿼터
select throws_ok(
  $$ select public.delete_match(current_setting('t.m1')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m1')::uuid)) $$,
  'P0001', 'not_found', '이미 지운 쿼터 → not_found'
);

-- 첫 쿼터를 지우면 다음 쿼터가 0번이 된다. 남은 하나는 지울 수 없다
select lives_ok(
  $$ select public.delete_match(current_setting('t.m0')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m0')::uuid)) $$,
  'member: 첫 쿼터 삭제'
);
select results_eq(
  $$ select id, order_index from public.matches where game_id = current_setting('t.g')::uuid $$,
  $$ values (current_setting('t.m2')::uuid, 0) $$,
  '첫 쿼터를 지우면 남은 쿼터가 0번'
);
select throws_ok(
  $$ select public.delete_match(current_setting('t.m2')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m2')::uuid)) $$,
  'P0001', 'last_match', '남은 쿼터 하나 → last_match'
);

-- anon은 실행 권한이 없다
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.delete_match(current_setting('t.m2')::uuid, (select g.version from public.games g join public.matches m on m.game_id = g.id where m.id = current_setting('t.m2')::uuid)) $$,
  '42501', null, 'anon: delete_match 실행 권한 없음'
);

select * from finish();
rollback;
