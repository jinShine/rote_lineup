-- team_members.display_name/avatar_url(JWT user_metadata에서 복사)과 DB 길이 제한 검사
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, email) values
  ('cccccccc-0000-0000-0000-000000000001', 'p-owner@test.local'),
  ('cccccccc-0000-0000-0000-000000000002', 'p-member@test.local'),
  ('cccccccc-0000-0000-0000-000000000003', 'p-outsider@test.local');

set local role authenticated;

-- owner: 카카오 name + http 프로필 사진
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"김운영","avatar_url":"http://k.kakaocdn.net/a.jpg"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 프로필', 'futsal', null)::text, true);
  perform set_config('t.token', (select invite_token from public.teams where id = current_setting('t.team')::uuid), true);
end $$;

select results_eq(
  $$ select display_name, avatar_url from public.team_members
      where team_id = current_setting('t.team')::uuid and user_id = 'cccccccc-0000-0000-0000-000000000001' $$,
  $$ values ('김운영'::text, 'https://k.kakaocdn.net/a.jpg'::text) $$,
  'create_team: 이름·사진을 채우고 http는 https로 바꾼다'
);

-- member: nickname만 있고 사진은 picture, 허용하지 않는 스킴
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated","user_metadata":{"nickname":"박멤버","picture":"javascript:alert(1)"}}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'member: join_team');
select results_eq(
  $$ select display_name, avatar_url, role from public.team_members
      where team_id = current_setting('t.team')::uuid and user_id = 'cccccccc-0000-0000-0000-000000000002' $$,
  $$ values ('박멤버'::text, null::text, 'member'::text) $$,
  'join_team: nickname을 쓰고 https가 아닌 사진은 버린다'
);

-- 다시 가입하면 이름·사진만 갱신하고 역할은 그대로
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated","user_metadata":{"full_name":"박멤버2","avatar_url":"https://img.test/b.jpg"}}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'member: join_team 다시 호출');
select results_eq(
  $$ select display_name, avatar_url, role from public.team_members
      where team_id = current_setting('t.team')::uuid and user_id = 'cccccccc-0000-0000-0000-000000000002' $$,
  $$ values ('박멤버2'::text, 'https://img.test/b.jpg'::text, 'member'::text) $$,
  'join_team 재호출: 이름·사진 갱신, 역할 유지'
);

-- 메타데이터가 비어 있으면 기존 값을 지우지 않는다
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.join_team(current_setting('t.token')) $$, 'member: 메타데이터 없이 join_team');
select is(
  (select display_name from public.team_members
    where team_id = current_setting('t.team')::uuid and user_id = 'cccccccc-0000-0000-0000-000000000002'),
  '박멤버2', '메타데이터가 없으면 기존 이름 유지'
);

-- 멤버는 다른 멤버의 이름을 읽을 수 있지만 고칠 수는 없다
select is(
  (select display_name from public.team_members
    where team_id = current_setting('t.team')::uuid and user_id = 'cccccccc-0000-0000-0000-000000000001'),
  '김운영', 'member: 같은 모임 멤버의 이름을 읽는다'
);
select throws_ok(
  $$ update public.team_members set display_name = 'x' where team_id = current_setting('t.team')::uuid $$,
  '42501', null, 'member: team_members 직접 수정 불가'
);
select throws_ok(
  $$ select * from public.jwt_member_profile() $$,
  '42501', null, 'authenticated: jwt_member_profile 직접 실행 불가'
);

-- 모임 밖 사람에게는 이름이 보이지 않는다
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.team_members where team_id = current_setting('t.team')::uuid),
  0, 'outsider: 멤버 이름·사진 0행'
);

-- 길이 제한: PostgREST로 직접 써도 31자 이름은 막힌다
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ insert into public.players (team_id, display_name) values (current_setting('t.team')::uuid, repeat('가', 31)) $$,
  '23514', null, 'players.display_name 31자는 check 위반'
);

select * from finish();
rollback;
