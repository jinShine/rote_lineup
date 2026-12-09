-- 묶음(bundle_no): bundle_attendees·unbundle, remove_attendee(s)의 1명 남은 묶음 정리
-- owner가 모임·경기 두 개(G, H)를 만들고, outsider는 다른 모임을 가진다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

insert into auth.users (id, email) values
  ('cccccccc-0000-0000-0000-000000000001', 'c-owner@test.local'),
  ('cccccccc-0000-0000-0000-000000000003', 'c-outsider@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 묶음', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
  perform set_config('t.h', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
select public.create_team('FC 남', 'futsal', null);

-- 준비(postgres): G에 a,b,c,d(팀원) + e(임시) + x(제외됨), H에 h1,h2
reset role;
do $$
declare
  v uuid;
  p uuid;
  n text;
  k text;
begin
  foreach k in array array['a','b','c','d','x'] loop
    n := '선수' || k;
    insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, n) returning id into p;
    insert into public.attendees (game_id, team_id, player_id, name_snapshot)
      values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, p, n) returning id into v;
    perform set_config('t.' || k, v::text, true);
    perform set_config('t.p' || k, p::text, true);
  end loop;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '용병', '용병') returning id into v;
  perform set_config('t.e', v::text, true);
  update public.attendees set excluded_at = now() where id = current_setting('t.x')::uuid;

  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.h')::uuid, current_setting('t.team')::uuid, current_setting('t.pa')::uuid, '선수a') returning id into v;
  perform set_config('t.h1', v::text, true);
  insert into public.attendees (game_id, team_id, player_id, name_snapshot)
    values (current_setting('t.h')::uuid, current_setting('t.team')::uuid, current_setting('t.pb')::uuid, '선수b') returning id into v;
  perform set_config('t.h2', v::text, true);
end $$;

-- 컬럼
select has_column('public', 'attendees', 'bundle_no', 'attendees.bundle_no 컬럼');
select throws_ok(
  $$ update public.attendees set bundle_no = 0 where id = current_setting('t.a')::uuid $$,
  '23514', null, 'bundle_no는 양수만'
);

-- ── bundle_attendees 거부 ──
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.b')::uuid]) $$,
  'P0001', 'not_authenticated', '로그인 없이 bundle_attendees → not_authenticated'
);

set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.b')::uuid]) $$,
  'P0001', 'not_member', 'outsider: bundle_attendees → not_member'
);

set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.bundle_attendees(gen_random_uuid(), array[current_setting('t.a')::uuid, current_setting('t.b')::uuid]) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.h1')::uuid]) $$,
  'P0001', 'invalid_attendee', '다른 경기 참석자 → invalid_attendee'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.x')::uuid]) $$,
  'P0001', 'invalid_attendee', '제외된 참석자 → invalid_attendee'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, gen_random_uuid()]) $$,
  'P0001', 'invalid_attendee', '없는 참석자 → invalid_attendee'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, null::uuid]) $$,
  'P0001', 'invalid_attendee', 'null id → invalid_attendee'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, null) $$,
  'P0001', 'invalid_attendee', 'null 배열 → invalid_attendee'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid]) $$,
  'P0001', 'too_few', '1명 → too_few'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.a')::uuid]) $$,
  'P0001', 'too_few', '중복 제거 후 1명 → too_few'
);
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, '{}'::uuid[]) $$,
  'P0001', 'too_few', '빈 배열 → too_few'
);
select is(
  (select count(*)::int from public.attendees where bundle_no is not null),
  0, '거부된 호출은 묶음을 바꾸지 않는다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  0, '거부된 호출은 리비전을 올리지 않는다'
);

-- ── bundle_attendees 성공 ──
select is(
  public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.b')::uuid]),
  1::smallint, '첫 묶음은 1번'
);
select results_eq(
  $$ select name_snapshot, bundle_no from public.attendees where game_id = current_setting('t.g')::uuid and bundle_no is not null order by name_snapshot $$,
  $$ values ('선수a'::text, 1::smallint), ('선수b'::text, 1::smallint) $$,
  'a, b가 1번 묶음'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  1, '묶기는 bump_game'
);
select is(
  public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.d')::uuid, current_setting('t.e')::uuid]),
  2::smallint, '두 번째 묶음은 2번(임시 선수 포함)'
);

-- 합치기: 1번 {a,b}에 b,c를 묶으면 a,b,c 모두 새 번호 3
select is(
  public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.b')::uuid, current_setting('t.c')::uuid]),
  3::smallint, '합친 묶음은 max+1 = 3번'
);
select results_eq(
  $$ select name_snapshot, bundle_no from public.attendees where game_id = current_setting('t.g')::uuid and bundle_no is not null order by name_snapshot $$,
  $$ values ('선수a'::text, 3::smallint), ('선수b'::text, 3::smallint), ('선수c'::text, 3::smallint),
            ('선수d'::text, 2::smallint), ('용병'::text, 2::smallint) $$,
  '기존 묶음 전원(a)까지 3번으로, 1번은 사라지고 2번은 그대로'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  3, '합치기도 bump_game'
);

-- 다른 경기: 번호는 경기마다 따로 1부터
select is(
  public.bundle_attendees(current_setting('t.h')::uuid, array[current_setting('t.h1')::uuid, current_setting('t.h2')::uuid]),
  1::smallint, '다른 경기의 묶음 번호는 따로 센다'
);

-- ── unbundle ──
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, 2::smallint) $$,
  'P0001', 'not_authenticated', '로그인 없이 unbundle → not_authenticated'
);
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, 2::smallint) $$,
  'P0001', 'not_member', 'outsider: unbundle → not_member'
);
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.unbundle(gen_random_uuid(), 2::smallint) $$,
  'P0001', 'not_found', '없는 경기 → not_found'
);
select throws_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, 1::smallint) $$,
  'P0001', 'not_found', '없는 묶음 번호 → not_found'
);
select throws_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, null::smallint) $$,
  'P0001', 'not_found', 'null 묶음 번호 → not_found'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  3, '거부된 unbundle은 리비전을 올리지 않는다'
);

select lives_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, 2::smallint) $$,
  'unbundle 2번'
);
select results_eq(
  $$ select name_snapshot, bundle_no from public.attendees where game_id = current_setting('t.g')::uuid and bundle_no is not null order by name_snapshot $$,
  $$ values ('선수a'::text, 3::smallint), ('선수b'::text, 3::smallint), ('선수c'::text, 3::smallint) $$,
  '2번 묶음만 풀린다'
);
select is(
  (select draft_rev from public.games where id = current_setting('t.g')::uuid),
  4, '풀기는 bump_game'
);

-- ── 빼기 후 1명 남은 묶음 해제 ──
select lives_ok($$ select public.remove_attendee(current_setting('t.c')::uuid) $$, 'c 빼기');
select results_eq(
  $$ select name_snapshot, bundle_no from public.attendees where game_id = current_setting('t.g')::uuid and bundle_no is not null order by name_snapshot $$,
  $$ values ('선수a'::text, 3::smallint), ('선수b'::text, 3::smallint) $$,
  '2명 남은 묶음은 그대로'
);
select lives_ok($$ select public.remove_attendee(current_setting('t.b')::uuid) $$, 'b 빼기');
select is(
  (select bundle_no from public.attendees where id = current_setting('t.a')::uuid),
  null, 'remove_attendee: 1명 남은 묶음은 해제'
);

select is(
  public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.d')::uuid, current_setting('t.e')::uuid]),
  1::smallint, '묶음이 없으면 다시 1번'
);
select is(
  public.remove_attendees(current_setting('t.g')::uuid, array[current_setting('t.d')::uuid]),
  1, 'remove_attendees로 d 빼기'
);
select is(
  (select bundle_no from public.attendees where id = current_setting('t.e')::uuid),
  null, 'remove_attendees: 1명 남은 묶음은 해제'
);
select results_eq(
  $$ select bundle_no from public.attendees where game_id = current_setting('t.h')::uuid order by name_snapshot $$,
  $$ values (1::smallint), (1::smallint) $$,
  '다른 경기의 묶음은 그대로'
);

-- ── 추첨 뒤 / 게시 스냅샷 ──
reset role;
update public.attendees set side_id = (select id from public.sides where game_id = current_setting('t.h')::uuid and label = 'A')
 where id = current_setting('t.h1')::uuid;
update public.attendees set side_id = (select id from public.sides where game_id = current_setting('t.h')::uuid and label = 'B')
 where id = current_setting('t.h2')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.h')::uuid, array[current_setting('t.h1')::uuid, current_setting('t.h2')::uuid]) $$,
  'P0001', 'already_drawn', '추첨 뒤 bundle_attendees → already_drawn'
);
select throws_ok(
  $$ select public.unbundle(current_setting('t.h')::uuid, 1::smallint) $$,
  'P0001', 'already_drawn', '추첨 뒤 unbundle → already_drawn'
);
select lives_ok($$ select public.publish_game(current_setting('t.h')::uuid) $$, '게시');
select ok(
  (select published_snapshot::text not like '%bundle%' from public.games where id = current_setting('t.h')::uuid),
  '게시 스냅샷에 묶음 정보 없음'
);

-- ── 실행 권한 ──
reset role;
set local role anon;
select throws_ok(
  $$ select public.bundle_attendees(current_setting('t.g')::uuid, array[current_setting('t.a')::uuid, current_setting('t.e')::uuid]) $$,
  '42501', null, 'anon: bundle_attendees 실행 불가'
);
select throws_ok(
  $$ select public.unbundle(current_setting('t.g')::uuid, 1::smallint) $$,
  '42501', null, 'anon: unbundle 실행 불가'
);
reset role;
select ok(
  has_function_privilege('authenticated', 'public.bundle_attendees(uuid, uuid[])', 'execute')
  and has_function_privilege('authenticated', 'public.unbundle(uuid, smallint)', 'execute')
  and not has_function_privilege('public', 'public.bundle_attendees(uuid, uuid[])', 'execute')
  and not has_function_privilege('public', 'public.unbundle(uuid, smallint)', 'execute'),
  'authenticated만 bundle_attendees·unbundle 실행 가능'
);

select * from finish();
rollback;
