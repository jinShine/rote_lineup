-- 다시 추첨(apply_draw)은 제외된 참석자의 팀(side_id·side_order)을 그대로 둔다(기록용). 배치·게시본에는 여전히 없다
-- owner가 경기 G(풋살 5인, 쿼터 1개 A-B)를 가진다. A: 갑·을·병, B: 정·무. 병은 제외됐다
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (id, email) values
  ('abab0002-0000-0000-0000-000000000001', 'p2-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"abab0002-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 다시 추첨', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): 팀 배정, 병은 제외(팀은 남아 있다)
reset role;
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid;
begin
  select id into v_a from public.sides where game_id = v_g and label = 'A';
  select id into v_b from public.sides where game_id = v_g and label = 'B';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order, excluded_at) values
    (v_g, v_t, '갑', '갑', v_a, 0, null), (v_g, v_t, '을', '을', v_a, 1, null), (v_g, v_t, '병', '병', v_a, 2, now()),
    (v_g, v_t, '정', '정', v_b, 0, null), (v_g, v_t, '무', '무', v_b, 1, null);
  perform set_config('t.side_a', v_a::text, true);
  perform set_config('t.m0', (select id::text from public.matches where game_id = v_g), true);
  perform set_config('t.byeong', (select id::text from public.attendees where game_id = v_g and name_snapshot = '병'), true);
end $$;

-- 새 추첨: 갑·무 → A, 을·정 → B (제외된 병은 넘기지 않는다)
create function pg_temp.id_of(p_name text) returns uuid language sql as $$
  select id from public.attendees where game_id = current_setting('t.g')::uuid and name_snapshot = p_name;
$$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"abab0002-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  format($$ select public.apply_draw(%L::uuid, %L::jsonb, %L::jsonb) $$,
    current_setting('t.g'),
    jsonb_build_array(
      jsonb_build_object('attendee_id', pg_temp.id_of('갑'), 'label', 'A', 'order', 0),
      jsonb_build_object('attendee_id', pg_temp.id_of('무'), 'label', 'A', 'order', 1),
      jsonb_build_object('attendee_id', pg_temp.id_of('을'), 'label', 'B', 'order', 0),
      jsonb_build_object('attendee_id', pg_temp.id_of('정'), 'label', 'B', 'order', 1)),
    (select jsonb_agg(jsonb_build_object('match_id', current_setting('t.m0'), 'attendee_id', pg_temp.id_of(n),
                                         'role', 'field', 'pos', null, 'x', 50, 'd', 0.5))
       from unnest(array['갑', '무', '을', '정']) n)),
  '제외된 참석자가 있는 경기를 다시 추첨한다'
);

select results_eq(
  $$ select side_id, side_order from public.attendees where id = current_setting('t.byeong')::uuid $$,
  $$ values (current_setting('t.side_a')::uuid, 2) $$,
  '다시 추첨해도 제외된 참석자의 팀·순서는 그대로다'
);
select ok(
  (select excluded_at is not null from public.attendees where id = current_setting('t.byeong')::uuid),
  '제외 상태도 그대로다'
);
select is(
  (select count(*)::int from public.placements where attendee_id = current_setting('t.byeong')::uuid),
  0, '제외된 참석자는 배치에 없다'
);
select results_eq(
  $$ select a.name_snapshot, s.label from public.attendees a join public.sides s on s.id = a.side_id
      where a.game_id = current_setting('t.g')::uuid and a.excluded_at is null order by a.name_snapshot $$,
  $$ values ('갑'::text, 'A'::text), ('무', 'A'), ('을', 'B'), ('정', 'B') $$,
  '나머지는 새 팀으로 바뀐다'
);

select public.publish_game(current_setting('t.g')::uuid);
select is(
  (select count(*)::int from public.games g, jsonb_array_elements(g.published_snapshot -> 'attendees') e
    where g.id = current_setting('t.g')::uuid and e ->> 'name' = '병'),
  0, '게시본에도 제외된 참석자는 없다'
);

select * from finish();
rollback;
