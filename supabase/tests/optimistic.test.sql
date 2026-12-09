-- 낙관적 잠금(스펙 §9.10): 라인업 RPC는 version이 다르면 stale, 성공하면 version + 1.
--   * save_slots(p_match, p_slots, p_version): 쿼터 matches.version 검사, 새 version을 돌려준다
--   * add_match · delete_match · reorder_matches · exclude_attendee: games.version 검사(p_game_version)
--   * bump_game은 호출자의 team_members 표시 이름을 games.last_editor_name에 남긴다
-- owner(표시 이름 '박서진')가 모임과 경기 G(2팀, 쿼터 3개, 추첨됨)를 가지고, member(이름 없음)도 같은 모임이다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(50);

insert into auth.users (id, email) values
  ('abababab-0000-0000-0000-000000000001', 'o-owner@test.local'),
  ('abababab-0000-0000-0000-000000000002', 'o-member@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"abababab-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 충돌', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"],["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): member(표시 이름 없음), 팀 배정(A: 갑·을, B: 병·정)과 쿼터마다 배치
reset role;
insert into public.team_members (team_id, user_id, role, display_name)
  values (current_setting('t.team')::uuid, 'abababab-0000-0000-0000-000000000002', 'member', null);
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid;
begin
  select id into v_a from public.sides where game_id = v_g and label = 'A';
  select id into v_b from public.sides where game_id = v_g and label = 'B';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order) values
    (v_g, v_t, '갑', '갑', v_a, 0), (v_g, v_t, '을', '을', v_a, 1),
    (v_g, v_t, '병', '병', v_b, 0), (v_g, v_t, '정', '정', v_b, 1);
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select m.id, a.side_id, a.id, case when a.side_order = 0 then 'field' else 'bench' end, 'FW', 50, 0.5
      from public.matches m join public.attendees a on a.game_id = m.game_id
     where m.game_id = v_g;
  perform set_config('t.m0', (select id::text from public.matches where game_id = v_g and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = v_g and order_index = 1), true);
  perform set_config('t.m2', (select id::text from public.matches where game_id = v_g and order_index = 2), true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = v_g and name_snapshot = '갑'), true);
  perform set_config('t.eul', (select id::text from public.attendees where game_id = v_g and name_snapshot = '을'), true);
  perform set_config('t.slot', jsonb_build_array(jsonb_build_object(
    'attendee_id', current_setting('t.gap'), 'role', 'field', 'pos', 'GK', 'x', 20, 'd', 0.1))::text, true);
end $$;

-- 시그니처: 예전 2인자 save_slots 등은 없고, 새 함수는 authenticated만 실행한다
select hasnt_function('public', 'save_slots', array['uuid', 'jsonb'], '예전 save_slots(uuid, jsonb)는 없다');
select hasnt_function('public', 'add_match', array['uuid', 'text', 'text', 'jsonb'], '예전 add_match는 없다');
select hasnt_function('public', 'delete_match', array['uuid'], '예전 delete_match(uuid)는 없다');
select hasnt_function('public', 'reorder_matches', array['uuid', 'uuid[]'], '예전 reorder_matches는 없다');
select hasnt_function('public', 'exclude_attendee', array['uuid', 'jsonb'], '예전 exclude_attendee는 없다');
select ok(
  not has_function_privilege('anon', 'public.save_slots(uuid, jsonb, int, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.add_match(uuid, text, text, jsonb, int)', 'execute')
  and not has_function_privilege('anon', 'public.delete_match(uuid, int)', 'execute')
  and not has_function_privilege('anon', 'public.reorder_matches(uuid, uuid[], int)', 'execute')
  and not has_function_privilege('anon', 'public.exclude_attendee(uuid, jsonb, int)', 'execute'),
  'anon은 새 라인업 RPC를 실행하지 못한다'
);
select ok(
  has_function_privilege('authenticated', 'public.save_slots(uuid, jsonb, int, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.add_match(uuid, text, text, jsonb, int)', 'execute')
  and has_function_privilege('authenticated', 'public.delete_match(uuid, int)', 'execute')
  and has_function_privilege('authenticated', 'public.reorder_matches(uuid, uuid[], int)', 'execute')
  and has_function_privilege('authenticated', 'public.exclude_attendee(uuid, jsonb, int)', 'execute'),
  'authenticated는 새 라인업 RPC를 실행한다'
);
select is(
  (select last_editor_name from public.games where id = current_setting('t.g')::uuid), null,
  '처음에는 last_editor_name이 비어 있다'
);

-- ───────── save_slots: 쿼터 version ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"abababab-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 1) $$,
  'P0001', 'stale', 'save_slots: version이 다르면 stale'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, null) $$,
  'P0001', 'stale', 'save_slots: version이 없으면 stale'
);
select results_eq(
  $$ select p.position_label, p.x from public.placements p
      where p.match_id = current_setting('t.m0')::uuid and p.attendee_id = current_setting('t.gap')::uuid $$,
  $$ values ('FW'::text, 50::real) $$,
  'stale save_slots는 배치를 바꾸지 않는다'
);
select is(
  (select array[m.version, g.draft_rev, g.version] from public.matches m join public.games g on g.id = m.game_id
    where m.id = current_setting('t.m0')::uuid),
  array[0, 0, 0], 'stale save_slots는 version·draft_rev를 올리지 않는다'
);
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 0),
  1, 'save_slots 성공 → 새 쿼터 version(1)을 돌려준다'
);
select is(
  (select array[m.version, g.draft_rev, g.version] from public.matches m join public.games g on g.id = m.game_id
    where m.id = current_setting('t.m0')::uuid),
  array[1, 1, 0], 'save_slots 성공: 그 쿼터 version + 1, draft_rev + 1, games.version은 그대로'
);
select is(
  (select version from public.matches where id = current_setting('t.m1')::uuid), 0,
  'save_slots는 다른 쿼터 version을 바꾸지 않는다'
);
select is(
  (select last_editor_name from public.games where id = current_setting('t.g')::uuid), '박서진',
  'bump_game이 호출자의 모임 표시 이름을 남긴다'
);
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 1),
  2, '받은 새 version으로 다시 저장하면 성공한다(자기 저장끼리 충돌 없음)'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 1) $$,
  'P0001', 'stale', '옛 version(1)으로 저장하면 stale'
);
select throws_ok(
  $$ select public.save_slots('00000000-0000-0000-0000-000000000000'::uuid, current_setting('t.slot')::jsonb, 0) $$,
  'P0001', 'not_found', '없는 쿼터는 stale이 아니라 not_found'
);

-- member(표시 이름 없음)가 바꾸면 last_editor_name은 null
set local request.jwt.claims = '{"sub":"abababab-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.save_slots(current_setting('t.m1')::uuid, current_setting('t.slot')::jsonb, 0),
  1, 'member: 다른 쿼터 save_slots 성공'
);
select is(
  (select last_editor_name from public.games where id = current_setting('t.g')::uuid), null,
  '표시 이름이 없는 멤버가 바꾸면 last_editor_name은 null'
);
set local request.jwt.claims = '{"sub":"abababab-0000-0000-0000-000000000001","role":"authenticated"}';

-- ───────── add_match: games.version ─────────
select throws_ok(
  $$ select public.add_match(current_setting('t.g')::uuid, 'A', 'B', '[]'::jsonb, 1) $$,
  'P0001', 'stale', 'add_match: games.version이 다르면 stale'
);
select is(
  (select array[(select count(*)::int from public.matches where game_id = g.id), g.version, g.draft_rev]
     from public.games g where g.id = current_setting('t.g')::uuid),
  array[3, 0, 3], 'stale add_match는 쿼터·version·draft_rev를 바꾸지 않는다'
);
select lives_ok(
  $$ select set_config('t.m3', public.add_match(current_setting('t.g')::uuid, 'A', 'B', (
       select jsonb_agg(jsonb_build_object('attendee_id', a.id, 'role', 'field', 'pos', 'FW', 'x', 50, 'd', 0.5))
         from public.attendees a where a.game_id = current_setting('t.g')::uuid), 0)::text, true) $$,
  'add_match: 맞는 version이면 성공'
);
select is(
  (select array[g.version, g.draft_rev, (select m.version from public.matches m where m.id = current_setting('t.m3')::uuid)]
     from public.games g where g.id = current_setting('t.g')::uuid),
  array[1, 4, 0], 'add_match 성공: games.version + 1, 새 쿼터 version은 0'
);
select throws_ok(
  $$ select public.add_match(current_setting('t.g')::uuid, 'A', 'B', '[]'::jsonb, 0) $$,
  'P0001', 'stale', 'add_match: 옛 version(0)으로 다시 보내면 stale'
);

-- ───────── delete_match: games.version ─────────
select throws_ok(
  $$ select public.delete_match(current_setting('t.m3')::uuid, 0) $$,
  'P0001', 'stale', 'delete_match: games.version이 다르면 stale'
);
select is(
  (select array[(select count(*)::int from public.matches where game_id = g.id), g.version, g.draft_rev]
     from public.games g where g.id = current_setting('t.g')::uuid),
  array[4, 1, 4], 'stale delete_match는 쿼터·version·draft_rev를 바꾸지 않는다'
);
select lives_ok(
  $$ select public.delete_match(current_setting('t.m3')::uuid, 1) $$,
  'delete_match: 맞는 version이면 성공'
);
select is(
  (select array[(select count(*)::int from public.matches where game_id = g.id), g.version, g.draft_rev]
     from public.games g where g.id = current_setting('t.g')::uuid),
  array[3, 2, 5], 'delete_match 성공: 쿼터가 지워지고 games.version + 1'
);
select throws_ok(
  $$ select public.delete_match('00000000-0000-0000-0000-000000000000'::uuid, 2) $$,
  'P0001', 'not_found', 'delete_match: 없는 쿼터는 not_found'
);

-- ───────── reorder_matches: games.version ─────────
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], 1) $$,
  'P0001', 'stale', 'reorder_matches: games.version이 다르면 stale'
);
select results_eq(
  $$ select id::text, order_index, version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m0'), 0, 2), (current_setting('t.m1'), 1, 1), (current_setting('t.m2'), 2, 0) $$,
  'stale reorder_matches는 순서·쿼터 version을 바꾸지 않는다'
);
select is(
  public.reorder_matches(current_setting('t.g')::uuid,
    array[current_setting('t.m0'), current_setting('t.m1'), current_setting('t.m2')]::uuid[], 2),
  2, '순서가 그대로면 games.version을 올리지 않고 지금 version을 돌려준다'
);
select is(
  (select array[g.version, g.draft_rev] from public.games g where g.id = current_setting('t.g')::uuid),
  array[2, 5], '순서가 그대로면 draft_rev도 그대로'
);
select is(
  public.reorder_matches(current_setting('t.g')::uuid,
    array[current_setting('t.m2'), current_setting('t.m1'), current_setting('t.m0')]::uuid[], 2),
  3, 'reorder_matches 성공 → 새 games.version(3)을 돌려준다'
);
select results_eq(
  $$ select id::text, order_index, version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m2'), 0, 1), (current_setting('t.m1'), 1, 2), (current_setting('t.m0'), 2, 3) $$,
  'reorder_matches 성공: 순서가 바뀌고 모든 쿼터 version + 1'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m1'), current_setting('t.m2')]::uuid[], 2) $$,
  'P0001', 'stale', 'reorder_matches: 옛 version(2)으로 다시 보내면 stale'
);
select throws_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid, array[current_setting('t.m0')]::uuid[], 3) $$,
  'P0001', 'invalid_order', 'reorder_matches: version이 맞아도 순열이 아니면 invalid_order'
);

-- ───────── exclude_attendee: games.version ─────────
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.eul')::uuid, null, 2) $$,
  'P0001', 'stale', 'exclude_attendee: games.version이 다르면 stale'
);
select is(
  (select excluded_at from public.attendees where id = current_setting('t.eul')::uuid), null,
  'stale exclude_attendee는 제외하지 않는다'
);
select is(
  (select array[g.version, g.draft_rev] from public.games g where g.id = current_setting('t.g')::uuid),
  array[3, 6], 'stale exclude_attendee는 version·draft_rev를 올리지 않는다'
);
-- 을은 모든 쿼터 벤치(m0·m1은 save_slots로 갑만 바뀌었다)
select set_eq(
  $$ select unnest(public.exclude_attendee(current_setting('t.eul')::uuid, null, 3))::text $$,
  $$ values (current_setting('t.m0')), (current_setting('t.m1')), (current_setting('t.m2')) $$,
  'exclude_attendee 성공 → version을 올린 쿼터 id를 돌려준다'
);
select is(
  (select array[g.version, g.draft_rev] from public.games g where g.id = current_setting('t.g')::uuid),
  array[4, 7], 'exclude_attendee 성공: games.version + 1'
);
select results_eq(
  $$ select id::text, version from public.matches where game_id = current_setting('t.g')::uuid order by order_index $$,
  $$ values (current_setting('t.m2'), 2), (current_setting('t.m1'), 3), (current_setting('t.m0'), 4) $$,
  'exclude_attendee: 제외자가 있던 쿼터 version + 1'
);
select throws_ok(
  $$ select public.exclude_attendee(current_setting('t.gap')::uuid, null, 3) $$,
  'P0001', 'stale', 'exclude_attendee: 옛 version(3)으로 보내면 stale'
);

-- 쿼터 version이 올라갔으므로 옛 쿼터 version의 save_slots는 stale
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 2) $$,
  'P0001', 'stale', '제외·순서 바꾸기로 올라간 쿼터 version보다 옛 값이면 save_slots stale'
);
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.slot')::jsonb, 4),
  5, '지금 쿼터 version이면 save_slots 성공'
);

-- last_editor_name은 마지막으로 바꾼 사람 기준이다
set local request.jwt.claims = '{"sub":"abababab-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$ select public.reorder_matches(current_setting('t.g')::uuid,
       array[current_setting('t.m0'), current_setting('t.m1'), current_setting('t.m2')]::uuid[], 4) $$,
  'member: reorder_matches 성공'
);
select is(
  (select last_editor_name from public.games where id = current_setting('t.g')::uuid), null,
  '이름 없는 멤버가 바꾸면 다시 null'
);

select * from finish();
rollback;
