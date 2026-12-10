-- 라인업을 다시 만드는 쓰기와 골: apply_draw·clear_draw는 골과 무승부 표시를 지운다.
-- delete_match는 FK cascade로 그 쿼터 골만 지우고, reorder_matches는 골을 쿼터에 그대로 둔다.
-- owner(박서진)가 경기 G(쿼터 2개 A-B)와 G2(쿼터 3개 A-B)를 가진다. 두 경기 모두 A: 갑, B: 을
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

insert into auth.users (id, email) values
  ('cdcd0009-0000-0000-0000-000000000001', 'sr-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcd0009-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 골 초기화', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.g2', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15,
    '[["A","B"],["A","B"],["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): 두 경기에 갑(A)·을(B) 배정
reset role;
do $$
declare
  v_g uuid;
  v_t uuid := current_setting('t.team')::uuid;
begin
  foreach v_g in array array[current_setting('t.g')::uuid, current_setting('t.g2')::uuid] loop
    insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order) values
      (v_g, v_t, '갑', '갑', (select id from public.sides where game_id = v_g and label = 'A'), 0),
      (v_g, v_t, '을', '을', (select id from public.sides where game_id = v_g and label = 'B'), 0);
  end loop;
end $$;

create function pg_temp.match_of(p_game text, p_order int) returns uuid language sql as $$
  select id from public.matches where game_id = current_setting(p_game)::uuid and order_index = p_order;
$$;
create function pg_temp.side_of(p_game text, p_label text) returns uuid language sql as $$
  select id from public.sides where game_id = current_setting(p_game)::uuid and label = p_label;
$$;
create function pg_temp.att_of(p_game text, p_name text) returns uuid language sql as $$
  select id from public.attendees where game_id = current_setting(p_game)::uuid and name_snapshot = p_name;
$$;
create function pg_temp.score_rev(p_game text) returns int language sql as $$
  select score_rev from public.games where id = current_setting(p_game)::uuid;
$$;
-- G를 갑·을 그대로 다시 추첨한다(두 쿼터 모두 둘 다 field)
create function pg_temp.redraw() returns void language sql as $$
  select public.apply_draw(
    current_setting('t.g')::uuid,
    jsonb_build_array(
      jsonb_build_object('attendee_id', pg_temp.att_of('t.g', '갑'), 'label', 'A', 'order', 0),
      jsonb_build_object('attendee_id', pg_temp.att_of('t.g', '을'), 'label', 'B', 'order', 0)),
    (select jsonb_agg(jsonb_build_object('match_id', pg_temp.match_of('t.g', o), 'attendee_id', pg_temp.att_of('t.g', n),
                                         'role', 'field', 'pos', null, 'x', 50, 'd', 0.5))
       from unnest(array[0, 1]) o, unnest(array['갑', '을']) n));
$$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcd0009-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';

-- ───────── apply_draw ─────────
-- 골이 없으면 score_rev를 올리지 않는다
do $$ begin perform set_config('t.rev', pg_temp.score_rev('t.g')::text, true); end $$;
select pg_temp.redraw();
select is(pg_temp.score_rev('t.g'), current_setting('t.rev')::int,
  'apply_draw leaves score_rev when nothing was recorded');

-- 1Q에 골 2개(하나는 무효), 2Q는 무승부 표시
select public.add_goal(pg_temp.match_of('t.g', 0), pg_temp.side_of('t.g', 'A'), pg_temp.att_of('t.g', '갑'),
  'c9000000-0000-0000-0000-000000000001');
select public.void_goal(public.add_goal(pg_temp.match_of('t.g', 0), pg_temp.side_of('t.g', 'B'), null,
  'c9000000-0000-0000-0000-000000000002'), true);
select public.mark_draw(pg_temp.match_of('t.g', 1), true);
do $$ begin perform set_config('t.rev', pg_temp.score_rev('t.g')::text, true); end $$;

select lives_ok($$ select pg_temp.redraw() $$, '골이 있는 경기를 다시 추첨한다');
select ok(
  (select count(*) = 0 from public.goals where game_id = current_setting('t.g')::uuid)
  and (select bool_and(not draw_marked) from public.matches where game_id = current_setting('t.g')::uuid),
  'apply_draw deletes goals and draw marks'
);
select is(pg_temp.score_rev('t.g'), current_setting('t.rev')::int + 1,
  'apply_draw bumps score_rev when goals existed');

-- 무승부 표시만 있어도 지우고 score_rev를 올린다
select public.mark_draw(pg_temp.match_of('t.g', 0), true);
do $$ begin perform set_config('t.rev', pg_temp.score_rev('t.g')::text, true); end $$;
select pg_temp.redraw();
select ok(
  (select bool_and(not draw_marked) from public.matches where game_id = current_setting('t.g')::uuid)
  and pg_temp.score_rev('t.g') = current_setting('t.rev')::int + 1,
  'apply_draw clears a lone draw mark and bumps score_rev'
);

-- ───────── clear_draw ─────────
select public.add_goal(pg_temp.match_of('t.g', 1), pg_temp.side_of('t.g', 'A'), null,
  'c9000000-0000-0000-0000-000000000003');
select public.mark_draw(pg_temp.match_of('t.g', 0), true);
do $$ begin perform set_config('t.rev', pg_temp.score_rev('t.g')::text, true); end $$;
select lives_ok($$ select public.clear_draw(current_setting('t.g')::uuid) $$, '추첨을 되돌린다');
select ok(
  (select count(*) = 0 from public.goals where game_id = current_setting('t.g')::uuid)
  and (select bool_and(not draw_marked) from public.matches where game_id = current_setting('t.g')::uuid),
  'clear_draw deletes goals'
);
select is(pg_temp.score_rev('t.g'), current_setting('t.rev')::int + 1,
  'clear_draw bumps score_rev when goals existed');
do $$ begin perform set_config('t.rev', pg_temp.score_rev('t.g')::text, true); end $$;
select public.clear_draw(current_setting('t.g')::uuid);
select is(pg_temp.score_rev('t.g'), current_setting('t.rev')::int,
  'clear_draw leaves score_rev when nothing was recorded');

-- ───────── delete_match · reorder_matches (G2) ─────────
do $$ begin
  perform set_config('t.n0', pg_temp.match_of('t.g2', 0)::text, true);
  perform set_config('t.n1', pg_temp.match_of('t.g2', 1)::text, true);
  perform set_config('t.n2', pg_temp.match_of('t.g2', 2)::text, true);
end $$;
select public.add_goal(current_setting('t.n0')::uuid, pg_temp.side_of('t.g2', 'A'), null, 'c9000000-0000-0000-0000-000000000011');
select public.add_goal(current_setting('t.n1')::uuid, pg_temp.side_of('t.g2', 'A'), null, 'c9000000-0000-0000-0000-000000000012');
select public.add_goal(current_setting('t.n1')::uuid, pg_temp.side_of('t.g2', 'B'), null, 'c9000000-0000-0000-0000-000000000013');

select lives_ok(
  $$ select public.delete_match(current_setting('t.n0')::uuid,
       (select version from public.games where id = current_setting('t.g2')::uuid)) $$,
  '골이 있는 1Q를 지운다'
);
select results_eq(
  $$ select match_id, count(*)::int from public.goals where game_id = current_setting('t.g2')::uuid group by match_id $$,
  $$ values (current_setting('t.n1')::uuid, 2) $$,
  'delete_match cascades its goals only'
);

select lives_ok(
  $$ select public.reorder_matches(current_setting('t.g2')::uuid,
       array[current_setting('t.n2')::uuid, current_setting('t.n1')::uuid],
       (select version from public.games where id = current_setting('t.g2')::uuid)) $$,
  '쿼터 순서를 바꾼다'
);
select results_eq(
  $$ select m.order_index, count(x.id)::int from public.matches m
       left join public.goals x on x.match_id = m.id
      where m.game_id = current_setting('t.g2')::uuid group by m.order_index order by m.order_index $$,
  $$ values (0, 0), (1, 2) $$,
  'reorder_matches keeps goals on their match'
);

select * from finish();
rollback;
