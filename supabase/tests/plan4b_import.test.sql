-- Plan 4-B Task 7: import_draft(짜보기 초안 → 모임·경기·추첨·게시를 한 트랜잭션으로)
-- 박서진(authenticated)이 2팀 4대4(+벤치) 10명 초안을 가져온다. 초안 jsonb는 toImportPayload 모양 그대로
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

insert into auth.users (id, email) values
  ('dddddddd-0000-0000-0000-000000000001', 'i-owner@test.local'),
  ('dddddddd-0000-0000-0000-000000000002', 'i-other@test.local');

-- 초안 만들기: n명, A팀 a명(나머지 B팀). 1Q A:B, 2Q B:A. 팀마다 앞 4명은 필드, 나머지는 벤치.
-- 2Q에서는 p1이 벤치로, p{a}가 필드(GK)로 바뀐다
create function pg_temp.mk_draft(n int, a int) returns jsonb language sql as $$
  with ps as (
    select i, 'p' || i as k, case when i <= a then i else i - a end as rank_in_team
      from generate_series(1, n) i
  )
  select jsonb_build_object(
    'v', 1,
    'setup', jsonb_build_object('sport', 'futsal', 'period_mode', 'quarter', 'format', 4, 'team_count', 2,
                                'qmin', 15, 'rental', 120, 'brk', 15),
    'players', (select jsonb_agg(jsonb_build_object('key', k, 'name', '선수' || i) order by i) from ps),
    'teams', jsonb_build_object(
      'A', (select jsonb_agg(k order by i) from ps where i <= a),
      'B', (select jsonb_agg(k order by i) from ps where i > a)),
    'matches', jsonb_build_array(
      jsonb_build_object('home', 'A', 'away', 'B', 'slots', (
        select jsonb_agg(jsonb_build_object(
                 'key', k,
                 'role', case when rank_in_team <= 4 then 'field' else 'bench' end,
                 'pos', case when rank_in_team <= 4 then 'P' || i end,
                 'x', 50, 'd', 0.5) order by i) from ps)),
      jsonb_build_object('home', 'B', 'away', 'A', 'slots', (
        select jsonb_agg(jsonb_build_object(
                 'key', k,
                 'role', case when i = 1 then 'bench' when i = a then 'field'
                              when rank_in_team <= 4 then 'field' else 'bench' end,
                 'pos', case when i = 1 then null when i = a then 'GK'
                             when rank_in_team <= 4 then 'P' || i end,
                 'x', 50, 'd', 0.5) order by i) from ps)))
  );
$$;

do $$
declare
  d jsonb := pg_temp.mk_draft(10, 5);
begin
  perform set_config('t.d', d::text, true);
  perform set_config('t.d61', pg_temp.mk_draft(61, 31)::text, true);
  perform set_config('t.diff2', pg_temp.mk_draft(10, 6)::text, true);
  -- 3명(2팀): A 2명, B 1명
  perform set_config('t.d3', jsonb_build_object(
    'v', 1, 'setup', d -> 'setup',
    'players', '[{"key":"p1","name":"선수1"},{"key":"p2","name":"선수2"},{"key":"p3","name":"선수3"}]'::jsonb,
    'teams', '{"A":["p1","p2"],"B":["p3"]}'::jsonb,
    'matches', '[{"home":"A","away":"B","slots":[
       {"key":"p1","role":"field","pos":null,"x":50,"d":0.5},
       {"key":"p2","role":"field","pos":null,"x":50,"d":0.5},
       {"key":"p3","role":"field","pos":null,"x":50,"d":0.5}]}]'::jsonb)::text, true);
  -- 2팀 초안인데 C팀 라벨이 있다
  perform set_config('t.dC', jsonb_set(jsonb_set(d, '{teams,B}', (d -> 'teams' -> 'B') - 4), '{teams,C}', '["p10"]')::text, true);
  -- p10이 어느 팀에도 없다
  perform set_config('t.dmiss', jsonb_set(d, '{teams,B}', (d -> 'teams' -> 'B') - 4)::text, true);
  -- NFC가 다른 같은 이름 둘
  perform set_config('t.ddup', jsonb_set(jsonb_set(d, '{players,0,name}', to_jsonb('김민수'::text)),
    '{players,1,name}', to_jsonb(normalize('김민수', nfd)))::text, true);
  -- 1Q 첫 슬롯 key를 모르는 값으로
  perform set_config('t.dbad', jsonb_set(d, '{matches,0,slots,0,key}', '"zz"')::text, true);
end $$;

-- ───────── 정상 가져오기 ─────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select set_config('t.r', public.import_draft(' 토요 풋살 ', current_setting('t.d')::jsonb, 'eeeeeeee-0000-0000-0000-000000000001')::text, true);
reset role;
do $$ begin
  perform set_config('t.team', current_setting('t.r')::jsonb ->> 'team_id', true);
  perform set_config('t.game', current_setting('t.r')::jsonb ->> 'game_id', true);
end $$;

select ok(
  (select t.name = '토요 풋살' from public.teams t where t.id = current_setting('t.team')::uuid)
  and exists (select 1 from public.team_members m
               where m.team_id = current_setting('t.team')::uuid
                 and m.user_id = 'dddddddd-0000-0000-0000-000000000001' and m.role = 'owner'),
  'import_draft creates team with caller as owner'
);

select ok(
  (select count(*) from public.players p where p.team_id = current_setting('t.team')::uuid) = 10
  and (select count(*) from public.attendees a
         join public.players p on p.id = a.player_id
        where a.game_id = current_setting('t.game')::uuid and a.name_snapshot = p.display_name
          and p.display_name in (select '선수' || i from generate_series(1, 10) i)) = 10,
  'import_draft creates players and attendees for every name'
);

select ok(
  (select g.starts_at = date_trunc('hour', now()) + interval '1 hour' and g.venue is null
     from public.games g where g.id = current_setting('t.game')::uuid),
  'import_draft starts at next whole hour'
);

select is(
  (select p.role || ':' || coalesce(p.position_label, '-') || ':' || s.label
     from public.placements p
     join public.matches m on m.id = p.match_id
     join public.attendees a on a.id = p.attendee_id
     join public.sides s on s.id = a.side_id
    where m.game_id = current_setting('t.game')::uuid and m.order_index = 0 and a.name_snapshot = '선수1'),
  'field:P1:A',
  'import_draft placements match draft keys'
);

select is(
  (select array_agg(h.label || w.label order by m.order_index)
     from public.matches m
     join public.sides h on h.id = m.home_side_id
     join public.sides w on w.id = m.away_side_id
    where m.game_id = current_setting('t.game')::uuid),
  array['AB', 'BA'],
  'matches follow draft pairs'
);

select ok(
  (select g.status = 'published' and g.published_snapshot is not null and g.published_rev = g.draft_rev
          and g.draft_rev > 0
     from public.games g where g.id = current_setting('t.game')::uuid),
  'import_draft publishes with snapshot and published_rev = draft_rev'
);

select is(
  (select array_agg(e.name order by e.id) from public.events e where e.game_id = current_setting('t.game')::uuid),
  array['game_published'],
  'import_draft logs one game_published'
);

-- 로그인해 만든 경기처럼 고치고 다시 게시할 수 있다
do $$ begin
  perform set_config('t.m0', (select id::text from public.matches
                               where game_id = current_setting('t.game')::uuid and order_index = 0), true);
  perform set_config('t.m0v', (select version::text from public.matches where id = current_setting('t.m0')::uuid), true);
  perform set_config('t.a1', (select id::text from public.attendees
                               where game_id = current_setting('t.game')::uuid and name_snapshot = '선수1'), true);
end $$;
set local role authenticated;
select lives_ok(
  $$ select public.save_slots(current_setting('t.m0')::uuid,
       jsonb_build_array(jsonb_build_object('attendee_id', current_setting('t.a1'), 'role', 'field', 'pos', 'GK', 'x', 40, 'd', 0.2)),
       current_setting('t.m0v')::int, null) $$,
  'imported game is editable like a login game: save_slots'
);
select lives_ok(
  $$ select public.publish_game(current_setting('t.game')::uuid) $$,
  'imported game is editable like a login game: publish_game again'
);
reset role;
select is(
  (select array_agg(e.name order by e.id) from public.events e where e.game_id = current_setting('t.game')::uuid),
  array['game_published', 'game_republished'],
  'imported game is editable like a login game: game_republished'
);

-- ───────── 같은 op id 재전송(응답을 잃고 다시 누름) ─────────
do $$ begin
  perform set_config('t.cnt0', ((select count(*) from public.teams) || ':' || (select count(*) from public.players)
                                || ':' || (select count(*) from public.games) || ':' || (select count(*) from public.events)), true);
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select is(
  public.import_draft(' 토요 풋살 ', current_setting('t.d')::jsonb, 'eeeeeeee-0000-0000-0000-000000000001'),
  current_setting('t.r')::jsonb,
  'import_draft same op_id returns the same team and game'
);
reset role;
select is(
  ((select count(*) from public.teams) || ':' || (select count(*) from public.players)
   || ':' || (select count(*) from public.games) || ':' || (select count(*) from public.events)),
  current_setting('t.cnt0'),
  'import_draft same op_id creates no second team, players, game or event'
);

-- 다른 사용자의 op id는 거부한다(남의 모임 id를 돌려주지 않는다)
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated","user_metadata":{"name":"남"}}';
select throws_ok($$ select public.import_draft('남의 모임', current_setting('t.d')::jsonb, 'eeeeeeee-0000-0000-0000-000000000001') $$,
  'P0001', 'invalid_draft', 'import_draft: 다른 사용자의 op id → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.d')::jsonb, null) $$,
  'P0001', 'invalid_draft', 'import_draft: op id 없음 → invalid_draft');
select throws_ok($$ select * from public.draft_imports $$,
  '42501', null, 'authenticated cannot select draft_imports');
reset role;

-- ───────── 거부 ─────────
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$ select public.import_draft('모임', current_setting('t.d')::jsonb, gen_random_uuid()) $$,
  'P0001', 'not_authenticated', 'import_draft: 로그인 없이 → not_authenticated');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.import_draft('모임', current_setting('t.d')::jsonb, gen_random_uuid()) $$,
  '42501', null, 'import_draft: anon은 실행하지 못한다');

set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
select throws_ok($$ select public.import_draft('모임', current_setting('t.ddup')::jsonb, gen_random_uuid()) $$,
  'P0001', 'name_taken', 'import_draft: NFC가 다른 같은 이름 → name_taken');

select throws_ok($$ select public.import_draft('   ', current_setting('t.d')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 빈 팀 이름 → invalid_draft');
select throws_ok($$ select public.import_draft(repeat('가', 31), current_setting('t.d')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 31자 팀 이름 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', jsonb_set(current_setting('t.d')::jsonb, '{v}', '2'), gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: v=2 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.d3')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 2팀에 3명 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.d61')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 61명 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.diff2')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 팀 인원 차 2 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.dC')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 2팀 초안에 C팀 라벨 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', current_setting('t.dmiss')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 팀에 없는 선수 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', jsonb_set(current_setting('t.d')::jsonb, '{matches}', '[]'), gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 빈 대진 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', jsonb_set(current_setting('t.d')::jsonb, '{matches,0,away}', '"A"'), gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 같은 라벨 대진 → invalid_draft');
select throws_ok($$ select public.import_draft('모임',
    jsonb_set(current_setting('t.d')::jsonb, '{players,0,name}', to_jsonb(repeat('가', 31))), gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 31자 선수 이름 → invalid_draft');
select throws_ok($$ select public.import_draft('모임', jsonb_set(current_setting('t.d')::jsonb, '{setup,qmin}', '4'), gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 범위 밖 qmin → invalid_draft');

-- 중간(apply_draw)에서 실패하면 앞서 만든 모임·선수·경기도 남지 않는다
reset role;
do $$ begin
  perform set_config('t.cnt', ((select count(*) from public.teams) || ':' || (select count(*) from public.players)
                               || ':' || (select count(*) from public.games) || ':' || (select count(*) from public.draft_imports)), true);
end $$;
set local role authenticated;
select throws_ok($$ select public.import_draft('롤백 확인', current_setting('t.dbad')::jsonb, gen_random_uuid()) $$,
  'P0001', 'invalid_draft', 'import_draft: 모르는 슬롯 key → invalid_draft');
reset role;
select ok(
  not exists (select 1 from public.teams where name = '롤백 확인')
  and ((select count(*) from public.teams) || ':' || (select count(*) from public.players)
       || ':' || (select count(*) from public.games) || ':' || (select count(*) from public.draft_imports)) = current_setting('t.cnt'),
  'bad slot key leaves no team, players, game or import record'
);

select * from finish();
rollback;
