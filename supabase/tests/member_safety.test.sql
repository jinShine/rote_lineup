-- 내보내기 되돌리기 · 모임 만든 사람 보호 · 한 번에 저장(save_player) · Plan 1 pgTAP 빈틈
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

insert into auth.users (id, email) values
  ('dddddddd-0000-0000-0000-000000000001', 's-creator@test.local'),
  ('dddddddd-0000-0000-0000-000000000002', 's-member@test.local'),
  ('dddddddd-0000-0000-0000-000000000003', 's-owner2@test.local'),
  ('dddddddd-0000-0000-0000-000000000004', 's-outsider@test.local'),
  ('dddddddd-0000-0000-0000-000000000005', 's-creator2@test.local'),
  ('dddddddd-0000-0000-0000-000000000006', 's-heir@test.local');

set local role authenticated;

-- ───────── 준비: 만든 사람 · 멤버 · 두 번째 운영자 ─────────
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"만든이"}}';
do $$ declare v uuid; begin
  perform set_config('t.team', public.create_team('FC 안전', 'futsal', null)::text, true);
  perform set_config('t.token', (select invite_token from public.teams where id = current_setting('t.team')::uuid), true);
  insert into public.players (team_id, display_name)
    values (current_setting('t.team')::uuid, '홍길동') returning id into v;
  perform set_config('t.p1', v::text, true);
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김민수');
  insert into public.player_private (player_id, memo, phone) values (v, '총무', '010-1111-2222');
end $$;

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated","user_metadata":{"name":"멤버","avatar_url":"https://img.test/m.jpg"}}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'member: 가입');
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000003","role":"authenticated","user_metadata":{"name":"부운영"}}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'owner2: 가입');

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000003', 'owner') $$,
  'creator: owner2를 운영자로 지정'
);

-- ───────── 모임 만든 사람 보호 ─────────
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.kick_member(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000001') $$,
  'P0001', 'team_creator', '다른 운영자가 만든 사람을 내보내면 team_creator'
);
select throws_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000001', 'member') $$,
  'P0001', 'team_creator', '다른 운영자가 만든 사람을 강등하면 team_creator'
);
select is(
  (select role from public.team_members
    where team_id = current_setting('t.team')::uuid and user_id = 'dddddddd-0000-0000-0000-000000000001'),
  'owner', '만든 사람은 여전히 운영자'
);

-- owner가 다른 owner를 강등할 수 있다(Plan 1 빈틈)
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000003', 'member') $$,
  'owner: 다른 owner를 member로 강등'
);
select is(
  (select role from public.team_members
    where team_id = current_setting('t.team')::uuid and user_id = 'dddddddd-0000-0000-0000-000000000003'),
  'member', '강등된 owner2는 member'
);

-- ───────── save_player ─────────
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{"display_name":"홍길순","main_pos":"FW"}'::jsonb, null) $$,
  'member: save_player로 이름·포지션 저장'
);
select results_eq(
  $$ select display_name, main_pos, sub_pos from public.players where id = current_setting('t.p1')::uuid $$,
  $$ values ('홍길순'::text, 'FW'::text, null::text) $$,
  'save_player: 넘긴 필드만 바뀐다'
);
select throws_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{"main_pos":"GK"}'::jsonb, '{"memo":"해킹"}'::jsonb) $$,
  'P0001', 'not_owner', 'member: p_private를 넘기면 not_owner'
);
select is(
  (select main_pos from public.players where id = current_setting('t.p1')::uuid),
  'FW', 'not_owner면 players 변경도 롤백된다'
);
select throws_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{"display_name":"김민수"}'::jsonb, null) $$,
  '23505', null, 'save_player: 같은 이름 → 23505'
);

-- member의 player_private update/delete 차단(Plan 1 빈틈)
select is_empty(
  $$ update public.player_private set memo = '해킹' where player_id = current_setting('t.p1')::uuid returning player_id $$,
  'member: player_private update 0행'
);
select is_empty(
  $$ delete from public.player_private where player_id = current_setting('t.p1')::uuid returning player_id $$,
  'member: player_private delete 0행'
);

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{"display_name":"침입"}'::jsonb, null) $$,
  'P0001', 'not_member', 'outsider: save_player 불가'
);

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select memo, phone from public.player_private where player_id = current_setting('t.p1')::uuid $$,
  $$ values ('총무'::text, '010-1111-2222'::text) $$,
  'member의 update/delete 시도 후에도 운영 메모는 그대로'
);
select lives_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{"sub_pos":"MF"}'::jsonb, '{"memo":"회계","phone":null}'::jsonb) $$,
  'owner: save_player로 선수 정보와 운영 메모를 함께 저장'
);
select results_eq(
  $$ select p.sub_pos, pp.memo, pp.phone from public.players p
       join public.player_private pp on pp.player_id = p.id
      where p.id = current_setting('t.p1')::uuid $$,
  $$ values ('MF'::text, '회계'::text, null::text) $$,
  'owner: players와 player_private 모두 반영'
);
do $$ declare v uuid; begin
  insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '이영희') returning id into v;
  perform set_config('t.p3', v::text, true);
end $$;
select lives_ok(
  $$ select public.save_player(current_setting('t.p3')::uuid, '{}'::jsonb, '{"phone":"010-3333-4444"}'::jsonb) $$,
  'owner: player_private 행이 없으면 새로 만든다'
);
select is(
  (select phone from public.player_private where player_id = current_setting('t.p3')::uuid),
  '010-3333-4444', 'save_player: player_private insert'
);

-- ───────── 내보내기 되돌리기 ─────────
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select * from public.list_bans(current_setting('t.team')::uuid) $$,
  'P0001', 'not_owner', 'member: list_bans 불가'
);
select throws_ok(
  $$ select public.unban_member(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000002') $$,
  'P0001', 'not_owner', 'member: unban_member 불가'
);

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select is_empty(
  $$ select * from public.list_bans(current_setting('t.team')::uuid) $$,
  'owner: 내보낸 사람이 없으면 빈 목록'
);
select lives_ok(
  $$ select public.kick_member(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000002') $$,
  'owner: member 내보내기'
);
select results_eq(
  $$ select user_id, display_name, avatar_url from public.list_bans(current_setting('t.team')::uuid) $$,
  $$ values ('dddddddd-0000-0000-0000-000000000002'::uuid, '멤버'::text, 'https://img.test/m.jpg'::text) $$,
  'list_bans: 내보낼 때 이름·사진을 복사해 둔다'
);

-- 차단된 사용자도 invite_preview로는 모임 이름만 본다(Plan 1 빈틈)
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.invite_preview(current_setting('t.token')), 'FC 안전', '차단된 사용자: invite_preview는 모임 이름만');
select is(
  (select count(*)::int from public.teams where id = current_setting('t.team')::uuid),
  0, '차단된 사용자: teams 0행'
);
select throws_ok(
  $$ select public.join_team(current_setting('t.token')) $$,
  'P0001', 'invite_invalid', '되돌리기 전에는 다시 가입 불가'
);

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select public.unban_member(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000002') $$,
  'owner: unban_member'
);
select is_empty(
  $$ select * from public.list_bans(current_setting('t.team')::uuid) $$,
  'unban 후 list_bans 빈 목록'
);

set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated","user_metadata":{"name":"멤버"}}';
select is(
  public.join_team(current_setting('t.token')),
  current_setting('t.team')::uuid, '되돌린 사람은 초대 링크로 다시 들어온다'
);
select is(
  (select role from public.team_members
    where team_id = current_setting('t.team')::uuid and user_id = 'dddddddd-0000-0000-0000-000000000002'),
  'member', '다시 들어오면 member'
);

-- ───────── last_owner: 만든 사람이 아닌 유일한 운영자(Plan 1 빈틈) ─────────
-- 만든 사람 계정이 삭제돼 멤버십이 사라진 모임. 남은 운영자는 team_creator가 아니라 last_owner로 막힌다
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000005","role":"authenticated"}';
do $$ begin
  perform set_config('t.team2', public.create_team('FC 상속', 'futsal', null)::text, true);
  perform set_config('t.token2', (select invite_token from public.teams where id = current_setting('t.team2')::uuid), true);
end $$;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$ select public.join_team(current_setting('t.token2')) $$, 'heir: 가입');
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok(
  $$ select public.set_member_role(current_setting('t.team2')::uuid, 'dddddddd-0000-0000-0000-000000000006', 'owner') $$,
  'creator2: heir를 운영자로 지정'
);
reset role;
delete from auth.users where id = 'dddddddd-0000-0000-0000-000000000005';
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$ select public.set_member_role(current_setting('t.team2')::uuid, 'dddddddd-0000-0000-0000-000000000006', 'member') $$,
  'P0001', 'last_owner', '만든 사람이 아닌 유일한 운영자의 강등 → last_owner'
);

-- ───────── storage: 외부인 update/delete 차단(Plan 1 빈틈) ─────────
reset role;
insert into storage.objects (bucket_id, name)
  values ('player-photos', current_setting('t.team') || '/' || current_setting('t.p1') || '.jpg');
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000004","role":"authenticated"}';
-- Storage API가 삭제할 때처럼 직접 삭제 보호 트리거를 통과시켜 RLS만 검사한다
set local storage.allow_delete_query = 'true';
select is_empty(
  $$ update storage.objects set name = current_setting('t.team') || '/evil.jpg'
      where bucket_id = 'player-photos' and name like current_setting('t.team') || '/%' returning id $$,
  'outsider: 모임 사진 update 0행'
);
select is_empty(
  $$ delete from storage.objects
      where bucket_id = 'player-photos' and name like current_setting('t.team') || '/%' returning id $$,
  'outsider: 모임 사진 delete 0행'
);
reset role;
select is(
  (select count(*)::int from storage.objects
    where bucket_id = 'player-photos' and name = current_setting('t.team') || '/' || current_setting('t.p1') || '.jpg'),
  1, '외부인 시도 후에도 사진 파일은 그대로'
);
-- 대조군: 같은 조건에서 모임 멤버는 지울 수 있다(위 0행이 정책 때문임을 확인)
set local role authenticated;
set local request.jwt.claims = '{"sub":"dddddddd-0000-0000-0000-000000000002","role":"authenticated"}';
select isnt_empty(
  $$ delete from storage.objects
      where bucket_id = 'player-photos' and name like current_setting('t.team') || '/%' returning id $$,
  'member: 모임 사진 delete 가능(대조군)'
);

-- ───────── anon ─────────
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select * from public.list_bans(current_setting('t.team')::uuid) $$,
  '42501', null, 'anon: list_bans 실행 불가'
);
select throws_ok(
  $$ select public.unban_member(current_setting('t.team')::uuid, 'dddddddd-0000-0000-0000-000000000002') $$,
  '42501', null, 'anon: unban_member 실행 불가'
);
select throws_ok(
  $$ select public.save_player(current_setting('t.p1')::uuid, '{}'::jsonb, null) $$,
  '42501', null, 'anon: save_player 실행 불가'
);

select * from finish();
rollback;
