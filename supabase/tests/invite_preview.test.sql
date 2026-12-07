-- invite_preview: 토큰으로 모임 이름만 돌려주고, 모르는 토큰은 null
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

insert into auth.users (id, email) values ('bbbbbbbb-0000-0000-0000-000000000001', 'preview-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 미리보기', 'futsal', null)::text, true);
  perform set_config('t.token', (select invite_token from public.teams where id = current_setting('t.team')::uuid), true);
end $$;

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.invite_preview(current_setting('t.token')), 'FC 미리보기', 'anon도 토큰으로 모임 이름을 본다');
select is(public.invite_preview('no-such-token'), null, '모르는 토큰은 null');
select throws_ok($$ select * from public.teams $$, '42501', null, 'anon은 teams를 직접 읽지 못한다');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.invite_preview(current_setting('t.token')), 'FC 미리보기', 'authenticated도 호출할 수 있다');

select * from finish();
rollback;
