-- Plan 4-B Task 1: events 테이블, 기록 RPC, 지표 뷰
-- owner(박서진), outsider는 다른 사람. 경기 G(추첨됨), G2(추첨됨), G3(게시 전·참석자 없음)
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'e-owner@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000003', 'e-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 지표', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g2', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g3', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): G·G2에 참석자 배정
reset role;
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
  perform set_config('t.m0', (select id::text from public.matches where game_id = current_setting('t.g')::uuid and order_index = 0), true);
  perform set_config('t.sa', (select home_side_id::text from public.matches where id = current_setting('t.m0')::uuid), true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = '갑'), true);
  perform set_config('t.m2', (select id::text from public.matches where game_id = current_setting('t.g2')::uuid and order_index = 0), true);
  perform set_config('t.sa2', (select home_side_id::text from public.matches where id = current_setting('t.m2')::uuid), true);
end $$;

-- ───────── 테이블·권한 ─────────
select has_table('public', 'events', 'events 테이블이 있다');
select ok((select relrowsecurity from pg_class where oid = 'public.events'::regclass), 'events는 RLS가 켜져 있다');

-- ───────── publish_game ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select public.publish_game(current_setting('t.g')::uuid);
select public.publish_game(current_setting('t.g')::uuid);
reset role;
select is(
  (select array_agg(name order by id) from public.events where game_id = current_setting('t.g')::uuid),
  array['game_published', 'game_republished'],
  'publish_game logs game_published once then game_republished'
);
select ok(
  (select bool_and(team_id = current_setting('t.team')::uuid and user_id = 'eeeeeeee-0000-0000-0000-000000000001')
     from public.events where game_id = current_setting('t.g')::uuid),
  'publish events carry team_id and user_id'
);

-- ───────── add_goal ─────────
set local role authenticated;
select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
  'b0000000-0000-0000-0000-000000000001');
reset role;
select is(
  (select count(*)::int from public.events where name = 'goal_recorded' and game_id = current_setting('t.g')::uuid
      and team_id = current_setting('t.team')::uuid and user_id = 'eeeeeeee-0000-0000-0000-000000000001'),
  1, 'add_goal logs goal_recorded'
);
set local role authenticated;
select public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
  'b0000000-0000-0000-0000-000000000001');
reset role;
select is(
  (select count(*)::int from public.events where name = 'goal_recorded' and game_id = current_setting('t.g')::uuid),
  1, 'add_goal idempotent resend logs nothing'
);

-- ───────── 기록 실패는 본래 동작을 막지 않는다 ─────────
alter table public.events add constraint events_block check (false) not valid;
set local role authenticated;
select lives_ok(
  $$ select public.publish_game(current_setting('t.g2')::uuid) $$,
  'publish_game succeeds when events insert fails'
);
select lives_ok(
  $$ select public.add_goal(current_setting('t.m2')::uuid, current_setting('t.sa2')::uuid, null,
       'b0000000-0000-0000-0000-000000000002') $$,
  'add_goal succeeds when events insert fails'
);
reset role;
select ok(
  (select published_at is not null from public.games where id = current_setting('t.g2')::uuid)
  and exists (select 1 from public.goals where client_op_id = 'b0000000-0000-0000-0000-000000000002'),
  'publish and goal persisted despite logging failure'
);
alter table public.events drop constraint events_block;

-- ───────── log_share_view ─────────
do $$ begin
  perform set_config('t.tok', (select share_token from public.games where id = current_setting('t.g')::uuid), true);
  perform set_config('t.tok3', (select share_token from public.games where id = current_setting('t.g3')::uuid), true);
end $$;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select lives_ok($$ select public.log_share_view(current_setting('t.tok')) $$, 'log_share_view callable by anon');
reset role;
select is(
  (select count(*)::int from public.events where name = 'share_link_viewed' and game_id = current_setting('t.g')::uuid
      and team_id = current_setting('t.team')::uuid and user_id is null),
  1, 'log_share_view as anon logs with null user'
);
-- 전체 개수는 e2e 잔여분이 섞이므로 여기까지의 개수를 기준으로 증가분만 본다
select set_config('t.sv', (select count(*) from public.events where name = 'share_link_viewed')::text, true);
set local role anon;
select public.log_share_view('no-such-token');
reset role;
select is((select count(*)::int from public.events where name = 'share_link_viewed') - current_setting('t.sv')::int, 0, 'log_share_view unknown token logs nothing');
select public.log_share_view(current_setting('t.tok3'));
select is((select count(*)::int from public.events where name = 'share_link_viewed') - current_setting('t.sv')::int, 0, 'log_share_view unpublished game logs nothing');
update public.games set share_closed = true where id = current_setting('t.g')::uuid;
set local role anon;
select public.log_share_view(current_setting('t.tok'));
reset role;
select is((select count(*)::int from public.events where name = 'share_link_viewed') - current_setting('t.sv')::int, 0, 'log_share_view closed link logs nothing');
update public.games set share_closed = false where id = current_setting('t.g')::uuid;

-- ───────── log_draft_opened ─────────
-- 이전 실행(e2e)이 남긴 draft_opened가 있을 수 있어 호출 전 개수를 기준으로 삼는다
select set_config('t.base', (select count(*) from public.events where name = 'draft_opened' and team_id is null and game_id is null and user_id is null)::text, true);
set local role anon;
select public.log_draft_opened();
reset role;
select is(
  (select count(*)::int from public.events where name = 'draft_opened' and team_id is null and game_id is null and user_id is null) - current_setting('t.base')::int,
  1, 'log_draft_opened as anon logs draft_opened with null team and user'
);

-- ───────── log_result_shared ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select public.log_result_shared(current_setting('t.g')::uuid);
reset role;
select is(
  (select count(*)::int from public.events where name = 'result_shared' and game_id = current_setting('t.g')::uuid
      and team_id = current_setting('t.team')::uuid and user_id = 'eeeeeeee-0000-0000-0000-000000000001'),
  1, 'log_result_shared logs for member'
);
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$ select public.log_result_shared(current_setting('t.g')::uuid) $$,
  'P0001', 'not_authenticated', 'log_result_shared: 로그인 없이 → not_authenticated');
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.log_result_shared('00000000-0000-0000-0000-00000000dead') $$,
  'P0001', 'not_found', 'log_result_shared: 없는 경기 → not_found');
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.log_result_shared(current_setting('t.g')::uuid) $$,
  'P0001', 'not_member', 'log_result_shared: 멤버가 아니면 → not_member');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.log_result_shared(current_setting('t.g')::uuid) $$,
  '42501', null, 'log_result_shared: anon은 실행하지 못한다');

-- ───────── 접근 차단 ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$ select * from public.events $$, '42501', null, 'authenticated cannot select events');
select throws_ok($$ insert into public.events (name) values ('draft_opened') $$, '42501', null, 'authenticated cannot insert events');
select throws_ok($$ select public.log_event('draft_opened', null, null) $$, '42501', null, 'authenticated cannot execute log_event');
set local role anon;
select throws_ok($$ select * from public.events $$, '42501', null, 'anon cannot select events');
select throws_ok($$ select * from public.metrics_weekly_active_teams $$, '42501', null, 'anon cannot select metrics_weekly_active_teams');
set local role authenticated;
select throws_ok($$ select * from public.metrics_weekly_active_teams $$, '42501', null, 'authenticated cannot select metrics_weekly_active_teams');
select throws_ok($$ select * from public.metrics_first_publish_rate $$, '42501', null, 'authenticated cannot select metrics_first_publish_rate');
select throws_ok($$ select * from public.metrics_second_game_reuse $$, '42501', null, 'authenticated cannot select metrics_second_game_reuse');
select throws_ok($$ select * from public.metrics_wau_mau $$, '42501', null, 'authenticated cannot select metrics_wau_mau');
set local role anon;
select throws_ok($$ select * from public.metrics_first_publish_rate $$, '42501', null, 'anon cannot select metrics_first_publish_rate');
reset role;

-- ───────── 뷰 값(postgres가 직접 삽입) ─────────
select ok((select teams_published >= 1 from public.metrics_first_publish_rate), 'metrics_first_publish_rate teams_published >= 1');
select ok((select views_7d >= 1 and views_30d >= views_7d from public.metrics_wau_mau), 'metrics_wau_mau views_7d counts share_link_viewed');
select ok((select active_teams >= 1 from public.metrics_weekly_active_teams
            where week = date_trunc('week', now() at time zone 'Asia/Seoul')::date), 'metrics_weekly_active_teams counts this week');

create temp table base as select eligible_teams, reused_teams from public.metrics_second_game_reuse;

-- 모임 하나를 심는다: 첫 게시(p_first_ago일 전, 경기 날짜 p_d0일 전), 두 번째 게시(p_second_ago일 전, 경기 날짜 p_d1일 전)
create function pg_temp.seed_team(p_name text, p_first_ago int, p_d0 int, p_second_ago int, p_d1 int)
returns void language plpgsql as $f$
declare
  v_t uuid := gen_random_uuid(); v_g uuid;
  v_base timestamptz := (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') + interval '12 hours';
begin
  insert into public.teams (id, name, created_by) values (v_t, p_name, 'eeeeeeee-0000-0000-0000-000000000001');
  v_g := gen_random_uuid();
  insert into public.games (id, team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
    values (v_g, v_t, v_base - make_interval(days => p_d0), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001');
  insert into public.events (name, team_id, game_id, created_at) values ('game_published', v_t, v_g, now() - make_interval(days => p_first_ago));
  if p_second_ago is not null then
    v_g := gen_random_uuid();
    insert into public.games (id, team_id, starts_at, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, created_by)
      values (v_g, v_t, v_base - make_interval(days => p_d1), 'futsal', 'quarter', 5, 2, 15, 120, 15, 'eeeeeeee-0000-0000-0000-000000000001');
    insert into public.events (name, team_id, game_id, created_at) values ('game_published', v_t, v_g, now() - make_interval(days => p_second_ago));
  end if;
end $f$;

-- 20일 전 첫 게시 + 15일 전(5일 뒤) 다른 날짜 경기 게시 → 대상이며 재사용
select pg_temp.seed_team('R', 20, 20, 15, 15);
select is((select v.eligible_teams - b.eligible_teams from public.metrics_second_game_reuse v, base b), 1::bigint, 'reuse team is eligible');
select is((select v.reused_teams - b.reused_teams from public.metrics_second_game_reuse v, base b), 1::bigint,
  'metrics_second_game_reuse counts other-date game within 14 days');
-- 같은 서울 날짜의 두 번째 경기 → 대상이지만 재사용 아님
select pg_temp.seed_team('S', 20, 20, 15, 20);
select is((select (v.eligible_teams - b.eligible_teams)::text || '/' || (v.reused_teams - b.reused_teams)::text from public.metrics_second_game_reuse v, base b), '2/1',
  'metrics_second_game_reuse same-date second game does not count');
-- 3일 전 첫 게시 → 대상 아님
select pg_temp.seed_team('N', 3, 3, null, null);
select is((select (v.eligible_teams - b.eligible_teams)::text || '/' || (v.reused_teams - b.reused_teams)::text from public.metrics_second_game_reuse v, base b), '2/1',
  'metrics_second_game_reuse team first published 3 days ago is not eligible');

-- 모임이 지워져도(FK 없는 events에 기록은 남는다) 게시 모임 수가 만든 모임 수를 넘지 않는다
create temp table rate_base as select teams_published from public.metrics_first_publish_rate;
insert into public.events (name, team_id, game_id) values ('game_published', gen_random_uuid(), gen_random_uuid());
select is((select v.teams_published - b.teams_published from public.metrics_first_publish_rate v, rate_base b), 0::bigint,
  'metrics_first_publish_rate ignores events of deleted teams');

select * from finish();
rollback;
