-- exclude_attendee: 추첨 뒤 선수 제외(스펙 §9.2). 빈 필드 자리는 같은 팀 그 쿼터 벤치 선수로 채운다
-- owner가 모임과 경기 G(쿼터 2개, 추첨됨)·K(다른 경기, 추첨됨)·N(추첨 전)을 가지고, outsider는 모임 밖이다.
--   G A팀: 갑(1Q GK · 2Q 벤치), 을(1Q FW · 2Q FW), 병(1Q 벤치 · 2Q GK), 정(벤치 · 벤치)
--   G B팀: 무(필드 · 필드), 경(벤치 · 벤치)
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

insert into auth.users (id, email) values
  ('ffffffff-0000-0000-0000-000000000001', 'x-owner@test.local'),
  ('ffffffff-0000-0000-0000-000000000003', 'x-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 제외', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.k', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.n', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;
set local request.jwt.claims = '{"sub":"ffffffff-0000-0000-0000-000000000003","role":"authenticated"}';
do $$ begin
  perform public.create_team('남의 모임', 'futsal', null);
end $$;

-- 준비(postgres): 팀 배정과 배치
reset role;
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid; v_m0 uuid; v_m1 uuid;
  v_ka uuid; v_kb uuid; v_k0 uuid;
begin
  select id into v_a from public.sides where game_id = v_g and label = 'A';
  select id into v_b from public.sides where game_id = v_g and label = 'B';
  select id into v_m0 from public.matches where game_id = v_g and order_index = 0;
  select id into v_m1 from public.matches where game_id = v_g and order_index = 1;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order, bundle_no) values
    (v_g, v_t, '갑', '갑', v_a, 0, 1), (v_g, v_t, '을', '을', v_a, 1, 1), (v_g, v_t, '병', '병', v_a, 2, null),
    (v_g, v_t, '정', '정', v_a, 3, null), (v_g, v_t, '무', '무', v_b, 0, null), (v_g, v_t, '경', '경', v_b, 1, null);
  perform set_config('t.m0', v_m0::text, true);
  perform set_config('t.m1', v_m1::text, true);
  perform set_config('t.side_a', v_a::text, true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = v_g and name_snapshot = '갑'), true);
  perform set_config('t.eul', (select id::text from public.attendees where game_id = v_g and name_snapshot = '을'), true);
  perform set_config('t.byeong', (select id::text from public.attendees where game_id = v_g and name_snapshot = '병'), true);
  perform set_config('t.jeong', (select id::text from public.attendees where game_id = v_g and name_snapshot = '정'), true);
  perform set_config('t.mu', (select id::text from public.attendees where game_id = v_g and name_snapshot = '무'), true);
  perform set_config('t.gyeong', (select id::text from public.attendees where game_id = v_g and name_snapshot = '경'), true);
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d) values
    (v_m0, v_a, current_setting('t.gap')::uuid, 'field', 'GK', 50, 0),
    (v_m0, v_a, current_setting('t.eul')::uuid, 'field', 'FW', 40, 0.8),
    (v_m0, v_a, current_setting('t.byeong')::uuid, 'bench', null, 0, 0),
    (v_m0, v_a, current_setting('t.jeong')::uuid, 'bench', null, 0, 0),
    (v_m0, v_b, current_setting('t.mu')::uuid, 'field', 'GK', 50, 0),
    (v_m0, v_b, current_setting('t.gyeong')::uuid, 'bench', null, 0, 0),
    (v_m1, v_a, current_setting('t.gap')::uuid, 'bench', null, 0, 0),
    (v_m1, v_a, current_setting('t.eul')::uuid, 'field', 'FW', 60, 0.7),
    (v_m1, v_a, current_setting('t.byeong')::uuid, 'field', 'GK', 50, 0),
    (v_m1, v_a, current_setting('t.jeong')::uuid, 'bench', null, 0, 0),
    (v_m1, v_b, current_setting('t.mu')::uuid, 'field', 'GK', 50, 0),
    (v_m1, v_b, current_setting('t.gyeong')::uuid, 'bench', null, 0, 0);

  -- K: 다른 경기(추첨됨) A팀 벤치 선수 한 명
  select id into v_ka from public.sides where game_id = current_setting('t.k')::uuid and label = 'A';
  select id into v_kb from public.sides where game_id = current_setting('t.k')::uuid and label = 'B';
  select id into v_k0 from public.matches where game_id = current_setting('t.k')::uuid and order_index = 0;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (current_setting('t.k')::uuid, v_t, '남', '남', v_ka, 0);
  perform set_config('t.k0', v_k0::text, true);
  perform set_config('t.nam', (select id::text from public.attendees where game_id = current_setting('t.k')::uuid), true);
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    values (v_k0, v_ka, current_setting('t.nam')::uuid, 'bench', null, 0, 0);

  -- N: 추첨 전 참석자
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (current_setting('t.n')::uuid, v_t, '미정', '미정');
  perform set_config('t.undrawn', (select id::text from public.attendees where game_id = current_setting('t.n')::uuid), true);
end $$;

-- ───────── 거부 ─────────
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'not_authenticated', '로그인 없이 → not_authenticated'
);

set local request.jwt.claims = '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.exclude_attendee(gen_random_uuid(), null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = gen_random_uuid())) $$,
  'P0001', 'not_found', '없는 참석자 → not_found'
);

set local request.jwt.claims = '{"sub":"ffffffff-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'not_member', 'outsider → not_member'
);

set local request.jwt.claims = '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.undrawn')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.undrawn')::uuid)) $$,
  'P0001', 'not_drawn', '추첨 전 경기 → not_drawn'
);

-- 잘못된 fills
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, '{}'::jsonb, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '배열이 아닌 fills → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, '[null]'::jsonb, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', 'null 원소 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, '[{"attendee_id": null}]'::jsonb, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', 'match_id 없음 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, '[{"match_id": "x", "attendee_id": null}]'::jsonb, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', 'uuid가 아닌 match_id → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', 'x')), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', 'uuid가 아닌 attendee_id → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.k0'), 'attendee_id', null)), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '다른 경기의 쿼터 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m1'), 'attendee_id', current_setting('t.jeong'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '제외자가 벤치였던 쿼터 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.eul'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '그 쿼터 필드 선수로 채우기 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.gyeong'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '다른 팀 벤치 선수 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.nam'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '다른 경기 참석자 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.gap'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '제외자 자신 → invalid_fill'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.byeong')),
                         jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.jeong'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'invalid_fill', '같은 쿼터 두 번 → invalid_fill'
);
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.g')::uuid and excluded_at is not null)
    + (select count(*)::int from public.placements p join public.matches m on m.id = p.match_id
        where m.game_id = current_setting('t.g')::uuid and p.role = 'field'),
  0 + 6, '거부된 호출은 아무것도 바꾸지 않는다'
);

-- ───────── 성공: 갑 제외, 1Q GK 자리를 병으로 ─────────
select set_config('t.rev', (select draft_rev::text from public.games where id = current_setting('t.g')::uuid), true);
select lives_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.byeong'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  '갑 제외 · 1Q는 병이 채운다'
);
select ok(
  (select excluded_at is not null and side_id = current_setting('t.side_a')::uuid and side_order = 0 and bundle_no = 1
     from public.attendees where id = current_setting('t.gap')::uuid),
  'excluded_at이 생기고 팀·순서·묶음은 그대로(기록용)'
);
select is(
  (select count(*)::int from public.placements where attendee_id = current_setting('t.gap')::uuid),
  0, '제외자의 배치는 모든 쿼터에서 지워진다'
);
select results_eq(
  $$ select role, position_label, x, d from public.placements
      where match_id = current_setting('t.m0')::uuid and attendee_id = current_setting('t.byeong')::uuid $$,
  $$ values ('field'::text, 'GK'::text, 50::real, 0::real) $$,
  '1Q: 병이 갑의 자리(GK, x, d)에 필드로'
);
select results_eq(
  $$ select a.name_snapshot, p.role from public.placements p join public.attendees a on a.id = p.attendee_id
      where p.match_id = current_setting('t.m0')::uuid order by a.name_snapshot $$,
  $$ values ('경'::text, 'bench'::text), ('무', 'field'), ('병', 'field'), ('을', 'field'), ('정', 'bench') $$,
  '1Q: 다른 선수는 그대로'
);
select results_eq(
  $$ select a.name_snapshot, p.role, p.position_label from public.placements p join public.attendees a on a.id = p.attendee_id
      where p.match_id = current_setting('t.m1')::uuid order by a.name_snapshot $$,
  $$ values ('경'::text, 'bench'::text, null::text), ('무', 'field', 'GK'), ('병', 'field', 'GK'), ('을', 'field', 'FW'), ('정', 'bench', null) $$,
  '2Q(갑은 벤치였다): 갑만 빠진다'
);
select results_eq(
  $$ select version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (1), (1) $$,
  '제외자가 있던 쿼터마다 version + 1'
);
select is(
  (select version from public.matches where id = current_setting('t.k0')::uuid), 0, '다른 경기 쿼터는 그대로'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  current_setting('t.rev')::int + 1, 'draft_rev + 1'
);

select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.gap')::uuid)) $$,
  'P0001', 'already_excluded', '이미 제외됨 → already_excluded'
);
-- 정은 필드였던 쿼터가 없으니 어떤 fill도 받지 않는다
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.jeong')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', null)), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.jeong')::uuid)) $$,
  'P0001', 'invalid_fill', '필드였던 쿼터가 없으면 fill은 invalid_fill'
);

-- 벤치만 있던 선수: fills null = 채울 자리 없음
select lives_ok(
  $$ select public.exclude_attendee(current_setting('t.jeong')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.jeong')::uuid)) $$,
  'null fills: 벤치만 있던 정 제외'
);
select is(
  (select count(*)::int from public.placements where attendee_id = current_setting('t.jeong')::uuid),
  0, '정의 배치도 지워진다'
);
-- 제외된 사람은 벤치 후보가 아니다
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.eul')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', current_setting('t.jeong'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.eul')::uuid)) $$,
  'P0001', 'invalid_fill', '제외된 선수로 채우기 → invalid_fill'
);

-- 비워두기(attendee_id null): 을의 두 자리를 비운다. 빈 배열 원소 객체도 받는다
select lives_ok(
  $$ select public.exclude_attendee(current_setting('t.eul')::uuid,
       jsonb_build_array(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', null),
                         jsonb_build_object('match_id', current_setting('t.m1'))), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.eul')::uuid)) $$,
  '비워두기: 을 제외'
);
select results_eq(
  $$ select m.order_index, count(*)::int from public.placements p join public.matches m on m.id = p.match_id
      where m.game_id = current_setting('t.g')::uuid and p.side_id = current_setting('t.side_a')::uuid and p.role = 'field'
      group by m.order_index order by m.order_index $$,
  $$ values (0, 1), (1, 1) $$,
  '비워둔 자리는 아무도 올라가지 않는다(A팀 필드 1명씩: 병)'
);

-- 게시 스냅샷에 제외자는 없다(이름·배치 모두)
select lives_ok($$ select public.publish_game(current_setting('t.g')::uuid) $$, '제외 뒤 게시');
select results_eq(
  $$ select e ->> 'name' from public.games g, jsonb_array_elements(g.published_snapshot -> 'attendees') e
      where g.id = current_setting('t.g')::uuid order by 1 $$,
  $$ values ('경'::text), ('무'), ('병') $$,
  '스냅샷 참석자에 제외자 없음'
);
select is(
  (select sum(jsonb_array_length(m -> 'slots'))::int from public.games g, jsonb_array_elements(g.published_snapshot -> 'matches') m
    where g.id = current_setting('t.g')::uuid),
  6, '스냅샷 배치에도 제외자 없음(쿼터마다 3명)'
);

-- 팀의 마지막 선수도 제외할 수 있고, 게시도 그대로 된다
select lives_ok(
  $$ select public.exclude_attendee(current_setting('t.byeong')::uuid, jsonb_build_array(
       jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', null),
       jsonb_build_object('match_id', current_setting('t.m1'), 'attendee_id', null)), (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.byeong')::uuid)) $$,
  'A팀 마지막 선수 제외'
);
select lives_ok($$ select public.publish_game(current_setting('t.g')::uuid) $$, 'A팀이 비어도 게시된다');
select results_eq(
  $$ select e ->> 'side' from public.games g, jsonb_array_elements(g.published_snapshot -> 'attendees') e
      where g.id = current_setting('t.g')::uuid order by 1 $$,
  $$ values ('B'::text), ('B') $$,
  '스냅샷에는 B팀만 남는다'
);

-- 추첨 되돌리기: 제외자도 다시 참석자로 돌아온다(다시 넣으려면 추첨 되돌리기)
select lives_ok($$ select public.clear_draw(current_setting('t.g')::uuid) $$, '추첨 되돌리기');
select is(
  (select count(*)::int from public.attendees where game_id = current_setting('t.g')::uuid and excluded_at is null and side_id is null),
  6, 'clear_draw → 제외자도 팀 없는 참석자로 돌아온다'
);
select is(
  (select bundle_no from public.attendees where id = current_setting('t.gap')::uuid)::int, 1, '묶음은 그대로'
);

-- anon은 실행 권한이 없다
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.mu')::uuid, null, (select g.version from public.games g join public.attendees t on t.game_id = g.id where t.id = current_setting('t.mu')::uuid)) $$,
  '42501', null, 'anon: exclude_attendee 실행 권한 없음'
);

select * from finish();
rollback;
