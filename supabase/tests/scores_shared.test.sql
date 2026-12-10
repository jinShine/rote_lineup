-- 보기 링크 실시간 점수(Plan 4-A): match_key · publish_game의 matches.key · get_shared_goals
-- 경기 G(2팀 A·B, 쿼터 2개, 추첨·게시됨). 1Q: A 갑 2골 + B 득점자 모름 1골 + A 무효 1골, 2Q: 기록 없음
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into auth.users (id, email) values
  ('dededede-0000-0000-0000-000000000001', 'ss-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"dededede-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 공유점수', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"]]'::jsonb)::text, true);
end $$;

reset role;
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid;
begin
  select id into v_a from public.sides where game_id = v_g and label = 'A';
  select id into v_b from public.sides where game_id = v_g and label = 'B';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order) values
    (v_g, v_t, '갑', '갑', v_a, 0), (v_g, v_t, '병', '병', v_b, 0);
  perform set_config('t.m0', (select id::text from public.matches where game_id = v_g and order_index = 0), true);
  perform set_config('t.m1', (select id::text from public.matches where game_id = v_g and order_index = 1), true);
  perform set_config('t.sa', v_a::text, true);
  perform set_config('t.sb', v_b::text, true);
  perform set_config('t.gap', (select id::text from public.attendees where game_id = v_g and name_snapshot = '갑'), true);
  perform set_config('t.tok', (select share_token from public.games where id = v_g), true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"dededede-0000-0000-0000-000000000001","role":"authenticated"}';
do $$
declare v_void uuid;
begin
  perform public.publish_game(current_setting('t.g')::uuid);
  perform public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
    'b1000000-0000-0000-0000-000000000001');
  perform public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sb')::uuid, null,
    'b1000000-0000-0000-0000-000000000002');
  perform public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
    'b1000000-0000-0000-0000-000000000003');
  v_void := public.add_goal(current_setting('t.m0')::uuid, current_setting('t.sa')::uuid, current_setting('t.gap')::uuid,
    'b1000000-0000-0000-0000-000000000004');
  perform public.void_goal(v_void, true);
end $$;

-- ───────── get_shared_goals ─────────
select is(public.get_shared_goals('no-such-token'), null, 'get_shared_goals null for unknown token');

select is(
  public.get_shared_goals(current_setting('t.tok')) #> '{matches,0}',
  jsonb_build_object(
    'key', public.get_shared_goals(current_setting('t.tok')) #>> '{matches,0,key}',
    'home', 2, 'away', 1, 'draw_marked', false,
    'scorers', '[{"side":"A","name":"갑"},{"side":"A","name":"갑"}]'::jsonb
  ),
  'scores per key exclude voided'
);
select is(
  jsonb_array_length(public.get_shared_goals(current_setting('t.tok')) #> '{matches,0,scorers}'),
  2, 'scorers exclude unknown scorer'
);
select is(
  public.get_shared_goals(current_setting('t.tok')) #> '{matches,1}',
  jsonb_build_object(
    'key', public.get_shared_goals(current_setting('t.tok')) #>> '{matches,1,key}',
    'home', 0, 'away', 0, 'draw_marked', false, 'scorers', '[]'::jsonb
  ),
  '기록 없는 쿼터도 0:0·빈 득점자로 함께 온다'
);
select ok(
  not (public.get_shared_goals(current_setting('t.tok'))::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-')
    and position('박서진' in public.get_shared_goals(current_setting('t.tok'))::text) = 0,
  'output contains no uuid'
);
select is(
  (select array_agg(m ->> 'key' order by (m ->> 'order')::int)
     from jsonb_array_elements(public.get_shared_game(current_setting('t.tok')) #> '{snapshot,matches}') m),
  (select array_agg(m ->> 'key' order by o)
     from jsonb_array_elements(public.get_shared_goals(current_setting('t.tok')) -> 'matches') with ordinality as x(m, o)),
  'snapshot match key equals get_shared_goals key'
);

-- 닫힌 링크는 닫힘만
reset role;
update public.games set share_closed = true where id = current_setting('t.g')::uuid;
select is(public.get_shared_goals(current_setting('t.tok')), '{"closed": true}'::jsonb, 'closed link returns closed only');
update public.games set share_closed = false where id = current_setting('t.g')::uuid;

-- 게시 전 경기는 게시 전만(get_shared_game과 같다). 점수를 내보내지 않는다
select set_config('t.snap', (select published_snapshot::text from public.games where id = current_setting('t.g')::uuid), true);
update public.games set published_snapshot = null where id = current_setting('t.g')::uuid;
select is(public.get_shared_goals(current_setting('t.tok')), '{"unpublished": true}'::jsonb, 'unpublished game returns unpublished only');
update public.games set published_snapshot = current_setting('t.snap')::jsonb where id = current_setting('t.g')::uuid;

-- ───────── 권한 ─────────
set local role anon;
select is(
  (public.get_shared_goals(current_setting('t.tok')) #>> '{matches,0,home}')::int, 2, 'anon can execute get_shared_goals'
);
select throws_ok('select count(*) from public.goals', '42501', null, 'anon cannot select goals');
reset role;
select ok(
  not has_function_privilege('anon', 'public.match_key(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.match_key(uuid)', 'execute'),
  'match_key는 내부 전용이다'
);

select * from finish();
rollback;
