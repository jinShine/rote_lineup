-- 저장 큐(스펙 §9.10): save_slots(p_match, p_slots, p_version, p_client_op_id)
--   * 같은 client_op_id가 이미 반영됐으면 아무것도 하지 않고 그 작업이 만든 version을 돌려준다(성공).
--     검사는 경기 잠금 뒤, version 검사 전에 한다(첫 시도가 반영됐는데 응답만 잃은 재전송이 stale이 되지 않게).
--   * 없으면 처리하고 client_ops에 같은 트랜잭션으로 기록한다. null이면 기록하지 않는다(복사 경로).
--   * 다른 쿼터(경기)에서 쓴 client_op_id면 invalid_input.
--   * client_ops는 RLS on, 정책·권한 없음(RPC로만).
-- owner·member가 같은 모임, outsider는 다른 사람. 경기 G(2팀, 쿼터 2개, 추첨됨)
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

insert into auth.users (id, email) values
  ('cdcdcdcd-0000-0000-0000-000000000001', 'q-owner@test.local'),
  ('cdcdcdcd-0000-0000-0000-000000000002', 'q-member@test.local'),
  ('cdcdcdcd-0000-0000-0000-000000000003', 'q-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 큐', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g2', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): member, 팀 배정(A: 갑, B: 병)과 쿼터마다 배치. 두 경기 모두
reset role;
insert into public.team_members (team_id, user_id, role, display_name)
  values (current_setting('t.team')::uuid, 'cdcdcdcd-0000-0000-0000-000000000002', 'member', '이준호');
do $$
declare
  v_g uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid;
begin
  foreach v_g in array array[current_setting('t.g')::uuid, current_setting('t.g2')::uuid] loop
    select id into v_a from public.sides where game_id = v_g and label = 'A';
    select id into v_b from public.sides where game_id = v_g and label = 'B';
    insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order) values
      (v_g, v_t, '갑', '갑', v_a, 0), (v_g, v_t, '병', '병', v_b, 0);
    insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
      select m.id, a.side_id, a.id, 'field', 'FW', 50, 0.5
        from public.matches m join public.attendees a on a.game_id = m.game_id
       where m.game_id = v_g;
  end loop;
  perform set_config('t.m0', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 1), true);
  perform set_config('t.x0', (select id::text from public.matches where game_id = current_setting('t.g2')::uuid and order_index = 0), true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = '갑'), true);
  perform set_config('t.gap2', (select id::text from public.attendees where game_id = current_setting('t.g2')::uuid and name_snapshot = '갑'), true);
  perform set_config('t.gk', jsonb_build_array(jsonb_build_object(
    'attendee_id', current_setting('t.gap'), 'role', 'field', 'pos', 'GK', 'x', 20, 'd', 0.1))::text, true);
  perform set_config('t.df', jsonb_build_array(jsonb_build_object(
    'attendee_id', current_setting('t.gap'), 'role', 'field', 'pos', 'DF', 'x', 80, 'd', 0.3))::text, true);
  perform set_config('t.gk2', jsonb_build_array(jsonb_build_object(
    'attendee_id', current_setting('t.gap2'), 'role', 'field', 'pos', 'GK', 'x', 20, 'd', 0.1))::text, true);
end $$;

-- ───────── 테이블·시그니처·권한 ─────────
select has_table('public', 'client_ops', 'client_ops 테이블이 있다');
select ok((select relrowsecurity from pg_class where oid = 'public.client_ops'::regclass), 'client_ops는 RLS가 켜져 있다');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'client_ops'), 0, 'client_ops에는 정책이 없다');
select ok(
  not has_table_privilege('anon', 'public.client_ops', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'public.client_ops', 'select, insert, update, delete'),
  'anon·authenticated는 client_ops에 직접 접근하지 못한다'
);
select hasnt_function('public', 'save_slots', array['uuid', 'jsonb', 'integer'], '예전 save_slots(uuid, jsonb, int)는 없다');
select has_function('public', 'save_slots', array['uuid', 'jsonb', 'integer', 'uuid'], 'save_slots(uuid, jsonb, int, uuid)가 있다');
select ok(
  not has_function_privilege('anon', 'public.save_slots(uuid, jsonb, int, uuid)', 'execute')
  and not has_function_privilege('public', 'public.save_slots(uuid, jsonb, int, uuid)', 'execute'),
  'anon·public은 save_slots를 실행하지 못한다'
);
select ok(has_function_privilege('authenticated', 'public.save_slots(uuid, jsonb, int, uuid)', 'execute'), 'authenticated는 save_slots를 실행한다');

-- ───────── 같은 client_op_id 두 번 → 한 번만 반영 ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.gk')::jsonb, 0, '11111111-1111-4111-8111-111111111111'),
  1, '처음 보낸 작업: 반영하고 새 version(1)'
);
-- 같은 작업을 다시 보낸다(응답을 잃은 재전송). 다른 값으로 보내도 두 번째는 반영하지 않는다
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.df')::jsonb, 0, '11111111-1111-4111-8111-111111111111'),
  1, '같은 client_op_id를 다시 보내면 stale이 아니라 그 작업이 만든 version(1)'
);
select results_eq(
  $$ select p.position_label, p.x from public.placements p
      where p.match_id = current_setting('t.m0')::uuid and p.attendee_id = current_setting('t.gap')::uuid $$,
  $$ values ('GK'::text, 20::real) $$,
  '두 번째 전송은 배치를 바꾸지 않는다'
);
select is(
  (select array[m.version, g.draft_rev] from public.matches m join public.games g on g.id = m.game_id
    where m.id = current_setting('t.m0')::uuid),
  array[1, 1], '두 번째 전송은 version·draft_rev를 올리지 않는다'
);
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.gk')::jsonb, null, '11111111-1111-4111-8111-111111111111'),
  1, '이미 반영된 작업은 version 검사 전에 성공으로 돌려준다(version이 없어도)'
);

-- 반영 뒤 다른 사람이 고쳤어도 재전송은 그 작업이 만든 version을 돌려준다(다음 저장이 stale을 제대로 받도록)
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.df')::jsonb, 1, '22222222-2222-4222-8222-222222222222'),
  2, 'member가 다른 작업으로 version 2를 만든다'
);
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  public.save_slots(current_setting('t.m0')::uuid, current_setting('t.gk')::jsonb, 0, '11111111-1111-4111-8111-111111111111'),
  1, '다른 사람이 고친 뒤 재전송해도 지금 version(2)이 아니라 그 작업의 version(1)'
);
select results_eq(
  $$ select p.position_label from public.placements p
      where p.match_id = current_setting('t.m0')::uuid and p.attendee_id = current_setting('t.gap')::uuid $$,
  $$ values ('DF'::text) $$,
  '재전송은 다른 사람의 변경을 덮어쓰지 않는다'
);

-- stale 거부는 기록하지 않는다(나중에 새 version으로 다시 보내면 반영된다)
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.gk')::jsonb, 0, '33333333-3333-4333-8333-333333333333') $$,
  'P0001', 'stale', '새 작업이 옛 version이면 stale'
);
reset role;
select is(
  (select array_agg(client_op_id::text order by client_op_id) from public.client_ops where game_id = current_setting('t.g')::uuid),
  array['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
  'client_ops에는 반영된 작업만 남는다(stale은 기록되지 않음)'
);
select is(
  (select array[game_id::text, version::text] from public.client_ops where client_op_id = '11111111-1111-4111-8111-111111111111'),
  array[current_setting('t.g'), '1'], 'client_ops는 경기와 그 작업이 만든 version을 기록한다'
);
select is(
  (select match_id::text from public.client_ops where client_op_id = '11111111-1111-4111-8111-111111111111'),
  current_setting('t.m0'), 'client_ops는 쿼터도 기록한다'
);

-- null이면 기록하지 않고 예전처럼 저장한다(복사 경로)
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  public.save_slots(current_setting('t.m1')::uuid, current_setting('t.gk')::jsonb, 0, null),
  1, 'client_op_id 없이도 저장한다'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.x0')::uuid, current_setting('t.gk2')::jsonb, 0, '11111111-1111-4111-8111-111111111111') $$,
  'P0001', 'invalid_input', '다른 경기에서 쓴 client_op_id는 거부한다'
);
select throws_ok(
  $$ select public.save_slots(current_setting('t.m1')::uuid, current_setting('t.gk')::jsonb, 1, '11111111-1111-4111-8111-111111111111') $$,
  'P0001', 'invalid_input', '같은 경기라도 다른 쿼터에서 쓴 client_op_id는 거부한다'
);

-- 멤버가 아니면 잠금에서 막힌다(이미 있는 client_op_id로 version을 알아낼 수 없다)
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid, current_setting('t.gk')::jsonb, 0, '11111111-1111-4111-8111-111111111111') $$,
  'P0001', 'not_member', '모임 멤버가 아니면 client_op_id가 있어도 not_member'
);
select throws_ok(
  $$ select * from public.client_ops $$,
  '42501', null, 'authenticated는 client_ops를 직접 읽지 못한다'
);

-- 경기를 지우면 기록도 지워진다
reset role;
delete from public.games where id = current_setting('t.g')::uuid;
select is((select count(*)::int from public.client_ops where game_id = current_setting('t.g')::uuid), 0, '경기를 지우면 client_ops도 지워진다');

select * from finish();
rollback;
