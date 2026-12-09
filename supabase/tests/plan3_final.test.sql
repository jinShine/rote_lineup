-- Plan 3 최종 리뷰 수정:
--   * 다시 추첨(apply_draw)·추첨 되돌리기(clear_draw)·인원 변경(update_game_settings 재배치)은 쿼터 version을 올린다.
--     옛 version으로 보낸 저장(살아 있던 화면·며칠 뒤 다시 보낸 저장 큐)은 stale이 된다.
--   * save_slots는 한 팀 필드 선수가 경기 인원(format)보다 많아지면 invalid_slot.
--   * exclude_attendee는 마지막 남은(제외되지 않은 추첨된) 참석자를 제외하지 못한다: last_attendee.
-- owner가 경기 G(풋살 4인, 쿼터 2개, 추첨됨: A 5명·B 4명)와 L(추첨됨: A 1명·B 1명)을 가진다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

insert into auth.users (id, email) values
  ('cdcdcdcd-0000-0000-0000-000000000001', 'f-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 최종', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 4, 2, 15, 120, 15,
    '[["A","B"],["A","B"]]'::jsonb)::text, true);
  perform set_config('t.l', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 4, 2, 15, 120, 15,
    '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 준비(postgres): G는 A 5명(앞 4명 필드, 1명 벤치)·B 4명(모두 필드), L은 A 1명·B 1명
reset role;
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_l uuid := current_setting('t.l')::uuid;
  v_t uuid := current_setting('t.team')::uuid;
  v_a uuid; v_b uuid; v_la uuid; v_lb uuid;
begin
  select id into v_a from public.sides where game_id = v_g and label = 'A';
  select id into v_b from public.sides where game_id = v_g and label = 'B';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    select v_g, v_t, 'a' || i, 'a' || i, v_a, i from generate_series(0, 4) i
    union all
    select v_g, v_t, 'b' || i, 'b' || i, v_b, i from generate_series(0, 3) i;
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select m.id, a.side_id, a.id, case when a.side_order < 4 then 'field' else 'bench' end, null, 50, 0.5
      from public.matches m join public.attendees a on a.game_id = m.game_id
     where m.game_id = v_g;
  perform set_config('t.m0', (select id::text from public.matches where game_id = v_g and order_index = 0), true);
  perform set_config('t.a0', (select id::text from public.attendees where game_id = v_g and name_snapshot = 'a0'), true);
  perform set_config('t.a4', (select id::text from public.attendees where game_id = v_g and name_snapshot = 'a4'), true);

  select id into v_la from public.sides where game_id = v_l and label = 'A';
  select id into v_lb from public.sides where game_id = v_l and label = 'B';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order) values
    (v_l, v_t, '혼', '혼', v_la, 0), (v_l, v_t, '자', '자', v_lb, 0);
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    select m.id, a.side_id, a.id, 'field', null, 50, 0.5
      from public.matches m join public.attendees a on a.game_id = m.game_id
     where m.game_id = v_l;
  perform set_config('t.hon', (select id::text from public.attendees where game_id = v_l and name_snapshot = '혼'), true);
  perform set_config('t.ja', (select id::text from public.attendees where game_id = v_l and name_snapshot = '자'), true);
end $$;

-- 지금 배치 그대로의 apply_draw 인자(같은 팀·같은 배치로 다시 추첨)
create function pg_temp.assign_of(p_game uuid) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('attendee_id', a.id, 'label', s.label, 'order', a.side_order))
    from public.attendees a join public.sides s on s.id = a.side_id
   where a.game_id = p_game and a.excluded_at is null;
$$;
create function pg_temp.slots_of(p_game uuid) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('match_id', p.match_id, 'attendee_id', p.attendee_id, 'role', p.role,
                                      'pos', p.position_label, 'x', p.x, 'd', p.d))
    from public.placements p join public.matches m on m.id = p.match_id
   where m.game_id = p_game;
$$;
-- update_game_settings 재배치 인자: 쿼터마다 전체 배치
create function pg_temp.reslot_of(p_game uuid) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('match_id', m.id, 'slots', (
    select jsonb_agg(jsonb_build_object('attendee_id', p.attendee_id, 'role', p.role, 'pos', p.position_label,
                                        'x', p.x, 'd', p.d))
      from public.placements p where p.match_id = m.id)))
    from public.matches m where m.game_id = p_game;
$$;
create function pg_temp.fields_of(p_game uuid, p_format int, p_venue text) returns jsonb language sql as $$
  select jsonb_build_object('starts_at', g.starts_at, 'venue', p_venue, 'sport', g.sport, 'period_mode', g.period_mode,
                            'format', p_format, 'team_count', g.team_count, 'qmin', g.quarter_minutes,
                            'rental', g.rental_minutes, 'brk', g.break_minutes)
    from public.games g where g.id = p_game;
$$;
create function pg_temp.mver() returns int language sql as $$
  select version from public.matches where id = current_setting('t.m0')::uuid;
$$;
create function pg_temp.slot(p_aid text, p_role text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('attendee_id', p_aid, 'role', p_role, 'pos', null, 'x', 30, 'd', 0.4));
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 내부 헬퍼는 누구도 직접 부르지 못한다
select ok(
  case when to_regprocedure('public.bump_match_versions(uuid)') is null then false
       else not has_function_privilege('authenticated', 'public.bump_match_versions(uuid)', 'execute')
            and not has_function_privilege('anon', 'public.bump_match_versions(uuid)', 'execute') end,
  'bump_match_versions는 authenticated·anon이 실행하지 못한다'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';

-- ───────── save_slots: 필드 인원 ─────────
select throws_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a4'), 'field'), pg_temp.mver()),
  'P0001', 'invalid_slot', '4인 경기에 A팀 필드 5명이 되는 저장 → invalid_slot'
);
select is(
  (select count(*)::int from public.placements
    where match_id = current_setting('t.m0')::uuid and role = 'field'
      and side_id = (select side_id from public.attendees where id = current_setting('t.a4')::uuid)),
  4, '거부된 저장은 아무것도 바꾸지 않는다(필드 4명 그대로)'
);
select lives_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'),
         pg_temp.slot(current_setting('t.a4'), 'field') || pg_temp.slot(current_setting('t.a0'), 'bench'),
         pg_temp.mver()),
  '필드·벤치를 맞바꾸는 저장(필드 4명 유지)은 된다'
);

-- ───────── 다시 추첨 ─────────
do $$ begin
  perform set_config('t.v', pg_temp.mver()::text, true);
  perform public.apply_draw(current_setting('t.g')::uuid, pg_temp.assign_of(current_setting('t.g')::uuid),
                            pg_temp.slots_of(current_setting('t.g')::uuid));
end $$;
select cmp_ok(pg_temp.mver(), '>', current_setting('t.v')::int, '다시 추첨하면 쿼터 version이 오른다');
select throws_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a0'), 'bench'), current_setting('t.v')),
  'P0001', 'stale', '다시 추첨한 뒤 옛 version으로 저장 → stale'
);

-- ───────── 추첨 되돌리기 ─────────
do $$ begin
  perform set_config('t.v', pg_temp.mver()::text, true);
  perform set_config('t.assign', pg_temp.assign_of(current_setting('t.g')::uuid)::text, true);
  perform set_config('t.slots', pg_temp.slots_of(current_setting('t.g')::uuid)::text, true);
  perform public.clear_draw(current_setting('t.g')::uuid);
end $$;
select cmp_ok(pg_temp.mver(), '>', current_setting('t.v')::int, '추첨을 되돌리면 쿼터 version이 오른다');
do $$ begin
  -- 같은 팀·배치로 다시 추첨해도 옛 저장은 받지 않는다
  perform public.apply_draw(current_setting('t.g')::uuid, current_setting('t.assign')::jsonb,
                            current_setting('t.slots')::jsonb);
end $$;
select throws_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a0'), 'bench'), current_setting('t.v')),
  'P0001', 'stale', '추첨을 되돌렸다 다시 추첨한 뒤 옛 version으로 저장 → stale'
);

-- ───────── 경기 설정 ─────────
do $$ begin
  perform set_config('t.v', pg_temp.mver()::text, true);
  perform public.update_game_settings(current_setting('t.g')::uuid,
    pg_temp.fields_of(current_setting('t.g')::uuid, 4, '새 구장'), null);
end $$;
select is(pg_temp.mver(), current_setting('t.v')::int, '시간·장소만 바꾸면 쿼터 version은 그대로다');
select lives_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a0'), 'bench'), current_setting('t.v')),
  '시간·장소 변경 뒤에도 지금 version 저장은 된다'
);
do $$ begin
  perform set_config('t.v', pg_temp.mver()::text, true);
  perform public.update_game_settings(current_setting('t.g')::uuid,
    pg_temp.fields_of(current_setting('t.g')::uuid, 5, '새 구장'), pg_temp.reslot_of(current_setting('t.g')::uuid));
end $$;
select cmp_ok(pg_temp.mver(), '>', current_setting('t.v')::int, '인원을 바꿔 다시 배치하면 쿼터 version이 오른다');
select throws_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a0'), 'bench'), current_setting('t.v')),
  'P0001', 'stale', '인원 변경 뒤 옛 version으로 저장 → stale'
);
select lives_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a4'), 'field'), pg_temp.mver()),
  '5인으로 바꾼 뒤에는 A팀 필드 5명 저장이 된다'
);

-- 제외자의 남은 행(제외 기능 이전 데이터·직접 수정)은 필드 인원에 세지 않는다
reset role;
do $$
declare
  v_g uuid := current_setting('t.g')::uuid;
  v_a uuid := (select side_id from public.attendees where id = current_setting('t.a0')::uuid);
  v_new uuid;
begin
  update public.placements set role = 'field'
   where match_id = current_setting('t.m0')::uuid and attendee_id = current_setting('t.a0')::uuid;
  update public.attendees set excluded_at = now() where id = current_setting('t.a0')::uuid;
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (v_g, current_setting('t.team')::uuid, 'a5', 'a5', v_a, 5) returning id into v_new;
  insert into public.placements (match_id, side_id, attendee_id, role, position_label, x, d)
    values (current_setting('t.m0')::uuid, v_a, v_new, 'bench', null, 0, 0);
  perform set_config('t.a5', v_new::text, true);
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub":"cdcdcdcd-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  format($$ select public.save_slots(%L::uuid, %L::jsonb, %s) $$,
         current_setting('t.m0'), pg_temp.slot(current_setting('t.a5'), 'field'), pg_temp.mver()),
  '제외자의 남은 필드 행이 있어도 남은 참석자 필드 5명 저장은 된다'
);

-- ───────── 마지막 참석자 제외 ─────────
select lives_ok(
  format($$ select public.exclude_attendee(%L::uuid, null, %s) $$,
         current_setting('t.hon'), (select version from public.games where id = current_setting('t.l')::uuid)),
  '두 명 중 한 명은 제외할 수 있다'
);
select throws_ok(
  format($$ select public.exclude_attendee(%L::uuid, null, %s) $$,
         current_setting('t.ja'), (select version from public.games where id = current_setting('t.l')::uuid)),
  'P0001', 'last_attendee', '마지막 남은 참석자를 제외 → last_attendee'
);
select is(
  (select excluded_at from public.attendees where id = current_setting('t.ja')::uuid), null,
  '마지막 참석자는 그대로 남는다'
);
reset role;
select ok(public.is_game_drawn(current_setting('t.l')::uuid), '경기는 여전히 추첨된 상태다');

select * from finish();
rollback;
