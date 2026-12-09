-- is_game_drawn: 제외되지 않은 참석자 중 side_id가 있는 사람이 있을 때만 추첨됨
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into auth.users (id, email) values
  ('dddddddd-0000-0000-0000-000000000001', 'd-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 기반', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;

reset role;
do $$
declare v_side uuid;
begin
  select s.id into v_side from public.sides s where s.game_id = current_setting('t.g')::uuid and s.label = 'A';
  -- 제외된 참석자만 팀을 가진다
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, excluded_at)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '나간사람', '나간사람', v_side, now());
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '남은사람', '남은사람');
  perform set_config('t.side', v_side::text, true);
end $$;

select is(public.is_game_drawn(current_setting('t.g')::uuid), false, '제외된 참석자만 side_id가 있으면 추첨 아님');
select lives_ok(format('select public.assert_not_drawn(%L)', current_setting('t.g')), 'assert_not_drawn 통과');

set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  format('select public.publish_game(%L)', current_setting('t.g')), 'P0001', 'not_drawn', '제외된 사람만 팀이 있으면 게시 불가');
select lives_ok(
  format($f$select public.update_game_settings(%L, jsonb_build_object('starts_at', now(), 'venue', null, 'sport', 'futsal',
    'period_mode', 'quarter', 'format', 5, 'team_count', 3, 'qmin', 15, 'rental', 120, 'brk', 15,
    'pairs', '[["A","B"],["B","C"]]'::jsonb), null)$f$, current_setting('t.g')),
  '제외된 사람만 팀이 있으면 팀 수 변경 가능');

-- 제외 해제된 참석자가 팀을 가지면 추첨됨
reset role;
update public.attendees set excluded_at = null where game_id = current_setting('t.g')::uuid and temp_name = '나간사람';
update public.attendees set side_id = (select s.id from public.sides s where s.game_id = current_setting('t.g')::uuid and s.label = 'A')
  where game_id = current_setting('t.g')::uuid and temp_name = '나간사람';
select is(public.is_game_drawn(current_setting('t.g')::uuid), true, '제외되지 않은 참석자가 팀을 가지면 추첨됨');
select throws_ok(format('select public.assert_not_drawn(%L)', current_setting('t.g')), 'P0001', 'already_drawn', 'assert_not_drawn 거부');

-- 헬퍼는 authenticated·anon이 직접 부를 수 없다
set local role authenticated;
select throws_ok(format('select public.is_game_drawn(%L)', current_setting('t.g')), '42501', null, 'authenticated는 is_game_drawn 호출 불가');
set local role anon;
select throws_ok(format('select public.is_game_drawn(%L)', current_setting('t.g')), '42501', null, 'anon은 is_game_drawn 호출 불가');

select * from finish();
rollback;
