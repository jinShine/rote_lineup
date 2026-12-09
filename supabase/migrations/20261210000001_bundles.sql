-- ═════════════════════════ 묶음(같은 팀으로 묶기) ═════════════════════════
-- 규칙
--   * 묶음은 참석자 행의 bundle_no(경기 안 번호)로 표현한다. 같은 번호 = 같은 팀으로 추첨.
--   * 묶기: 고른 사람 + 그들이 이미 속한 묶음 전원을 새 번호 coalesce(max, 0) + 1로 합친다.
--   * 추첨 뒤(assert_not_drawn)에는 묶기·풀기 불가: already_drawn.
--   * 참석자를 빼서 묶음에 1명만 남으면 그 묶음은 해제(null)한다.
--   * 게시 스냅샷(publish_game)에는 묶음 정보를 넣지 않는다.

alter table public.attendees add column bundle_no smallint check (bundle_no > 0);

-- ───────────────────────── RPC: bundle_attendees ─────────────────────────
-- 새 묶음 번호를 돌려준다.
--   * null 배열·null id, 다른 경기·없는·제외된 참석자가 섞이면 invalid_attendee.
--   * 중복 제거 후 2명 미만이면 too_few.
create function public.bundle_attendees(p_game uuid, p_attendee_ids uuid[])
returns smallint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_no  smallint;
begin
  perform public.lock_game_for_member(p_game);
  perform public.assert_not_drawn(p_game);

  if p_attendee_ids is null
     or exists (select 1 from unnest(p_attendee_ids) as u(aid) where u.aid is null) then
    raise exception 'invalid_attendee';
  end if;

  select array_agg(distinct u.aid) into v_ids from unnest(p_attendee_ids) as u(aid);

  if exists (
    select 1 from unnest(v_ids) as u(aid)
     where not exists (
       select 1 from public.attendees a
        where a.id = u.aid and a.game_id = p_game and a.excluded_at is null
     )
  ) then
    raise exception 'invalid_attendee';
  end if;

  if coalesce(cardinality(v_ids), 0) < 2 then
    raise exception 'too_few';
  end if;

  select coalesce(max(a.bundle_no), 0) + 1 into v_no
    from public.attendees a
   where a.game_id = p_game;

  -- 고른 사람과 그들의 기존 묶음 전원을 새 번호로 옮긴다(기존 번호는 사라진다)
  update public.attendees a
     set bundle_no = v_no
   where a.game_id = p_game
     and (a.id = any (v_ids)
          or a.bundle_no in (
            select b.bundle_no from public.attendees b
             where b.game_id = p_game and b.id = any (v_ids) and b.bundle_no is not null
          ));

  perform public.bump_game(p_game);
  return v_no;
end;
$$;

-- ───────────────────────── RPC: unbundle ─────────────────────────
-- 그 경기에 해당 번호의 묶음이 없으면 not_found
create function public.unbundle(p_game uuid, p_bundle_no smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.lock_game_for_member(p_game);
  perform public.assert_not_drawn(p_game);

  update public.attendees a
     set bundle_no = null
   where a.game_id = p_game and a.bundle_no = p_bundle_no;
  if not found then
    raise exception 'not_found';
  end if;

  perform public.bump_game(p_game);
end;
$$;

-- ───────────────────────── RPC: remove_attendee (갱신) ─────────────────────────
-- games 마이그레이션 본문 그대로 + 1명 남은 묶음 해제
create or replace function public.remove_attendee(p_attendee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select a.game_id into v_game from public.attendees a where a.id = p_attendee;
  if v_game is null then
    raise exception 'not_found';
  end if;
  perform public.lock_game_for_member(v_game);
  perform public.assert_not_drawn(v_game);

  delete from public.attendees a where a.id = p_attendee;
  -- 1명만 남은 묶음은 해제한다
  update public.attendees a
     set bundle_no = null
   where a.game_id = v_game
     and a.bundle_no in (
       select b.bundle_no from public.attendees b
        where b.game_id = v_game and b.bundle_no is not null
        group by b.bundle_no having count(*) = 1
     );
  perform public.bump_game(v_game);
end;
$$;

-- ───────────────────────── RPC: remove_attendees (갱신) ─────────────────────────
-- games 마이그레이션 본문 그대로 + 1명 남은 묶음 해제
create or replace function public.remove_attendees(p_game uuid, p_attendees uuid[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  perform public.lock_game_for_member(p_game);
  perform public.assert_not_drawn(p_game);

  if p_attendees is null
     or exists (select 1 from unnest(p_attendees) as u(aid) where u.aid is null)
     or exists (
       select 1 from public.attendees a
        where a.id = any (p_attendees) and a.game_id <> p_game
     ) then
    raise exception 'invalid_attendee';
  end if;

  delete from public.attendees a where a.game_id = p_game and a.id = any (p_attendees);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    -- 1명만 남은 묶음은 해제한다
    update public.attendees a
       set bundle_no = null
     where a.game_id = p_game
       and a.bundle_no in (
         select b.bundle_no from public.attendees b
          where b.game_id = p_game and b.bundle_no is not null
          group by b.bundle_no having count(*) = 1
       );
    perform public.bump_game(p_game);
  end if;
  return v_n;
end;
$$;

-- ───────────────────────── 함수 실행 권한 ─────────────────────────
-- create or replace는 기존 권한을 유지하지만, 명시적으로 다시 맞춘다
revoke execute on function
  public.bundle_attendees(uuid, uuid[]),
  public.unbundle(uuid, smallint),
  public.remove_attendee(uuid),
  public.remove_attendees(uuid, uuid[])
from public, anon;

grant execute on function
  public.bundle_attendees(uuid, uuid[]),
  public.unbundle(uuid, smallint),
  public.remove_attendee(uuid),
  public.remove_attendees(uuid, uuid[])
to authenticated;
