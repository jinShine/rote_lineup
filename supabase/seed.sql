-- 로컬 전용 시드. E2E 로그인에만 쓰는 이메일·비밀번호 사용자 3명 (비밀번호 rote-local-1)
-- user_metadata.name은 서로 달라야 한다(가입 멤버 화면에서 계정을 구분하는 테스트가 쓴다)
-- GoTrue가 NULL 문자열 컬럼을 읽다 실패하지 않도록 토큰 컬럼은 빈 문자열로 채운다.

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('rote-local-1', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('name', u.name), now(), now(),
  '', '', '', '', '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000001'::uuid, 'owner@rote.test', '운영킴'),
  ('00000000-0000-4000-8000-000000000002'::uuid, 'member@rote.test', '멤버박'),
  -- 모임을 만들지 않는 사용자: "모임 없음" 시나리오 전용
  ('00000000-0000-4000-8000-000000000003'::uuid, 'fresh@rote.test', '새사람')
) as u (id, email, name);

insert into auth.identities (
  id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
)
select
  gen_random_uuid(), u.id, u.id::text, 'email',
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  now(), now(), now()
from auth.users u
where u.email in ('owner@rote.test', 'member@rote.test', 'fresh@rote.test');
