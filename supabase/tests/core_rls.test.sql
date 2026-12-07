-- 핵심 스키마 · RLS · RPC 검사
-- 사용자 3명(owner, member, outsider)을 만들고 역할과 JWT claims를 바꿔 가며 검사한다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

-- 테스트 사용자 (postgres 권한으로 생성)
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'owner@test.local'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'member@test.local'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'outsider@test.local');

-- 로그인 없는 authenticated 호출은 막힌다
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$ select public.create_team('x', 'futsal', null) $$,
  'P0001', 'not_authenticated', 'auth.uid()가 없으면 RPC는 not_authenticated'
);

-- ───────── owner: 모임 만들기 ─────────
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 수요일', 'futsal', '상암')::text, true);
end $$;

select is(
  (select count(*)::int from public.team_members
    where team_id = current_setting('t.team')::uuid
      and user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and role = 'owner'),
  1, 'create_team → owner 멤버십 1행'
);
select is(
  (select created_by from public.teams where id = current_setting('t.team')::uuid),
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'teams.created_by = 만든 사람'
);

-- owner가 선수와 운영 메모를 만든다
do $$ declare v uuid; begin
  insert into public.players (team_id, display_name)
    values (current_setting('t.team')::uuid, '홍길동') returning id into v;
  perform set_config('t.p1', v::text, true);
  insert into public.player_private (player_id, memo, phone) values (v, '총무', '010-0000-0000');
  perform set_config('t.token', (select invite_token from public.teams where id = current_setting('t.team')::uuid), true);
end $$;

-- ───────── outsider: 아무것도 못 본다 ─────────
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.players where team_id = current_setting('t.team')::uuid),
  0, 'outsider: players 0행'
);
select is(
  (select count(*)::int from public.teams where id = current_setting('t.team')::uuid),
  0, 'outsider: teams 0행'
);
select is(
  (select count(*)::int from public.team_members where team_id = current_setting('t.team')::uuid),
  0, 'outsider: team_members 0행'
);
select throws_ok(
  $$ select public.regenerate_invite(current_setting('t.team')::uuid) $$,
  'P0001', 'not_owner', 'outsider: regenerate_invite 불가'
);
select throws_ok(
  $$ select public.kick_member(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  'P0001', 'not_owner', 'outsider: kick_member 불가'
);
select throws_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p1')::uuid) $$,
  'P0001', 'not_member', 'outsider: claim_player 불가'
);
select throws_ok(
  $$ insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '침입자') $$,
  '42501', null, 'outsider: players insert 불가'
);
select is_empty(
  $$ update public.teams set name = 'hacked' where id = current_setting('t.team')::uuid returning id $$,
  'outsider: teams update 0행'
);

-- ───────── member: 초대 링크로 가입 ─────────
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.join_team(current_setting('t.token')),
  current_setting('t.team')::uuid, 'join_team → team_id 반환'
);
select is(
  public.join_team(current_setting('t.token')),
  current_setting('t.team')::uuid, '이미 멤버면 join_team이 그대로 team_id 반환'
);
select is(
  (select count(*)::int from public.team_members
    where team_id = current_setting('t.team')::uuid
      and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  1, 'join_team 두 번 → team_members 1행'
);
select is(
  (select role from public.team_members
    where team_id = current_setting('t.team')::uuid
      and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  'member', 'join_team으로 들어오면 member'
);
select is(
  (select count(*)::int from public.team_members where team_id = current_setting('t.team')::uuid),
  2, 'member: 같은 모임 멤버 목록이 보인다'
);
select throws_ok(
  $$ select public.join_team('no-such-token') $$,
  'P0001', 'invite_invalid', '없는 토큰 → invite_invalid'
);

-- member는 teams/team_members를 직접 쓰지 못한다
select throws_ok(
  $$ update public.teams set invite_token = 'mine' where id = current_setting('t.team')::uuid $$,
  '42501', null, 'member: teams.invite_token 직접 수정 불가'
);
select is_empty(
  $$ update public.teams set name = 'hacked' where id = current_setting('t.team')::uuid returning id $$,
  'member: teams.name 수정은 owner만 (0행)'
);
select throws_ok(
  $$ insert into public.teams (name, created_by) values ('x', 'aaaaaaaa-0000-0000-0000-000000000002') $$,
  '42501', null, 'member: teams 직접 insert 불가'
);
select throws_ok(
  $$ update public.team_members set role = 'owner' where user_id = 'aaaaaaaa-0000-0000-0000-000000000002' $$,
  '42501', null, 'member: team_members 직접 update 불가'
);
select throws_ok(
  $$ delete from public.team_members where team_id = current_setting('t.team')::uuid $$,
  '42501', null, 'member: team_members 직접 delete 불가'
);
select throws_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000002', 'owner') $$,
  'P0001', 'not_owner', 'member: 스스로 owner 승격 불가'
);

-- 동명이인: 같은 이름 두 번째 insert는 23505
select lives_ok(
  $$ insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김민수') $$,
  'member: players insert 가능'
);
select throws_ok(
  $$ insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, '김민수') $$,
  '23505', null, '같은 모임 같은 이름 → 23505'
);
do $$ begin
  perform set_config('t.p2', (select id::text from public.players
    where team_id = current_setting('t.team')::uuid and display_name = '김민수'), true);
end $$;
select throws_ok(
  $$ delete from public.players where id = current_setting('t.p2')::uuid $$,
  '42501', null, 'member: players delete 불가'
);

-- 운영 메모는 owner만
select is(
  (select count(*)::int from public.player_private), 0, 'member: player_private 0행'
);
select throws_ok(
  $$ insert into public.player_private (player_id, memo) values (current_setting('t.p2')::uuid, 'x') $$,
  '42501', null, 'member: player_private insert 불가'
);

-- 보관(archived_at)은 owner만
select throws_ok(
  $$ update public.players set archived_at = now() where id = current_setting('t.p1')::uuid $$,
  'P0001', 'owner_only', 'member: archived_at 변경 불가'
);
select lives_ok(
  $$ update public.players set main_pos = 'FW' where id = current_setting('t.p1')::uuid $$,
  'member: 포지션 수정 가능'
);

-- 나는 누구? — member가 먼저 연결
select lives_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p2')::uuid) $$,
  'member: claim_player 성공'
);
select lives_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p2')::uuid) $$,
  'member: 같은 선수 재선택은 그대로 성공'
);

-- ───────── owner ─────────
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.player_private), 1, 'owner: player_private 보인다'
);
select throws_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p2')::uuid) $$,
  'P0001', 'player_taken', '다른 계정과 연결된 선수 → player_taken'
);
select lives_ok(
  $$ update public.players set archived_at = now() where id = current_setting('t.p1')::uuid $$,
  'owner: archived_at 변경 가능'
);
select throws_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p1')::uuid) $$,
  'P0001', 'player_not_found', '보관된 선수는 연결 불가'
);
select throws_ok(
  $$ select public.kick_member(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  'P0001', 'cannot_kick_self', 'owner: 자기 자신 내보내기 불가'
);

-- 초대 링크 재발급 후 옛 토큰은 무효
select isnt(
  set_config('t.token2', public.regenerate_invite(current_setting('t.team')::uuid), true),
  current_setting('t.token'), 'regenerate_invite → 새 토큰'
);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$ select public.join_team(current_setting('t.token')) $$,
  'P0001', 'invite_invalid', '재발급 후 옛 토큰 → invite_invalid'
);

-- 연결 수정: 이미 연결된 계정은 스스로 바꿀 수 없고 운영자가 relink_member로 고친다
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ declare v uuid; begin
  insert into public.players (team_id, display_name)
    values (current_setting('t.team')::uuid, '이영희') returning id into v;
  perform set_config('t.p3', v::text, true);
end $$;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.claim_player(current_setting('t.team')::uuid, current_setting('t.p3')::uuid) $$,
  'P0001', 'already_linked', '이미 다른 선수와 연결된 계정 → already_linked'
);
select throws_ok(
  $$ select public.relink_member(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000002', current_setting('t.p3')::uuid) $$,
  'P0001', 'not_owner', 'member: relink_member 불가'
);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select public.relink_member(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000002', current_setting('t.p3')::uuid) $$,
  'owner: relink_member로 다른 선수에 연결'
);
select is(
  (select player_id from public.team_members
    where team_id = current_setting('t.team')::uuid
      and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  current_setting('t.p3')::uuid, 'relink 후 member의 연결 선수 = 이영희'
);

-- 운영자 역할
select throws_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000001', 'member') $$,
  'P0001', 'last_owner', '마지막 owner를 member로 내리면 last_owner'
);
select lives_ok(
  $$ select public.set_member_role(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000002', 'owner') $$,
  'owner: member를 owner로 승격'
);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.player_private), 1, '승격된 owner는 player_private을 읽는다'
);

-- ───────── storage: player-photos ─────────
reset role;
insert into storage.objects (bucket_id, name)
  values ('player-photos', current_setting('t.team') || '/' || current_setting('t.p2') || '.jpg');
set local role authenticated;
select is(
  (select count(*)::int from storage.objects where bucket_id = 'player-photos'),
  1, 'member: 모임 사진 읽기 가능'
);
select lives_ok(
  $$ insert into storage.objects (bucket_id, name)
       values ('player-photos', current_setting('t.team') || '/' || current_setting('t.p3') || '.jpg') $$,
  'member: 모임 폴더에 업로드 가능'
);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from storage.objects where bucket_id = 'player-photos'),
  0, 'outsider: 모임 사진 0행'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
       values ('player-photos', current_setting('t.team') || '/evil.jpg') $$,
  '42501', null, 'outsider: 모임 폴더에 업로드 불가'
);

-- ───────── 내보내기: 내보낸 멤버는 현재 토큰으로도 다시 못 들어온다 ─────────
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ select public.kick_member(current_setting('t.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000002') $$,
  'owner: 멤버 내보내기'
);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.teams where id = current_setting('t.team')::uuid),
  0, '내보낸 멤버: teams 0행'
);
select is(
  (select count(*)::int from public.players where team_id = current_setting('t.team')::uuid),
  0, '내보낸 멤버: players 0행'
);
select throws_ok(
  $$ select public.join_team(current_setting('t.token2')) $$,
  'P0001', 'invite_invalid', '내보낸 멤버가 현재 토큰으로 join_team → invite_invalid'
);
select throws_ok(
  $$ select count(*) from public.team_bans $$,
  '42501', null, 'authenticated: team_bans 직접 읽기 불가'
);

-- ───────── anon ─────────
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok(
  $$ select count(*) from public.teams $$,
  '42501', null, 'anon: teams 읽기 불가'
);
select throws_ok(
  $$ select public.create_team('x', 'futsal', null) $$,
  '42501', null, 'anon: create_team 실행 불가'
);

select * from finish();
rollback;
