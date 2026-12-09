-- reorder_matches: 쿼터 순서 바꾸기(라인업 [⇅ 순서] → "대진 순서 바꾸기")
-- owner가 모임과 경기 G(쿼터 3개, 추첨됨)·K(쿼터 2개)를 가지고, outsider는 모임 밖이다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'r-owner@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000003', 'r-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 순서 바꾸기', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 3, 15, 120, 15,
    '[["A","B"],["B","C"],["A","C"]]'::jsonb)::text, true);
  perform set_config('t.k', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"],["A","B"]]'::jsonb)::text, true);
end $$;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
do $$ begin
  perform public.create_team('남의 모임', 'futsal', null);
end $$;

-- 준비(postgres): G에 팀이 정해진 참석자(추첨됨)와 쿼터마다 x가 다른 배치
reset role;
do $$ declare v_a uuid; v_b uuid; v_c uuid; begin
  select id into v_a from public.sides where game_id = current_setting('t.g')::uuid and label = 'A';
  select id into v_b from public.sides where game_id = current_setting('t.g')::uuid and label = 'B';
  select id into v_c from public.sides where game_id = current_setting('t.g')::uuid and label = 'C';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '갑', '갑', v_a, 0),
           (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '을', '을', v_b, 0),
           (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '병', '병', v_c, 0);
  -- 쿼터 순서(0·1·2)를 x(10·20·30)로 남겨 배치가 대진과 함께 움직이는지 본다
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select m.id, a.side_id, a.id, 'field', 'FW', 10 * (m.order_index + 1), 0.5
      from public.matches m
      join public.attendees a on a.game_id = m.game_id and a.side_id in (m.home_side_id, m.away_side_id)
     where m.game_id = current_setting('t.g')::uuid;
  perform set_config('t.m0', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 1), true);
  perform set_config('t.m2', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 2), true);
  perform set_config('t.k0', (select id::text from public.matches where game_id = current_setting('t.k')::uuid and order_index = 0), true);
  perform set_config('t.k1', (select id::text from public.matches where game_id = current_setting('t.k')::uuid and order_index = 1), true);
end $$;

-- 로그인 없음
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'not_authenticated', '로그인 없이 reorder_matches → not_authenticated'
);

-- 없는 경기
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.reorder_matches(gen_random_uuid(), array[current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = gen_random_uuid())) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);

-- outsider
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'not_member', 'outsider: reorder_matches → not_member'
);

-- 순열이 아니면 invalid_order
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m1'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', '쿼터가 빠졌으면 → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m0'), current_setting('t.m1')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', '같은 쿼터가 두 번이면 → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', '모두 있어도 중복이 섞이면 → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m1'), current_setting('t.k0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', '다른 경기의 쿼터 id → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid, null, (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', 'null 배열 → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m1'), null]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', 'null 원소 → invalid_order'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid, '{}'::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'P0001', 'invalid_order', '빈 배열 → invalid_order'
);
select results_eq(
  $$ select id from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m0')::uuid), (current_setting('t.m1')::uuid), (current_setting('t.m2')::uuid) $$,
  '거부된 호출은 순서를 바꾸지 않는다'
);

-- 성공(추첨 뒤에도 된다): 1Q와 3Q를 맞바꾼다
select set_config('t.rev', (select draft_rev::text from public.games where id = current_setting('t.g')::uuid), true);
select lives_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  'member: 추첨 뒤 1Q ↔ 3Q'
);
select results_eq(
  $$ select id, order_index from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m2')::uuid, 0), (current_setting('t.m1')::uuid, 1), (current_setting('t.m0')::uuid, 2) $$,
  'order_index가 배열 순서(0부터, 빈틈 없이)'
);
select results_eq(
  $$ select s1.label, s2.label from public.matches m
       join public.sides s1 on s1.id = m.home_side_id join public.sides s2 on s2.id = m.away_side_id
      where m.game_id = current_setting('t.g')::uuid order by m.order_index $$,
  $$ values ('A'::text, 'C'::text), ('B', 'C'), ('A', 'B') $$,
  '대진(홈·원정)이 쿼터와 함께 움직인다'
);
select results_eq(
  $$ select m.order_index, p.x::int, count(*)::int from public.matches m join public.placements p on p.match_id = m.id
      where m.game_id = current_setting('t.g')::uuid group by m.order_index, p.x order by m.order_index $$,
  $$ values (0, 30, 2), (1, 20, 2), (2, 10, 2) $$,
  '배치는 match_id 그대로(대진과 함께 이동)'
);
select results_eq(
  $$ select version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (1), (1), (1) $$,
  '쿼터마다 version + 1'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  current_setting('t.rev')::int + 1, 'reorder_matches → draft_rev + 1'
);
select results_eq(
  $$ select id, order_index, version from public.matches where game_id = current_setting('t.k')::uuid order by order_index $$,
  $$ values (current_setting('t.k0')::uuid, 0, 0), (current_setting('t.k1')::uuid, 1, 0) $$,
  '다른 경기의 쿼터는 그대로'
);

-- 같은 순서로 다시 보내도 된다(order_index는 그대로)
select lives_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  '같은 순서를 다시 보내도 된다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  current_setting('t.rev')::int + 1, '순서가 그대로면 draft_rev를 올리지 않는다'
);
select results_eq(
  $$ select version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (1), (1), (1) $$,
  '순서가 그대로면 version도 그대로'
);

-- anon은 실행 권한이 없다
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m1'), current_setting('t.m2')]::uuid[], (select g.version from public.games g where g.id = current_setting('t.g')::uuid)) $$,
  '42501', null, 'anon: reorder_matches 실행 권한 없음'
);

select * from finish();
rollback;
