-- 게시 즉시 반영(§9.7): 스냅샷의 게시자 이름(published_by_name)과 get_shared_game의 rev
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'live-owner@test.local'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'live-member@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated","user_metadata":{"name":"박서진"}}';
do $$ begin
  perform set_config('t.team', public.create_team('FC 실시간', 'futsal', null)::text, true);
  perform set_config('t.g', public.create_game(
    current_setting('t.team')::uuid, now(), null, 'futsal', 'quarter', 5, 2, 15, 120, 15, '[["A","B"]]'::jsonb)::text, true);
end $$;

-- 두 번째 멤버(표시 이름 없음)와 추첨된 참석자
reset role;
insert into public.team_members (team_id, user_id, role, display_name)
  values (current_setting('t.team')::uuid, 'eeeeeeee-0000-0000-0000-000000000002', 'member', null);
do $$
declare v_side uuid;
begin
  select s.id into v_side from public.sides s where s.game_id = current_setting('t.g')::uuid and s.label = 'A';
  insert into public.attendees (game_id, team_id, temp_name, name_snapshot, side_id, side_order)
    values (current_setting('t.g')::uuid, current_setting('t.team')::uuid, '홍길동', '홍길동', v_side, 1);
  perform set_config('t.tok', (select share_token from public.games where id = current_setting('t.g')::uuid), true);
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(format('select public.publish_game(%L)', current_setting('t.g')), '운영자 게시');
select is(
  public.get_shared_game(current_setting('t.tok')) #>> '{snapshot,game,published_by_name}',
  '박서진', '스냅샷 game.published_by_name = 게시한 멤버의 표시 이름'
);
select is(
  (public.get_shared_game(current_setting('t.tok')) ->> 'rev')::int,
  (select published_rev from public.games where id = current_setting('t.g')::uuid),
  'get_shared_game.rev = published_rev'
);
select doesnt_match(
  public.get_shared_game(current_setting('t.tok'))::text,
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-|eeeeeeee|live-owner',
  'get_shared_game: 게시자 id·이메일이 없다'
);

-- 다른 멤버가 다시 게시: 이름이 바뀌고, 표시 이름이 없으면 null. rev는 올라간다
reset role;
select set_config('t.rev1', (select published_rev::text from public.games where id = current_setting('t.g')::uuid), true);
update public.games set draft_rev = draft_rev + 1 where id = current_setting('t.g')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(format('select public.publish_game(%L)', current_setting('t.g')), '멤버 다시 게시');
select ok(
  (public.get_shared_game(current_setting('t.tok')) #> '{snapshot,game}') ? 'published_by_name'
    and public.get_shared_game(current_setting('t.tok')) #>> '{snapshot,game,published_by_name}' is null,
  '표시 이름이 없는 멤버가 게시하면 published_by_name은 null'
);
select cmp_ok(
  (public.get_shared_game(current_setting('t.tok')) ->> 'rev')::int, '>', current_setting('t.rev1')::int,
  '다시 게시하면 rev가 올라간다'
);

-- anon: 여전히 get_shared_game만
set local role anon;
select is(
  public.get_shared_game(current_setting('t.tok')) #>> '{snapshot,attendees,0,name}', '홍길동', 'anon: get_shared_game으로 읽는다'
);
select throws_ok(format('select public.publish_game(%L)', current_setting('t.g')), '42501', null, 'anon: publish_game 실행 불가');
reset role;
select is(
  (select array_agg(p.proname::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      and p.proname in ('publish_game', 'get_shared_game')),
  array['get_shared_game'], 'anon 실행 권한: get_shared_game만'
);

select * from finish();
rollback;
