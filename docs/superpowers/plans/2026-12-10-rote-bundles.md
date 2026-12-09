# 게스트·묶기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 참석자 화면에서 참석자를 "같은 팀으로" 묶고, 추첨이 묶음을 지켜 고르게 나누게 한다.

**Architecture:** 묶음은 `attendees.bundle_no`(경기 안 번호). 쓰기는 새 security definer RPC 두 개(`bundle_attendees`, `unbundle`). 판정(묶음으로 고르게 나눌 수 있는가)과 묶음 인식 추첨은 순수 함수(`src/lib/game/bundles.ts`, `draw.ts`)로, 클라이언트와 서버 action이 같이 쓴다.

**Tech Stack:** Next.js 16.5 (App Router, cacheComponents), Supabase Postgres + pgTAP, Vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-10-rote-bundles-design.md (상위: docs/superpowers/specs/2026-12-07-rote-mvp-design.md)

## Global Constraints

- 새 npm 패키지 금지. 코드·커밋 영어, 주석 한국어, 대화 문구는 아래 그대로.
- 새 마이그레이션 파일 `supabase/migrations/20261210000001_bundles.sql`(main에 이미 올라간 마이그레이션은 고치지 않는다). 모든 함수: `security definer`, `set search_path = public`, `lock_game_for_member`, 경기 간 id 검증, `bump_game`, `revoke execute … from public, anon`, `grant … to authenticated`. 거부 사유마다 pgTAP.
- 추첨 뒤에는 묶기·풀기 불가(`assert_not_drawn` → `already_drawn`).
- 묶음 표시는 `🔗{번호}` (아이콘+숫자). 색만으로 구분 금지. 터치 44px 이상, 입력 16px.
- Activity로 보존되는 화면은 `useServerRev`(`src/lib/game/useServerRev.ts`)로 `draft_rev` 변경 시 다시 맞춘다.
- 게시 스냅샷(`publish_game`)·보기 링크에 묶음 정보 없음.
- E2E: 테스트마다 자기 팀, db:reset 없이 두 번 연속 통과.
- 문구(그대로 사용):
  - 버튼 "🔗 같은 팀으로 묶기", 시트 제목 "같은 팀으로 묶기", 제출 "{N}명 묶기", 합쳐짐 안내 "묶음 {번호}에 합쳐져요"(여러 개면 "묶음 1·2에 합쳐져요" — 조사 받침 문제를 피하려고 "에"로 통일).
  - 요약 줄 "묶음 {번호} · 이름, 이름" + [풀기]
  - 불가 안내 제목 "이렇게 묶으면 {T}팀을 고르게 나눌 수 없어요", 이유 "한 팀은 최대 {M}명이에요" 또는 "묶음 크기 때문에 인원이 한쪽으로 쏠려요"
  - 참석자 화면 경고 "묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요"
  - 게스트 시트 항목 "같이 온 사람 (선택)", 기본값 "없음"
  - 토스트: 묶기 성공 "{N}명을 같은 팀으로 묶었어요", 풀기 "묶음 {번호}을 풀었어요"

## Review Focus

1. 묶음 때문에 판정 불가가 되는 세 경로(묶는 순간, 참석자 빼기 후, 설정에서 팀 수 변경 후) — 각각 추첨 진입이 막히고 안내가 나와야 한다 (Task 1 단위, Task 3 e2e).
2. 다른 경기 참석자 id·제외된 참석자로 묶기 요청 → `invalid_attendee`, 아무것도 안 바뀜 (Task 2 pgTAP).
3. 묶음 일부가 참석에서 빠져 1명만 남음 → 그 사람 묶음 자동 해제 (Task 2 pgTAP, Task 3 e2e).
4. 추첨 결과 팀 인원 차이 ≤ 1이면서 모든 묶음이 한 팀 안, 같은 묶음은 side_order 연속 — 무작위 시드 여러 개로 (Task 1 단위).
5. 이미 묶인 사람을 새 묶음에 포함 → 기존 묶음 전원과 합쳐짐 (Task 2 pgTAP).

---

### Task 1: 판정·묶음 인식 추첨 (순수 함수)

**Files:**
- Create: `src/lib/game/bundles.ts`
- Modify: `src/lib/game/draw.ts` (`drawTeams`)
- Test: `tests/unit/game-bundles.test.ts`, `tests/unit/game-draw.test.ts`(기존 파일에 추가)

**Interfaces:**
- Produces:
  - `type BundleInput = { id: string; bundle: number | null }`
  - `teamSizes(n: number, teamCount: TeamCount): number[]` — 길이 T, 큰 크기 먼저(예: 7명 2팀 → [4,3]).
  - `checkBundles(attendees: BundleInput[], teamCount: TeamCount): { ok: true } | { ok: false; reason: "too_big" | "skewed"; maxTeam: number }` — `too_big`: 어떤 묶음 > ⌈N/T⌉. `skewed`: 크기 조합으로 불가. N < T*2는 판정 대상 아님(ok).
  - `drawTeams(ids: string[], teamCount: TeamCount, rand?: () => number, bundles?: Map<string, number>)` — 시그니처는 기존에 선택 인자 하나 추가. bundles 없으면 기존 동작과 결과 동일(기존 테스트 그대로 통과).
- Consumes: `TeamCount` from `./formats`, `TeamLabel` from `@/lib/teamColors`.

- [ ] **Step 1: 실패하는 테스트**
  - `teamSizes(7,2)` → `[4,3]`; `teamSizes(9,3)` → `[3,3,3]`; `teamSizes(10,3)` → `[4,3,3]`.
  - `checkBundles` 2팀·6명·묶음 크기 [2,2,2] → `{ok:false, reason:"skewed", maxTeam:3}`; 2팀·6명·[4] → `too_big`, maxTeam 3; 2팀·7명·[4,3] → ok; 3팀·9명·[3,3,2]+1 → ok; 묶음 없음 → ok.
  - `drawTeams` with bundles: 시드 50개(결정적 rand)로 돌려 매번 (a) 팀 인원 차이 ≤ 1, (b) 같은 묶음은 한 팀, (c) 팀 배열 안에서 같은 묶음 원소의 인덱스가 연속.
  - bundles 인자 없을 때 기존 `drawTeams` 테스트가 그대로 통과.
- [ ] **Step 2:** `npx vitest run tests/unit/game-bundles.test.ts tests/unit/game-draw.test.ts` → FAIL 확인
- [ ] **Step 3: 구현** — `checkBundles`는 덩어리 크기 목록(묶음, 혼자=1)을 `teamSizes` 용량에 넣을 수 있는지 백트래킹(큰 덩어리 먼저, 같은 남은 용량은 한 번만 시도). `drawTeams`는 bundles가 있으면 덩어리를 섞고, 큰 덩어리 먼저 남은 용량이 덩어리 이상인 팀 중 현재 인원이 가장 적은 팀(동률은 무작위)에 넣는다; 실패하면 다시 섞어 최대 50회, 그래도 실패하면 `checkBundles`와 같은 백트래킹으로 결정적 배치를 만든 뒤 덩어리 순서만 섞는다. 팀 배열은 덩어리 단위로 이어 붙여 연속을 보장.
- [ ] **Step 4:** 같은 명령 → PASS
- [ ] **Step 5: Commit** `feat: bundle-aware team draw and balance check`

### Task 2: DB — bundle_no, 묶기·풀기 RPC

**Files:**
- Create: `supabase/migrations/20261210000001_bundles.sql`, `supabase/tests/bundles.test.sql`
- Modify: 없음(기존 `remove_attendee`/`remove_attendees`는 새 마이그레이션에서 `create or replace`로 갱신)

**Interfaces:**
- Produces:
  - `alter table public.attendees add column bundle_no smallint check (bundle_no > 0)`
  - `bundle_attendees(p_game uuid, p_attendee_ids uuid[]) returns smallint` — 거부: `not_authenticated`, `not_member`, `not_found`, `already_drawn`, `invalid_attendee`(다른 경기·제외됨·없음·null), `too_few`(중복 제거 후 2명 미만). 동작: 고른 사람 + 그들의 기존 묶음 전원 → 새 번호 `coalesce(max(bundle_no),0)+1`. `bump_game`.
  - `unbundle(p_game uuid, p_bundle_no smallint) returns void` — 거부: 위 공통 + `not_found`(그 번호 없음). `bump_game`.
  - `remove_attendee`, `remove_attendees` 갱신: 삭제 뒤 이 경기에서 인원이 1명인 묶음은 null로.
- Consumes: `lock_game_for_member`, `assert_not_drawn`, `bump_game` (games 마이그레이션).

- [ ] **Step 1: pgTAP 먼저** — 각 거부 사유, 실패 시 변화 없음, 합치기(1번 묶음 {a,b}에 b,c를 묶으면 a,b,c 모두 같은 새 번호, 1번은 사라짐), 풀기, 빼기 후 1명 남은 묶음 해제, 다른 경기 무변, `draft_rev` 증가, anon 42501, `publish_game` 스냅샷에 `bundle` 키 없음.
- [ ] **Step 2:** `npm run db:reset && npm run db:test` → 새 테스트 FAIL 확인
- [ ] **Step 3:** 마이그레이션 작성 (기존 `remove_attendee(s)` 본문을 games 마이그레이션에서 그대로 옮겨 정리 줄만 추가)
- [ ] **Step 4:** 같은 명령 → 전체 PASS
- [ ] **Step 5: Commit** `feat: attendee bundles schema and RPCs`

### Task 3: 참석자·추첨 화면과 action

**Files:**
- Modify: `src/features/games/actions.ts` (`bundleAttendees`, `unbundleAttendees`, `addGuest`의 "같이 온 사람", `commitDraw` 판정), `src/app/t/[teamId]/g/[gameId]/attend/page.tsx`, `src/components/game/AttendancePicker.tsx`(+ 새 `BundleSheet.tsx`), 게스트 시트 컴포넌트, `src/app/t/[teamId]/g/[gameId]/draw/page.tsx`, `src/components/game/DrawBoard.tsx`
- Test: `tests/unit/AttendancePicker.test.tsx`, `tests/unit/DrawBoard.test.tsx`, `tests/unit/BundleSheet.test.tsx`, `e2e/game-bundles.spec.ts`

**Interfaces:**
- Consumes: Task 1 `checkBundles`, `teamSizes`, `drawTeams(…, bundles)`; Task 2 RPC.
- Produces: actions `bundleAttendees(gameId, ids): ActionResult<{ bundleNo: number }>`, `unbundleAttendees(gameId, bundleNo): ActionResult`. `bundleAttendees`는 RPC 전에 현재 참석자+팀 수로 묶은 뒤 상태를 `checkBundles`로 판정해 불가면 `bundles_unbalanced`(+reason, maxTeam)로 거부. `commitDraw`도 판정 불가면 `bundles_unbalanced`.

- [ ] **Step 1: 실패하는 테스트**
  - AttendancePicker: 묶인 행에 `🔗1` 텍스트, 요약 줄 "묶음 1 · 김민수, 홍길동"과 [풀기], 추첨 뒤 묶기·풀기 비활성, 판정 불가 상태면 경고 문구와 [팀 추첨하기] 비활성.
  - BundleSheet: 2명 미만이면 제출 비활성, 제출 라벨 "{N}명 묶기", 기존 묶음 포함 시 "묶음 1에 합쳐져요", 불가 조합이면 제목·이유 문구 표시하고 제출 안 함.
  - 게스트 시트: "같이 온 사람 (선택)" 기본 "없음", 고르면 추가 후 묶기 action 호출.
  - DrawBoard: 묶인 사람 이름 옆 `🔗{번호}`; [다시 추첨]이 묶음을 지킴(같은 팀); 이름 탭 swap은 묶음을 깨도 경고 없음.
  - e2e `game-bundles.spec.ts`: (1) 게스트를 "같이 온 사람"과 추가 → 두 사람 `🔗1` → 추첨 → 같은 팀 카드. (2) 멤버 3명 묶기 → 추첨 3번 반복해도 같은 팀. (3) 2팀 6명에서 2+2+2 묶으려 하면 안내가 나오고 저장 안 됨(DB 확인). (4) 묶음 한 명 참석 해제 → 남은 사람 배지 사라짐. (5) 설정에서 팀 수 3으로 바꿔 불가 → 참석자 화면 경고, 추첨 버튼 비활성.
- [ ] **Step 2:** 단위·e2e FAIL 확인
- [ ] **Step 3: 구현** — attend·draw 페이지 select에 `bundle_no` 추가, `useServerRev` 재동기화 대상에 포함. DrawBoard는 `bundles` 맵을 받아 `drawTeams`에 넘기고 카드에 배지. 추첨 화면 진입 시 판정 불가면 기존 "참석자 부족" 안내와 같은 자리에 경고 + [참석자 화면으로].
- [ ] **Step 4:** `npm run db:reset && npm run db:test && npm run lint && npm run build && npm test && npm run test:e2e` (e2e 두 번) → PASS
- [ ] **Step 5:** 390×844 스크린샷: 참석자(묶음 2개), 묶기 시트, 추첨 결과 — 직접 보고 확인
- [ ] **Step 6: Commit** `feat: bundle attendees into the same team`
