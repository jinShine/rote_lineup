-- 초대 링크 미리보기: 로그인 전(anon)에도 "OO에 초대받았어요"를 보여주기 위해 모임 이름만 돌려준다.
-- 토큰을 아는 사람에게만 이름이 보이고, 다른 컬럼과 선수 명단은 노출하지 않는다.
create function public.invite_preview(p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select t.name from public.teams t where t.invite_token = p_token;
$$;

revoke execute on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;
