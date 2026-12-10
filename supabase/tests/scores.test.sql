-- 득점 기록(Plan 4-A): goals 테이블과 add_goal · void_goal · mark_draw
-- owner(박서진)·member(이준호)가 같은 모임, outsider는 다른 사람.
-- 경기 G(2팀 A·B, 쿼터 2개, 추첨됨), 다른 경기 G2, 추첨 전 경기 G3
begin;
create extension if not exists pgtap with schema extensions;

select plan(49);

insert into auth.users (id, email) values
  ('cdcdcdcd-0000-0000-0000-000000000001', 's-owner@test.local'),
  ('cdcdcdcd-0000-0000-0000-000000000002', 's-member@test.local'),
  ('cdcdcdcd-0000-0000-0000-000000000003', 's-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 득점', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g2', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g3', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): member 추가, G·G2에 참석자 배정(A: 갑·정(제외), B: 병)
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
  end loop;
  select id into v_a from public.sides where game_id = current_setting('t.g')::uuid and label = 'A';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order, excluded_at)
    values (current_setting('t.g')::uuid, v_t, '정', '정', v_a, 1, now());
  perform set_config('t.m0', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 1), true);
  perform set_config('t.x0', (select id::text from public.matches where game_id = current_setting('t.g2')::uuid and order_index = 0), true);
  perform set_config('t.u0', (select id::text from public.matches where game_id = current_setting('t.g3')::uuid and order_index = 0), true);
  perform set_config('t.sa', (select home_side_id::text from public.matches where id = current_setting('t.m0')::uuid), true);
  perform set_config('t.sb', (select away_side_id::text from public.matches where id = current_setting('t.m0')::uuid), true);
  perform set_config('t.xa', (select home_side_id::text from public.matches where id = current_setting('t.x0')::uuid), true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = '갑'), true);
  perform set_config('t.byung', (select id::text from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = '병'), true);
  perform set_config('t.jung', (select id::text from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = '정'), true);
  perform set_config('t.gap2', (select id::text from public.attendees where game_id = current_setting('t.g2')::uuid and name_snapshot = '갑'), true);
end $$;

-- ───────── 테이블·권한 ─────────
select has_table('public', 'goals', 'goals 테이블이 있다');
select ok((select relrowsecurity from pg_class where oid = 'public.goals'::regclass), 'goals는 RLS가 켜져 있다');
select ok(
  has_table_privilege('authenticated', 'public.goals', 'select')
  and not has_table_privilege('authenticated', 'public.goals', 'insert, update, delete')
  and not has_table_privilege('anon', 'public.goals', 'select, insert, update, delete'),
  'authenticated는 select만, anon은 접근하지 못한다'
);
select ok(
  not has_function_privilege('authenticated', 'public.bump_score(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.bump_score(uuid)', 'execute'),
  'bump_score는 내부 전용이다'
);

-- ───────── add_goal ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';

create temp table before_rev as
  select draft_rev, score_rev, (select version from public.matches where id = current_setting('t.m0')::uuid) as mver
    from public.games where id = current_setting('t.g')::uuid;
grant select on before_rev to authenticated;

select lives_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
       'a0000000-0000-0000-0000-000000000001') $$,
  'add_goal이 골을 넣는다'
);
select is(
  (select scorer_name_snapshot || '/' || recorded_by_name from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'),
  '갑/박서진', 'add_goal inserts one row with scorer snapshot and recorder name'
);
select is(
  (select (select score_rev from public.games where id = current_setting('t.g')::uuid) - b.score_rev from before_rev b),
  1, 'add_goal bumps score_rev'
);
select ok(
  (select g.draft_rev = b.draft_rev
          and (select version from public.matches where id = current_setting('t.m0')::uuid) = b.mver
     from before_rev b, public.games g where g.id = current_setting('t.g')::uuid),
  'add_goal leaves draft_rev and match version'
);
select is(
  (select last_editor_name from public.games where id = current_setting('t.g')::uuid),
  '박서진', 'add_goal records last_editor_name'
);

-- 멱등: 같은 op id 두 번 → 같은 id, 한 행
select is(
  public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
    'a0000000-0000-0000-0000-000000000001'),
  (select id from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'),
  'add_goal idempotent: 같은 id를 돌려준다'
);
select is(
  (select count(*)::int from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'),
  1, 'add_goal idempotent: 행은 하나'
);
select throws_ok(
  $$ select public.add_goal(current_setting('t.m1')::uuid, current_setting('t.sa')::uuid, null,
       'a0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'invalid_input', 'add_goal rejects op id reused on another match'
);

-- 알 수 없는 선수
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sb')::uuid, null, 'a0000000-0000-0000-0000-000000000002')::text, true); end $$;
select is(
  (select scorer_attendee_id is null and scorer_name_snapshot is null
     from public.goals where id = current_setting('t.last')::uuid),
  true, 'add_goal unknown scorer'
);
-- 제외된 선수는 허용
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.jung')::uuid, 'a0000000-0000-0000-0000-000000000003')::text, true); end $$;
select is(
  (select scorer_name_snapshot from public.goals where id = current_setting('t.last')::uuid),
  '정', 'add_goal allows excluded scorer'
);

-- 거부
select throws_ok(
  $$ select public.add_goal('00000000-0000-0000-0000-00000000dead', current_setting('t.sa')::uuid, null,
       'a0000000-0000-0000-0000-000000000010') $$,
  'P0001', 'not_found', 'add_goal: 없는 경기 → not_found'
);
select throws_ok(
  $$ select public.add_goal(current_setting('t.u0')::uuid, (select home_side_id from public.matches where id = current_setting('t.u0')::uuid), null,
       'a0000000-0000-0000-0000-000000000011') $$,
  'P0001', 'not_drawn', 'add_goal: 추첨 전 경기 → not_drawn'
);
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.xa')::uuid, null,
       'a0000000-0000-0000-0000-000000000012') $$,
  'P0001', 'invalid_side', 'add_goal: 다른 경기의 팀 → invalid_side'
);
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.byung')::uuid,
       'a0000000-0000-0000-0000-000000000013') $$,
  'P0001', 'invalid_scorer', 'add_goal: 다른 팀 참석자 → invalid_scorer'
);
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap2')::uuid,
       'a0000000-0000-0000-0000-000000000014') $$,
  'P0001', 'invalid_scorer', 'add_goal: 다른 경기 참석자 → invalid_scorer'
);

-- 30초 중복 표시. 사전 행은 postgres로 넣는다
reset role;
delete from public.goals where match_id = current_setting('t.m1')::uuid;
insert into public.goals (game_id, match_id, side_id, recorded_by, created_at, client_op_id)
  values (current_setting('t.g')::uuid, current_setting('t.m1')::uuid, current_setting('t.sa')::uuid,
          'cdcdcdcd-0000-0000-0000-000000000002', now() - interval '20 seconds', 'b0000000-0000-0000-0000-000000000001');
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m1')::uuid, current_setting('t.sa')::uuid, null, 'b0000000-0000-0000-0000-000000000011')::text, true); end $$;
select is(
  (select maybe_duplicate from public.goals where id = current_setting('t.last')::uuid),
  true, '다른 기록자의 20초 전 골이 있으면 maybe_duplicate'
);

reset role;
delete from public.goals where match_id = current_setting('t.m1')::uuid;
insert into public.goals (game_id, match_id, side_id, recorded_by, created_at, client_op_id)
  values (current_setting('t.g')::uuid, current_setting('t.m1')::uuid, current_setting('t.sa')::uuid,
          'cdcdcdcd-0000-0000-0000-000000000002', now() - interval '40 seconds', 'b0000000-0000-0000-0000-000000000002');
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m1')::uuid, current_setting('t.sa')::uuid, null, 'b0000000-0000-0000-0000-000000000012')::text, true); end $$;
select is(
  (select maybe_duplicate from public.goals where id = current_setting('t.last')::uuid),
  false, '40초 전 골이면 maybe_duplicate가 아니다'
);

reset role;
delete from public.goals where match_id = current_setting('t.m1')::uuid;
insert into public.goals (game_id, match_id, side_id, recorded_by, created_at, client_op_id)
  values (current_setting('t.g')::uuid, current_setting('t.m1')::uuid, current_setting('t.sa')::uuid,
          'cdcdcdcd-0000-0000-0000-000000000001', now() - interval '20 seconds', 'b0000000-0000-0000-0000-000000000003');
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m1')::uuid, current_setting('t.sa')::uuid, null, 'b0000000-0000-0000-0000-000000000013')::text, true); end $$;
select is(
  (select maybe_duplicate from public.goals where id = current_setting('t.last')::uuid),
  false, '같은 기록자면 maybe_duplicate가 아니다'
);

reset role;
delete from public.goals where match_id = current_setting('t.m1')::uuid;
insert into public.goals (game_id, match_id, side_id, recorded_by, created_at, voided_at, client_op_id)
  values (current_setting('t.g')::uuid, current_setting('t.m1')::uuid, current_setting('t.sa')::uuid,
          'cdcdcdcd-0000-0000-0000-000000000002', now() - interval '20 seconds', now(), 'b0000000-0000-0000-0000-000000000004');
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin perform set_config('t.last', public.add_goal(current_setting('t.m1')::uuid, current_setting('t.sa')::uuid, null, 'b0000000-0000-0000-0000-000000000014')::text, true); end $$;
select is(
  (select maybe_duplicate from public.goals where id = current_setting('t.last')::uuid),
  false, '무효 골은 중복 판단에서 빠진다'
);

-- 무승부 표시는 골을 넣으면 풀린다
reset role;
update public.matches set draw_marked = true where id = current_setting('t.u0')::uuid;
update public.matches set draw_marked = true where id = current_setting('t.x0')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select lives_ok(
  $$ select public.add_goal(current_setting('t.x0')::uuid, current_setting('t.xa')::uuid, null,
       'a0000000-0000-0000-0000-000000000020') $$,
  'G2에 골을 넣는다'
);
select is(
  (select draw_marked from public.matches where id = current_setting('t.x0')::uuid),
  false, 'add_goal clears draw_marked'
);

-- 멤버가 아닌 사람 · 로그인 없음 · anon
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, null,
       'a0000000-0000-0000-0000-000000000030') $$,
  'P0001', 'not_member', 'add_goal: 다른 모임 사람 → not_member'
);
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, null,
       'a0000000-0000-0000-0000-000000000031') $$,
  'P0001', 'not_authenticated', 'add_goal: 로그인 없이 → not_authenticated'
);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, null,
       'a0000000-0000-0000-0000-000000000032') $$,
  '42501', null, 'add_goal: anon은 실행하지 못한다'
);

-- ───────── void_goal ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select set_config('t.goal', (select id::text from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'), true);
select lives_ok(
  $$ select public.void_goal((select id from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'), true) $$,
  'void_goal이 골을 무효로 한다'
);
select ok(
  (select voided_at is not null and voided_by_name = '박서진' from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'),
  'void_goal: voided_at과 voided_by_name'
);
select lives_ok(
  $$ select public.void_goal((select id from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'), true) $$,
  'void_goal: 이미 무효면 성공(아무것도 안 함)'
);
select lives_ok(
  $$ select public.void_goal((select id from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'), false) $$,
  'void_goal: 복구'
);
select ok(
  (select voided_at is null and voided_by_name is null from public.goals where client_op_id = 'a0000000-0000-0000-0000-000000000001'),
  'void_goal: 복구하면 voided_at·voided_by_name이 null'
);
select throws_ok(
  $$ select public.void_goal('00000000-0000-0000-0000-00000000dead', true) $$,
  'P0001', 'not_found', 'void_goal: 없는 골 → not_found'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.void_goal(current_setting('t.goal')::uuid, true) $$,
  'P0001', 'not_member', 'void_goal: 다른 모임 사람 → not_member'
);
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.void_goal(current_setting('t.goal')::uuid, true) $$,
  'P0001', 'not_authenticated', 'void_goal: 로그인 없이 → not_authenticated'
);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.void_goal('00000000-0000-0000-0000-00000000dead', true) $$,
  '42501', null, 'void_goal: anon은 실행하지 못한다'
);

-- ───────── mark_draw ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select lives_ok($$ select public.mark_draw(current_setting('t.u0')::uuid, true) $$, 'mark_draw 켜기');
select is((select draw_marked from public.matches where id = current_setting('t.u0')::uuid), true, 'mark_draw on');
select lives_ok($$ select public.mark_draw(current_setting('t.u0')::uuid, false) $$, 'mark_draw 끄기');
select is((select draw_marked from public.matches where id = current_setting('t.u0')::uuid), false, 'mark_draw off');
select throws_ok(
  $$ select public.mark_draw(current_setting('t.m0')::uuid, true) $$,
  'P0001', 'has_goals', 'mark_draw: 유효한 골이 있으면 has_goals'
);
select throws_ok(
  $$ select public.mark_draw('00000000-0000-0000-0000-00000000dead', true) $$,
  'P0001', 'not_found', 'mark_draw: 없는 경기 → not_found'
);

reset role;
update public.goals set voided_at = now() where match_id = current_setting('t.x0')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select lives_ok(
  $$ select public.mark_draw(current_setting('t.x0')::uuid, true) $$,
  'mark_draw: 무효 골만 있으면 허용'
);
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.mark_draw(current_setting('t.u0')::uuid, true) $$,
  'P0001', 'not_member', 'mark_draw: 다른 모임 사람 → not_member'
);
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.mark_draw(current_setting('t.u0')::uuid, true) $$,
  'P0001', 'not_authenticated', 'mark_draw: 로그인 없이 → not_authenticated'
);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select public.mark_draw('00000000-0000-0000-0000-00000000dead', true) $$,
  '42501', null, 'mark_draw: anon은 실행하지 못한다'
);
set local role authenticated;

-- ───────── RLS ─────────
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000002","role":"authenticated"}';
select ok((select count(*) from public.goals) > 0, 'goals readable by member');
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.goals), 0, 'goals not readable by outsider');

select * from finish();
rollback;
