# Plan 1 후속 과제 (Plan 2–4로 넘기는 항목)

Plan 1(기반) 최종 리뷰에서 나온 항목 중 이번 브랜치에서 고치지 않은 것들. Plan 2–4를 쓸 때 이 문서를 입력으로 쓴다.

## 사용자 결정 필요
- **이메일 수집 (최종 리뷰 I6)**: Supabase 카카오 provider가 `account_email` 스코프를 강제로 붙여서 지금은 이메일이 `auth.users`에 저장된다. 스펙 §5-10·Global Constraints는 "닉네임·프로필만"이다. (A) 이메일 수집을 받아들이고 스펙·개인정보처리방침을 고치거나, (B) 출시 전에 Custom OIDC(issuer `https://kauth.kakao.com`)로 바꾼다. `src/components/auth/KakaoButton.tsx`의 "이메일 제외" 주석도 결정에 맞춰 고친다.

## Plan 2 Task 0 (공통 기반 — 새 기능보다 먼저)
- 공통 헬퍼: `src/lib/validate.ts`(UUID_RE, NAME_MAX, normalizeName), `src/lib/auth.ts`(`getMembership(teamId)`), `src/lib/action-result.ts`(`ActionResult` + `rpcReason`, SQLSTATE/errcode 기반). `updatePlayer`/`setPhotoPath`도 throw 대신 결과 객체를 돌려준다. UI 문구는 클라이언트에서 매핑.
- 내보내기 되돌리기: owner 전용 `unban_member` RPC(또는 차단 목록). 모임 생성자는 내보내기·강등에서 보호.
- `PageSkeleton`(Suspense fallback), Sheet 스크롤 잠금·Escape·포커스, Toast live region 상시 마운트 + 헤더 액션과 겹침 해소.
- `/auth/callback`을 proxy matcher에서 빼거나 `getUser`를 건너뛴다(죽은 세션 쿠키가 있으면 PKCE verifier가 지워질 수 있음).
- proxy에서 `getUser()` 대신 `getClaims()` 검토(매 요청 GoTrue 왕복).
- 아바타 `<img>`에 `referrerPolicy="no-referrer"` 또는 카카오 CDN 호스트만 허용. 팀 홈 아바타도 https 정규화.
- 남은 pgTAP: kick `last_owner`, member의 `player_private` update/delete, 외부인 storage update/delete, owner가 다른 owner 강등, 차단된 사용자의 `invite_preview`.
- `updatePlayer` + `updatePrivate` 두 번 호출 → 하나의 저장으로. 대기 중 행 버튼 비활성화.
- names.ts: `baseName('A') === ''`일 때 추천 이름 보호. 참석자 붙여넣기(`matchRoster=true`)에서 모두 기존 팀원일 때 빈 이름 목록 처리.
- E2E `ul img` 선택자 → 접근 가능한 이름/testid.

## Plan 3 (보기 링크·현장 변경)
- `/s/*`도 proxy matcher에 포함되어야 함(지금 matcher로 이미 포함 — 유지).
- 보기 링크 공유에 `LinkShareSheet` 재사용. `/join/[token]`에 `generateMetadata`로 "{모임}에 초대받았어요" 카톡 미리보기.
- JoinGate: 가입 중 토큰 재발급 경합 시 멈춤 → "다시 시도" 버튼.
- 사진 업로드 후 DB 갱신 실패 시 고아 파일 정리. `create_and_claim_player`를 하나의 RPC로.

## Plan 4 (기록·마무리)
- 랜딩: 로그인 상태면 `/auth/after-login`으로, proxy redirect에 `?next=` 전달, 하단 초대 안내 문구 재검토, "로그인 없이 짜보기".
- KakaoButton 대기 상태·오류 처리, 동의 취소 안내.
- `resizeToJpeg`의 `createImageBitmap` 옵션 미지원(구형 iOS·HEIC) 대비 `HTMLImageElement` 폴백.

## 출시 전 체크리스트
- 실기기 확인: 카카오톡 인앱 브라우저(iOS·Android)와 iOS Safari에서 초대 링크 복사/공유 시트, 입력칸 확대 없음.
- 운영 Supabase: 이메일 가입 끄기, 운영 redirect URL 등록, 카카오 Redirect URI 운영 주소 추가.
- 마이그레이션 규칙: 새 public 함수마다 `revoke execute ... from public, anon`, 공개할 것만 anon grant.
