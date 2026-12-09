# 로테 Plan 2: 경기 만들기 · 참석자 · 추첨 · 라인업 · 게시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 가입 멤버가 경기를 만들고(쿼터 추천), 참석자를 고르고, 사다리로 팀을 추첨하고, 쿼터별 라인업을 드래그로 짜서 게시한 뒤 보기 링크를 단톡방에 공유할 수 있게 한다. 그 전에 Plan 1에서 넘어온 공통 기반 정리를 끝낸다.

**Architecture:** Plan 1과 같다. 서버 컴포넌트 + server actions가 Supabase를 쓰고, 경기 관련 쓰기는 전부 `security definer` RPC(멤버 검사 + `draft_rev` 증가를 한 트랜잭션에서)로만 한다. 테이블에는 authenticated에게 `select`만 준다. 종목·포맷·쿼터 추천·추첨·기본 배치 같은 규칙은 `src/lib/game/`의 순수 함수로 두고 단위 테스트한다. 서버 액션도 같은 순수 함수를 써서 기본 배치를 계산해 RPC에 넘긴다(포메이션 좌표가 TS에만 있기 때문). 게시본은 SQL이 테이블에서 공개 필드만 골라 `published_snapshot`으로 만든다.

**Tech Stack:** Plan 1과 동일. **새 패키지 없음**(드래그는 포인터 이벤트, 사다리는 SVG + CSS 애니메이션, 공유는 `navigator.share`와 복사).

**Spec:** `docs/superpowers/specs/2026-12-07-rote-mvp-design.md` (화면 기준: `docs/superpowers/specs/prototype/flow-prototype-v3.html`의 `home`, `setup`, `attend`, `draw`, `edit`, `share` 화면). Plan 1 후속 과제: `docs/superpowers/plans/2026-12-07-plan1-followups.md`.

## Global Constraints

- 사용자 대화는 한국어, 코드·식별자·커밋 메시지는 영어, 코드 주석은 한국어.
- 패키지 매니저는 npm. **새 의존성은 사용자 승인 없이 추가하지 않는다.** 이 계획은 새 패키지가 필요 없다.
- Next.js 16: 미들웨어는 `src/proxy.ts`. 요청 데이터를 쓰는 서버 컴포넌트는 `<Suspense>` 안에서 `await connection()`. `params`/`searchParams`는 Promise. 서버 컴포넌트에서 쿠키를 쓰지 않는다. 코드를 쓰기 전 `node_modules/next/dist/docs/`의 해당 가이드를 읽는다.
- 서버 액션은 throw하지 않고 `ActionResult`를 돌려준다(운영 빌드는 오류 메시지를 가린다). 화면 문구는 클라이언트가 `reason`으로 고른다.
- Tailwind v4: 전역 규칙은 `@layer base` 안에. 입력칸 글자 16px(iOS 확대 방지), 터치 대상 44px 이상, 하단 CTA는 safe-area 여백.
- 모바일 우선(카카오톡 인앱 브라우저). 기준 폭 375~430px. 한 손 조작.
- 디자인 토큰은 Plan 1 그대로(`--bg #0b0f14` … `--lime #c6ff3d`, `--warn #ffb020`, `--danger #ff6b6b`).
- 팀 색은 고정: A `#ff8a3d`, B `#4cc3ff`, C `#e8ecf1`. **팀을 표시하는 모든 곳(배지, 선수 원, 쿼터 칩, 팀 카드, 추첨 결과)에 A·B·C 글자를 함께 쓴다.** 상태를 색만으로 구분하지 않는다(사용자가 색약).
- 마이그레이션 규칙: 새 public 함수마다 `revoke execute on function ... from public, anon;`. 익명에게 공개할 함수만 `grant execute ... to anon`. 경기 테이블은 authenticated에게 `select`만, 쓰기는 RPC로만.
- 모임 안에서 표시 이름은 고유하다. 임시 선수 이름도 팀원 이름·같은 경기 참석자 이름과 겹칠 수 없다.
- 공개 화면(보기 링크, 게시본)에는 `player_id`, 사진, 운영 메모, 전화번호, 계정 정보를 내보내지 않는다.
- E2E는 두 번 연속 `db:reset` 없이 통과해야 한다. 테스트마다 자기 모임을 새로 만든다.
- 이메일 수집 여부(Plan 1 최종 리뷰 I6)는 사용자 결정 대기다. 이 계획에서 바꾸지 않는다.
- 문구는 프로토타입 v3를 따른다. 아래 각 Task에 적힌 문구는 그대로 쓴다.

## Review Focus

1. **참석자가 팀 수 × 2명보다 적거나 팀 수 × 경기 인원보다 적음** → 팀 수 × 2명 미만이면 [팀 추첨하기]가 비활성, 그 이상이면 진행은 되고 "5대5에 2명 부족"처럼 경고만 한다(스펙 §9.3). (Task 7 컴포넌트 테스트)
2. **라인업을 고친 뒤 다시 추첨** → 확인 시트에서 "모든 쿼터(N개)의 배치가 처음으로 돌아가요"를 보여주고, 취소하면 아무것도 바뀌지 않는다. (Task 8 E2E)
3. **경기 인원을 줄이거나(7→5) 늘림** → 줄이면 넘치는 선수를 벤치로 옮기고 아무도 빠지지 않는다. 늘리면 빈 프리셋 자리를 벤치 선수로 순서대로 채운다. (Task 4 단위 테스트, Task 10 E2E)
4. **그 팀의 이전 쿼터가 없는데 '이전 배치 복사'** → 아무것도 바꾸지 않고 "복사할 이전 배치가 없어요". (Task 4 단위 테스트, Task 9)
5. **게시본으로 내부 정보가 새는 경우** → `published_snapshot`과 `get_shared_game` 결과에 `player_id`·`photo_path`·메모·전화·user id가 없다. 익명은 경기 테이블을 직접 읽지 못한다. (Task 11 pgTAP)

---

## 파일 구조 (새로 만들거나 크게 바꾸는 것)

```
supabase/migrations/
  20261209000001_member_safety.sql     unban, 생성자 보호, save_player, team_bans 표시 정보
  20261209000002_games.sql             games, sides, attendees, matches, placements, RLS, 경기 RPC 전부
supabase/tests/
  member_safety.test.sql               Task 2 + Plan 1 pgTAP 빈틈
  games.test.sql                       Task 5~11 RPC·RLS
src/lib/
  validate.ts  action-result.ts  auth.ts   공통 헬퍼(Task 1)
  game/formats.ts                      종목·포맷·프리셋·시간 기본값
  game/periods.ts                      쿼터 추천, 대진 순환, 라벨, 출전 횟수
  game/draw.ts                         팀 추첨, 팀 간 교환
  game/placements.ts                   기본 배치(벤치 순환), 포맷 변경 재배치, 복사, 교환, 좌표 변환
src/components/ui/PageSkeleton.tsx
src/components/game/
  GameSetupForm.tsx  AttendancePicker.tsx  Ladder.tsx  DrawBoard.tsx
  Pitch.tsx  QuarterBar.tsx  PlayerActionSheet.tsx  PublishBar.tsx  SaveBadge.tsx
src/features/games/actions.ts          createGame, updateGameSettings, attendance, draw, lineup, publish
src/app/t/[teamId]/games/new/page.tsx
src/app/t/[teamId]/g/[gameId]/{settings,attend,draw,lineup,share}/page.tsx
src/app/s/[token]/page.tsx             최소 보기 화면(Plan 3에서 확장)
e2e/helpers/game.ts                    createTeamAs, createGameAs, drawGameAs
```

---

### Task 1: 공통 헬퍼·결과 객체·UI 접근성 정리 (Plan 1 후속)

**Files:**
- Create: `src/lib/validate.ts`, `src/lib/action-result.ts`, `src/lib/auth.ts`, `src/components/ui/PageSkeleton.tsx`, `tests/unit/action-result.test.ts`
- Modify: `src/features/{roster,teams,join}/actions.ts`, `src/app/**/page.tsx`(중복된 UUID 검사·멤버십 조회 교체, Suspense fallback), `src/components/ui/{Sheet,Toast,Avatar}.tsx`, `src/lib/names.ts`, `src/proxy.ts`, `e2e/roster-manage.spec.ts`, `tests/unit/{names,ui,proxy}.test.ts(x)`

**Interfaces:**
- Produces:
  - `UUID_RE: RegExp`, `NAME_MAX = 30`, `normalizeName(s: string): string`(NFC + trim)
  - `type ActionResult<T = void> = { ok: true; data: T } | { ok: false; reason: string }`, `rpcReason(error: { code?: string; message: string }): string`
  - `getMembership(teamId: string): Promise<{ userId: string; role: "owner" | "member"; playerId: string | null } | null>` (UUID가 아니면 null)
  - `PageSkeleton({ rows?: number })`

- [ ] **Step 1: 실패하는 테스트** — `rpcReason`: `{code:'P0001',message:'not_owner'}` → `'not_owner'`, `{code:'42501'}` → `'forbidden'`, `{code:'23505'}` → `'duplicate'`, 그 밖 → `'unknown'`. `suggestName('A', new Set(['A']))`가 빈 문자열 기반이 아닌 `'AB'`를 돌려준다(`baseName`이 비면 원래 이름을 기본으로 쓴다). Sheet: Escape로 `onClose` 호출, 열릴 때 시트 안 첫 포커스 대상에 포커스, 닫히면 열기 전 요소로 포커스 복귀, 열려 있는 동안 `document.body.style.overflow === 'hidden'`. Toast: 메시지가 없어도 `role="status"` `aria-live="polite"` 영역이 늘 DOM에 있다. Avatar: `referrerPolicy="no-referrer"`, `http://` 주소는 `https://`로 바꿔 렌더한다. proxy: `/auth/callback`은 matcher에 걸리지 않는다.
- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: 구현**
  - 세 헬퍼 파일을 만들고 기존 액션·페이지의 중복 코드(UUID 정규식, 이름 길이 30, 멤버십 조회)를 교체한다.
  - `updatePlayer`·`setPhotoPath`도 `ActionResult`를 돌려준다(throw 제거). `archivePlayer`의 forbidden 판정은 트리거 메시지 문자열 대신 `rpcReason`으로 한다.
  - Toast는 하단 CTA 위(`bottom: calc(env(safe-area-inset-bottom) + 96px)`)에 띄워 헤더 버튼과 겹치지 않게 한다.
  - 모든 페이지의 `<Suspense>`에 `fallback={<PageSkeleton />}`.
  - proxy matcher에서 `auth/callback`을 뺀다(죽은 세션 쿠키 갱신이 PKCE verifier를 지우는 문제). `getUser()`는 `getClaims()`로 바꾼다(설치된 supabase-js 2.120.0이 지원). 페이지의 권한 판단은 계속 `getUser()`/RLS에 맡긴다.
  - 모임 홈 아바타도 `Avatar`를 쓰게 해서 https 정규화를 한 곳에서 한다.
  - `e2e/roster-manage.spec.ts`의 `ul img` 선택자를 접근 가능한 이름(`getByRole('img', { name: '… 사진' })`)이나 `data-testid`로 바꾼다.
- [ ] **Step 4: 검증** — `npm run lint && npm run build && npm test && npm run test:e2e` 모두 통과.
- [ ] **Step 5: Commit** — `refactor: shared helpers, ActionResult, and accessible sheet/toast`

---

### Task 2: 내보내기 되돌리기 · 모임 만든 사람 보호 · 한 번에 저장 (Plan 1 후속)

**Files:**
- Create: `supabase/migrations/20261209000001_member_safety.sql`, `supabase/tests/member_safety.test.sql`
- Modify: `src/features/teams/actions.ts`, `src/features/roster/actions.ts`, `src/components/members/MemberList.tsx`, `src/app/t/[teamId]/members/page.tsx`, `src/components/roster/PlayerEditSheet.tsx`, `src/components/roster/RosterManager.tsx`, `e2e/join.spec.ts`

**Interfaces:**
- Consumes: Task 1 `ActionResult`, `rpcReason`
- Produces:
  - SQL: `team_bans`에 `display_name text`, `avatar_url text` 열 추가(내보낼 때 team_members에서 복사). `list_bans(p_team uuid) returns table(user_id uuid, display_name text, avatar_url text, banned_at timestamptz)`(owner만), `unban_member(p_team uuid, p_user uuid)`(owner만), `save_player(p_player uuid, p_fields jsonb, p_private jsonb) returns void`(players 필드는 멤버, `p_private`가 null이 아니면 owner만, 한 트랜잭션).
  - `kick_member`·`set_member_role`은 대상이 `teams.created_by`이면 `raise exception 'team_creator'`.
  - TS: `unbanMember(teamId, userId): Promise<ActionResult>`, `savePlayer(playerId, fields, privateFields | null): Promise<ActionResult>` (`updatePlayer`+`updatePrivate`를 대체)

- [ ] **Step 1: 실패하는 pgTAP** (`member_safety.test.sql`)
  - owner가 내보낸 사람을 `list_bans`로 보고 `unban_member` 후 그 사람이 `join_team`으로 다시 들어온다.
  - member는 `list_bans`/`unban_member`가 `not_owner`.
  - 다른 owner가 모임 만든 사람을 내보내거나 강등하면 `team_creator`.
  - `save_player`에서 member가 `p_private`를 넘기면 `not_owner`이고 players 변경도 롤백된다.
  - Plan 1 빈틈: owner가 1명일 때 자기 자신이 아닌 경로로 `last_owner`, member의 `player_private` update/delete 차단, 외부인의 storage update/delete 차단, owner가 다른 owner 강등 성공, 차단된 사용자의 `invite_preview`도 모임 이름만 반환.
- [ ] **Step 2: 실패 확인** — `npm run db:reset && npm run db:test`
- [ ] **Step 3: 구현**
  - 마이그레이션.
  - 가입 멤버 화면 아래에 "내보낸 사람" 목록(owner에게만, 없으면 숨김)과 [되돌리기]를 둔다. 되돌리면 토스트 "다시 초대 링크로 들어올 수 있어요".
  - 모임 만든 사람 행에서 내보내기·권한 변경 버튼을 숨기고, RPC가 `team_creator`를 돌려주면 "모임을 만든 사람은 내보내거나 권한을 바꿀 수 없어요."
  - PlayerEditSheet는 `savePlayer` 한 번으로 저장한다. 저장 중에는 목록 행 버튼을 비활성화한다.
- [ ] **Step 4: E2E** — `join.spec.ts`에 owner가 member를 내보냄 → 되돌리기 → member가 초대 링크로 다시 합류하는 시나리오 추가.
- [ ] **Step 5: 검증** — `npm run db:test && npm test && npm run test:e2e`
- [ ] **Step 6: Commit** — `feat: unban members, protect team creator, atomic player save`

---

### Task 3: 종목·포맷·쿼터 추천 규칙

**Files:**
- Create: `src/lib/game/formats.ts`, `src/lib/game/periods.ts`, `tests/unit/game-formats.test.ts`, `tests/unit/game-periods.test.ts`

**Interfaces:**
- Produces:
  - `type Sport = "futsal" | "soccer"`, `type PeriodMode = "quarter" | "half"`, `type TeamCount = 2 | 3`
  - `FORMATS: Record<Sport, number[]>` = futsal `[4,5,6,7]`, soccer `[8,9,11]`. `DEFAULT_FORMAT` = futsal 5, soccer 11.
  - `PRESETS: Record<Sport, Record<number, { pos: string; x: number; d: number }[]>>`: 프로토타입 `FORMS`의 좌표를 그대로 옮긴다(풋살 4: GK·DF·FW·FW … 축구 11: 4-4-2). **슬롯 0은 항상 GK.**
  - `TIME_DEFAULTS`: futsal quarter 15분, soccer quarter 25분, soccer half 40분. 대관 120분, 휴식·정리 15분. 스테퍼 단위: 쿼터 5분, 대관 10분, 휴식 5분. 범위: 쿼터 5~90, 대관 10~600, 휴식 0~120.
  - `isBigFormat(format: number): boolean` = `format >= 9`
  - `canUseHalf(sport, teamCount): boolean` = soccer이고 2팀일 때만.
  - `recommendPeriods({ teamCount, periodMode, qmin, rental, brk }): { n: number; avail: number; uneven: boolean }`
  - `pairingAt(teamCount, i): [TeamLabel, TeamLabel]`: 2팀은 항상 A–B, 3팀은 A–B, B–C, A–C를 반복.
  - `periodLabel(mode, i, total): string`: quarter → `"1Q"`. half → total ≤ 2면 `"전반"`/`"후반"`, 아니면 `"2경기 전반"`.
  - `playCounts(pairs: [TeamLabel, TeamLabel][]): Record<TeamLabel, number>`

- [ ] **Step 1: 실패하는 테스트** — 스펙 §9.4 표를 그대로 검증:
  - 2팀 q15, 대관 120, 휴식 15 → avail 105, n = min(7, 6) = 6.
  - 2팀 q25 → min(4, 4) = 4. 2팀 q40, 대관 120 → min(2, 2) = 2.
  - 3팀 q15 대관 120 → 6. 3팀 q25 → 3. 3팀 q40, 대관 100, 휴식 0 → n=2, `uneven: true`.
  - half → `min(n, 2)`, 최소 1.
  - `avail`이 qmin보다 작으면 n = 1(최소 1쿼터).
  - `pairingAt(3, 4)` = `['B','C']`. `periodLabel('half', 3, 4)` = `"2경기 후반"`. `playCounts` 3팀 3쿼터 → A2 B2 C2.
  - 모든 PRESETS 길이가 포맷 숫자와 같고 슬롯 0이 `GK`.
- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: 구현** — 위 시그니처대로. 포지션 목록은 `src/features/roster/positions.ts`의 `POSITIONS`를 재사용한다.
- [ ] **Step 4: 통과 확인** — `npm test`
- [ ] **Step 5: Commit** — `feat: sport formats, presets, and period recommendation rules`

---

### Task 4: 추첨과 기본 배치 규칙

**Files:**
- Create: `src/lib/game/draw.ts`, `src/lib/game/placements.ts`, `tests/unit/game-draw.test.ts`, `tests/unit/game-placements.test.ts`

**Interfaces:**
- Consumes: Task 3 `PRESETS`, `pairingAt`
- Produces:
  - `drawTeams(ids: string[], teamCount: TeamCount, rand?: () => number): Record<TeamLabel, string[]>`: 섞은 뒤 A, B, (C) 순서로 돌려 담는다. 팀 간 인원 차이는 1 이하. 균형 옵션 없음(스펙 §9.3).
  - `swapAcross(teams, a: string, b: string): Record<TeamLabel, string[]>`: 두 사람의 팀과 순서를 맞바꾼다.
  - `type Slot = { attendeeId: string; role: "field" | "bench"; pos: string | null; x: number; d: number }`
  - `defaultSlots(members: string[], preset, appearance: number): Slot[]`: 팀 인원 L, 경기 인원 k. L ≤ k면 모두 필드(앞에서부터 프리셋 슬롯). L > k면 벤치 b = L − k명을 순환한다: 시작 인덱스 `((L − b) − appearance × b) mod L`에서 b명(끝에서 앞으로 감김)이 벤치, 나머지가 순서대로 프리셋 슬롯을 받는다. 벤치 슬롯은 `pos: null, x: 0, d: 0`.
  - `reflowSlots(slots: Slot[], preset): Slot[]`: 새 프리셋 길이 k로 맞춘다. 필드가 k보다 많으면 순서상 뒤쪽 필드 선수를 벤치로 옮기고, 적으면 빈 프리셋 슬롯을 벤치 선수로 순서대로 채운다. 남은 필드 선수의 좌표는 그대로 둔다.
  - `copySlots(from: Slot[], to: Slot[]): Slot[] | null`: 같은 attendeeId의 role·pos·x·d를 복사한다. `from`이 비면 null.
  - `swapSlots(slots, a, b): Slot[]`: 두 선수의 role·pos·x·d를 맞바꾼다(필드↔벤치 포함).
  - 좌표 변환: `toTop(d, side: "top" | "bottom" | "single"): number`, `fromTop(y, side): number`. 전체 보기에서 아래 팀 `y = 95 − d × 45`, 위 팀은 `100 − (95 − d × 45)`, 한 팀 보기 `y = 94 − d × 86`. `fromTop`은 d를 [-0.02, 1.05](한 팀 보기는 1.02)로 자른다.

- [ ] **Step 1: 실패하는 테스트**
  - `drawTeams`: 시드 고정 rand로 17명·3팀 → 6/6/5, 모든 id가 정확히 한 번. 2명·2팀 → 1/1.
  - `defaultSlots`: L=7, k=5에서 appearance 0 → 벤치 인덱스 [5,6], 1 → [3,4], 2 → [1,2], 3 → [6,0]. L=4, k=5 → 필드 4명, 프리셋 슬롯 0~3.
  - `reflowSlots`: 필드 7·벤치 0에서 5인 프리셋 → 필드 5, 벤치 2, 사라진 사람 없음. 필드 5·벤치 2에서 7인 프리셋 → 필드 7.
  - `copySlots`: 빈 from → null.
  - `swapSlots`: 필드↔벤치 교환 후 role이 뒤바뀐다.
  - `fromTop(toTop(0.4, 'top'), 'top') ≈ 0.4`.
- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `npm test`
- [ ] **Step 5: Commit** — `feat: team draw and default placement rules`

---

### Task 5: 경기 스키마와 경기 만들기 RPC

**Files:**
- Create: `supabase/migrations/20261209000002_games.sql`(이후 Task가 같은 파일에 RPC를 덧붙인다. 아직 푸시 전이므로 한 파일로 둔다), `supabase/tests/games.test.sql`, `e2e/helpers/game.ts`

**Interfaces:**
- Produces (테이블, 스펙 §8 기준):
  - `games`: `id`, `team_id`, `starts_at timestamptz`, `venue text(≤60)`, `sport`, `period_mode`, `format int`, `team_count int`, `quarter_minutes`, `rental_minutes`, `break_minutes`, `share_token text unique`(Plan 1 invite_token과 같은 방식), `share_closed bool default false`, `status text check in ('draft','published') default 'draft'`, `draft_rev int default 0`, `published_rev int default 0`, `published_snapshot jsonb`, `published_at`, `version int default 0`, `created_by`, `created_at`. CHECK: 포맷이 종목에 맞음, `team_count in (2,3)`, `period_mode = 'quarter' or (sport = 'soccer' and team_count = 2)`, 시간 범위(Task 3).
  - `sides(id, game_id, label check in ('A','B','C'), unique(game_id, label))`
  - `attendees(id, game_id, player_id null, temp_name null, name_snapshot not null ≤30, side_id null on delete set null, side_order int null, excluded_at null, created_at)`. CHECK: `player_id`와 `temp_name` 중 정확히 하나. `unique(game_id, player_id)`, `unique(game_id, name_snapshot)`. player는 같은 모임 선수여야 한다(트리거나 복합 FK).
  - `matches(id, game_id, order_index, home_side_id, away_side_id, draw_marked bool default false, version int default 0, unique(game_id, order_index) deferrable initially immediate)`
  - `placements(id, match_id on delete cascade, side_id, attendee_id on delete cascade, role check in ('field','bench'), position_label null ≤10, x real check 0~100, d real check -0.05~1.05, unique(match_id, attendee_id))`
  - RLS: 다섯 테이블 모두 `select`는 `is_team_member(그 경기의 team_id)`. **insert/update/delete 권한은 주지 않는다.**
  - `bump_game(p_game uuid)`(내부 전용, authenticated에도 execute 없음): `draft_rev = draft_rev + 1`.
  - `create_game(p_team uuid, p_starts_at timestamptz, p_venue text, p_sport text, p_period_mode text, p_format int, p_team_count int, p_qmin int, p_rental int, p_break int, p_pairs jsonb) returns uuid`: 멤버만. sides를 만들고, `p_pairs`(`[["A","B"],["B","C"],…]`)대로 matches를 만든다.
- Produces (E2E): `createTeamAs(who, name): Promise<string>`, `createGameAs(who, teamId, overrides?): Promise<string>`. 로그인 헬퍼와 같은 방식으로 seed 사용자 세션을 만들어 RPC를 부른다.

- [ ] **Step 1: 실패하는 pgTAP**
  - member가 `create_game` → sides 3개, matches n개, `order_index` 0..n−1.
  - 외부인 `create_game` → `not_member`.
  - 3팀 + half → CHECK 위반. 풋살 format 8 → 위반.
  - anon은 games/sides/attendees/matches/placements `select` 불가(권한 오류).
  - authenticated 직접 `insert into games` 불가.
- [ ] **Step 2: 실패 확인** — `npm run db:reset && npm run db:test`
- [ ] **Step 3: 구현** — 함수마다 `revoke ... from public, anon` + `grant ... to authenticated`(bump_game 제외).
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit** — `feat: games schema with member-only RLS and create_game`

---

### Task 6: 경기 만들기 화면과 모임 홈 경기 카드

**Files:**
- Create: `src/components/game/GameSetupForm.tsx`, `src/features/games/actions.ts`, `src/app/t/[teamId]/games/new/page.tsx`, `tests/unit/GameSetupForm.test.tsx`, `e2e/game-create.spec.ts`
- Modify: `src/app/t/[teamId]/page.tsx`

**Interfaces:**
- Consumes: Task 3 전부, Task 5 `create_game`, Task 1 `getMembership`
- Produces: `createGame(teamId, input: GameSetupInput): Promise<ActionResult<{ gameId: string }>>`. `GameSetupInput = { startsAt: string; venue: string; sport; periodMode; format; teamCount; qmin; rental; brk }`. 서버가 `recommendPeriods`로 n을 다시 계산하고 `pairingAt`으로 `p_pairs`를 만든다(클라이언트 값을 믿지 않는다).

- [ ] **Step 1: 실패하는 컴포넌트 테스트**
  - 축구로 바꾸면 경기 인원 선택지가 8·9·11, 기본 11, 쿼터 25분.
  - 3팀이면 [전반 / 후반]이 비활성이고 "세 팀은 번갈아 쉬어야 해서 쿼터로 진행해요."가 보인다.
  - 2팀 전반/후반이면 시간 라벨이 "하프당", 시간이 40분.
  - 스테퍼로 시간을 바꾸면 추천 상자 "6쿼터 · 15분씩", "실제 쓸 수 있는 시간 105분 중 90분 사용"이 바뀐다.
  - uneven이면 "⚠ 한 사이클(3쿼터)이 안 들어가서 팀별 출전 횟수가 달라요". 경고에 아이콘과 문구가 같이 있다(색만으로 구분하지 않음).
  - 팀별 출전 칩마다 팀 글자 배지가 있다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 화면: 프로토타입 `setup`. 헤더 "경기 만들기", 섹션 라벨 날짜·장소 / 종목 / 경기 인원 / 팀 수("3팀 · 한 팀 휴식") / 진행 방식(축구만) / 시간 / 추천. 하단 CTA "참석자 고르기".
  - 기본값: 모임의 `default_sport`, `home_venue`. 날짜는 오늘로부터 7일 뒤, 시간 19:00(Asia/Seoul). 날짜와 시간은 네이티브 `input type="date"`, `type="time"`(16px).
  - 성공하면 `/t/{teamId}/g/{gameId}/attend`로 이동한다.
  - 모임 홈: 경기가 없으면 빈 상태 카드 안에 [＋ 경기 만들기]. 있으면 가장 최근 `starts_at` 경기 카드를 보여준다: 날짜 "12월 13일 (토) 19:00", 구장, "풋살 5대5 · 3팀 · 6쿼터 · 참석 N명", 상태 칩(초안 / 게시됨, 글자로 구분). 카드를 누르면 추첨 전이면 참석자 화면, 추첨 후면 라인업 화면으로 간다. 그 아래에 [＋ 경기 만들기]. 지난 경기 설정 복사("다음 경기 만들기")는 Plan 4.
- [ ] **Step 4: E2E** — owner로 경기를 만들고 참석자 화면으로 이동, 홈에 경기 카드가 보인다.
- [ ] **Step 5: 검증** — `npm test && npm run test:e2e`
- [ ] **Step 6: Commit** — `feat: create game with period recommendation`

---

### Task 7: 참석자 고르기

**Files:**
- Create: `src/components/game/AttendancePicker.tsx`, `src/app/t/[teamId]/g/[gameId]/attend/page.tsx`, `tests/unit/AttendancePicker.test.tsx`, `e2e/game-attend.spec.ts`
- Modify: `supabase/migrations/20261209000002_games.sql`, `supabase/tests/games.test.sql`, `src/features/games/actions.ts`, `src/components/roster/PasteResolver.tsx`(모두 기존 팀원인 경우)

**Interfaces:**
- Consumes: `PasteResolver`(`matchRoster=true`), `parsePaste`
- Produces:
  - SQL: `add_attendees(p_game uuid, p_players uuid[], p_temps text[])` → 이미 있는 player는 무시. temp 이름은 NFC + trim, 1~30자이고 팀원 이름·참석자 이름과 겹치면 `duplicate_name`. `remove_attendee(p_attendee uuid)`, `rename_temp_attendee(p_attendee uuid, p_name text)`(임시 선수만). 셋 다 추첨 후(그 경기에 `side_id`가 있는 참석자가 있으면) `already_drawn`. 모두 `bump_game`.
  - TS: `addAttendees(gameId, playerIds, temps)`, `removeAttendee(attendeeId)`, `renameTemp(attendeeId, name)` → `ActionResult`.

- [ ] **Step 1: 실패하는 테스트**
  - pgTAP: 다른 모임 선수 id로 `add_attendees` → `invalid_player`. 중복 player 추가는 무시. 임시 이름이 팀원 이름과 같으면 `duplicate_name`. 추첨 뒤 add/remove/rename은 `already_drawn`. 외부인 `not_member`.
  - 컴포넌트: 카운터가 "18명 · 3팀이면 팀당 6명 · 벤치 1명"처럼 나오고, 부족하면 "5대5에 2명 부족"을 ⚠와 함께 보여준다. 2팀에서 3명이면 [팀 추첨하기]가 비활성.
  - 붙여넣기에서 모두 기존 팀원으로 확인되면 새 이름이 없어도 [N명 참석자로 추가]가 동작한다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 화면: 프로토타입 `attend`. 헤더 "참석자"와 오른쪽 날짜 "12/13 (토)". 탭 "명단 불러오기" / "붙여넣기".
  - 불러오기 탭: 보관 안 된 팀원 목록. 행마다 아바타, 이름, 주 포지션, 직전 경기에 참석했으면 "· 지난 경기 참석"(직전 경기 attendees.player_id로 판단, 스펙 §9.12). 체크하면 바로 저장(낙관적 갱신, 실패 시 되돌리고 토스트). 위에 [지난 참석자로] 칩. 체크 표시는 색 말고 ✓ 글자로도 보인다.
  - 붙여넣기 탭: 안내 "단톡방 투표 결과를 그대로 붙여넣으세요. 쉼표나 줄바꿈으로 나눠요." PasteResolver는 `matchRoster=true`. takenNames는 팀원 이름과 현재 참석자 이름. "맞아요"를 고른 항목은 player로, "다른 사람이에요" 또는 새 이름은 임시 선수로 추가한다. 토스트 "N명을 참석자로 추가했어요".
  - 임시 선수에는 [이름 수정]과 [빼기]를, 저장된 팀원에는 체크 해제만 둔다. 임시 선수 행에는 "임시" 칩.
  - 추첨 뒤 들어오면 목록을 읽기 전용으로 보여주고 "추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요"를 안내한다(되돌리기 버튼은 Task 8에서 붙인다).
  - 하단 CTA "팀 추첨하기" → `/draw`.
- [ ] **Step 4: E2E** — 팀원 3명을 체크하고 임시 선수 "용병1"을 붙여넣어 4명이 되고, 새로고침해도 유지된다.
- [ ] **Step 5: 검증** — `npm run db:test && npm test && npm run test:e2e`
- [ ] **Step 6: Commit** — `feat: pick attendees from roster or paste`

---

### Task 8: 팀 추첨(사다리)

**Files:**
- Create: `src/components/game/Ladder.tsx`, `src/components/game/DrawBoard.tsx`, `src/app/t/[teamId]/g/[gameId]/draw/page.tsx`, `tests/unit/DrawBoard.test.tsx`, `e2e/game-draw.spec.ts`
- Modify: migration, `games.test.sql`, `src/features/games/actions.ts`, `e2e/helpers/game.ts`(`drawGameAs`)

**Interfaces:**
- Consumes: Task 4 `drawTeams`, `swapAcross`, `defaultSlots`, Task 3 `PRESETS`
- Produces:
  - SQL: `apply_draw(p_game uuid, p_assign jsonb, p_slots jsonb)`. `p_assign` = `[{attendee_id, label, order}]`이고 경기의 모든 참석자를 정확히 한 번씩 담아야 한다(아니면 `invalid_draw`). `p_slots` = `[{match_id, attendee_id, role, pos, x, d}]`. 기존 placements를 지우고 넣는다. 한 트랜잭션, `bump_game`. `clear_draw(p_game uuid)`: side_id·side_order를 비우고 placements를 지운다.
  - TS: `commitDraw(gameId, teams: Record<TeamLabel, string[]>): Promise<ActionResult>`. 서버가 matches를 읽어 각 경기의 홈·원정 팀에 `defaultSlots(팀원, PRESETS[sport][format], 그 팀의 몇 번째 출전인지)`를 계산해 `apply_draw`에 넘긴다. `clearDraw(gameId)`.

- [ ] **Step 1: 실패하는 테스트**
  - pgTAP: 참석자 하나가 빠진 `p_assign`은 `invalid_draw`. 다른 경기의 match_id가 섞이면 `invalid_draw`. 성공하면 draft_rev가 1 늘어난다.
  - 컴포넌트: 이름 두 개를 차례로 누르면 팀이 바뀐다. 첫 번째로 누른 이름은 테두리와 "선택됨" 글자로 표시한다(색만으로 구분하지 않음). `prefers-reduced-motion`이면 애니메이션 클래스 없이 결과가 바로 보인다. 팀 카드마다 큰 팀 글자 배지와 "N명".
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 화면: 프로토타입 `draw`. 사다리 SVG(세로줄은 팀 색, 가로줄은 회색)를 `stroke-dashoffset`으로 그리고, 팀별 이름이 차례로 떨어진다. 전체 3초 이내.
  - 추첨은 화면에서 계산하고 보여준다. 이름 교환도 로컬이다. [라인업 짜기]를 누르면 `commitDraw` 후 `/lineup`으로 간다.
  - 이미 확정된 추첨이 있으면 그 결과를 애니메이션 없이 보여준다. 이때 [↻ 다시 추첨]과 교환은 먼저 확인 시트를 띄운다. "다시 추첨하면 모든 쿼터(N개)의 배치가 처음으로 돌아가요." [다시 추첨] / [취소].
  - 참석자 화면의 추첨 후 안내 옆에 [추첨 되돌리고 참석자 바꾸기]를 붙인다. 같은 확인 시트를 띄운 뒤 `clearDraw`를 실행하고 그 화면에 머문다(Modify: `attend/page.tsx`, `AttendancePicker.tsx`).
  - 안내 "이름 두 개를 차례로 누르면 서로 바꿀 수 있어요". 팀 인원이 경기 인원보다 많으면 팀 카드에 "벤치 n명 · 쿼터마다 돌아가며 쉬어요".
- [ ] **Step 4: E2E** — 4명 2팀 추첨 → 라인업 짜기 → DB에 sides 배정과 placements(경기 수 × 4행)가 있다. 다시 추첨 → 취소하면 배정이 그대로다(Review Focus 2).
- [ ] **Step 5: 검증**
- [ ] **Step 6: Commit** — `feat: ladder team draw with manual swaps`

---

### Task 9: 라인업 편집

**Files:**
- Create: `src/components/game/{Pitch,QuarterBar,PlayerActionSheet,PublishBar,SaveBadge}.tsx`, `src/app/t/[teamId]/g/[gameId]/lineup/page.tsx`, `tests/unit/Pitch.test.tsx`, `tests/unit/QuarterBar.test.tsx`, `e2e/game-lineup.spec.ts`
- Modify: migration, `games.test.sql`, `src/features/games/actions.ts`

**Interfaces:**
- Consumes: Task 4 `swapSlots`, `copySlots`, `defaultSlots`, `toTop`/`fromTop`, Task 3 `periodLabel`, `isBigFormat`, `pairingAt`
- Produces:
  - SQL: `save_slots(p_match uuid, p_slots jsonb)`: 받은 attendee들의 행만 upsert. attendee가 그 경기 참석자이고 해당 팀이어야 한다. `bump_game`. `add_match(p_game uuid, p_home text, p_away text, p_slots jsonb) returns uuid`: 맨 뒤 `order_index`에 추가.
  - TS: `saveSlots(matchId, slots)`, `addMatch(gameId)`(서버가 다음 대진과 기본 배치를 계산), `copyPrevious(matchId)`(서버가 각 팀의 이전 출전 경기에서 `copySlots`. 둘 다 없으면 `{ok:false, reason:'nothing_to_copy'}`).
  - `Pitch` props: `{ sport, view: "all" | TeamLabel, home: TeamLabel, away: TeamLabel, tokens: { attendeeId, name, label, role, pos, x, d }[], editable: boolean, onMove?(attendeeId, x, d), onTap?(attendeeId) }`. Plan 3 보기 화면이 `editable=false`로 재사용한다.
  - `SaveBadge` 상태: "저장 중…" / "저장됨" / "저장 실패 · 다시 시도"(아이콘과 글자로 구분, 누르면 마지막 실패 작업 재시도). IndexedDB 큐는 Plan 3.

- [ ] **Step 1: 실패하는 테스트**
  - Pitch: 5px 이하로 움직이면 탭(`onTap`), 그보다 크면 `onMove`가 `fromTop`으로 계산한 d와 함께 호출된다. 선수 원마다 팀 글자 배지와 포지션 글자가 있다. 벤치 선수는 경기장 아래 "벤치" 줄에 칩으로 나온다.
  - QuarterBar: 칩마다 "1Q"와 두 팀 배지, 선택된 칩에는 `aria-current`. 마지막에 "＋ 추가".
  - pgTAP: `save_slots`에 다른 팀 attendee가 섞이면 `invalid_slot`. `add_match`는 order_index가 끝에 붙는다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 화면: 프로토타입 `edit`. 헤더 "라인업" + 오른쪽 SaveBadge.
  - QuarterBar 아래에 대진 바(홈 팀 배지·이름 / "1Q · 15분" / 원정 팀), 경기장, 그 아래 [⧉ 이전 배치 복사]. 대진 순서 버튼은 Plan 3.
  - 9인 이상이면 [A팀만 / B팀만 / 전체] 세그먼트를 두고 기본은 홈 팀이다. 한 팀 보기는 반쪽 경기장, 전체 보기는 선수 원을 작게.
  - 경기장 그림: 풋살은 반원형 박스, 축구는 페널티 박스 + 골 에어리어(CSS 선).
  - 드래그는 포인터 이벤트 + `setPointerCapture`, 경기장 안으로 제한, `touch-action: none`. 놓으면 낙관적으로 갱신하고 `saveSlots`.
  - 탭 → PlayerActionSheet: 제목에 이름, 팀 배지, "A팀 · 1Q". 메뉴 [⇄ 선수 교체 · 같은 팀 선수나 벤치와 자리를 바꿔요], [◎ 이 쿼터 포지션 변경 · 프로필의 주 포지션은 그대로예요](half면 "이 하프"). 교체는 같은 팀 선수 그리드(벤치는 "벤치" 표시), 포지션은 종목별 `POSITIONS`. "이번 경기에서 제외"는 Plan 3.
  - 토스트: 교체 "김민수 ↔ 이준호", 포지션 "김민수 · 이번만 FW", 복사 "이전 배치를 복사했어요" / "복사할 이전 배치가 없어요", 추가 "7Q을 추가했어요".
  - PublishBar(하단 고정, 숫자 N = `draft_rev − published_rev`):
    - 게시 안 된 변경이 있을 때: "게시 안 된 변경 N개" + 작은 글씨 "참석자에게는 아직 이전 라인업이 보여요" + [게시하기]
    - 최신일 때: "✓ 최신 라인업이 게시됐어요" + [공유]
    - 한 번도 게시하지 않았을 때: "라인업을 다 짰으면 게시하세요" + [게시하기]
    - 게시는 Task 11에서 연결한다. 이 Task에서는 버튼과 문구만 만든다.
  - 서버에서 다시 읽은 상태로 화면을 맞춘다. 다른 멤버의 변경과는 마지막 저장이 이긴다(낙관적 잠금은 Plan 3).
- [ ] **Step 4: E2E** — 선수를 끌어 놓은 뒤 새로고침해도 위치가 유지된다. 교체 후 두 선수 위치가 바뀐다. 쿼터를 추가하면 칩이 늘어난다. 2Q에서 이전 배치 복사.
- [ ] **Step 5: 검증**
- [ ] **Step 6: Commit** — `feat: lineup editor with drag, swap, copy, and add quarter`

---

### Task 10: 경기 설정 바꾸기

**Files:**
- Create: `src/app/t/[teamId]/g/[gameId]/settings/page.tsx`, `e2e/game-settings.spec.ts`
- Modify: `GameSetupForm.tsx`(수정 모드), migration, `games.test.sql`, `src/features/games/actions.ts`, 라인업·참석자 화면 헤더(설정 진입 버튼 "⚙ 설정")

**Interfaces:**
- Consumes: Task 4 `reflowSlots`, Task 6 `GameSetupForm`
- Produces:
  - SQL: `update_game_settings(p_game uuid, p_fields jsonb, p_slots jsonb)`: 시간·장소·날짜·period_mode·format을 바꾸고, `p_slots`가 있으면 모든 경기의 placements를 그것으로 바꾼다. 추첨이 있는데 sport나 team_count가 바뀌면 `already_drawn`. 추첨 전 team_count 변경은 sides·matches를 새로 만든다(`p_pairs` 동봉). `bump_game`.
  - TS: `updateGameSettings(gameId, input: GameSetupInput): Promise<ActionResult>`. format이 바뀌면 서버가 경기마다 `reflowSlots`를 계산한다.

- [ ] **Step 1: 실패하는 pgTAP** — 추첨 뒤 sport 변경은 `already_drawn`. 시간 변경은 matches 수를 바꾸지 않는다(스펙 §9.4 "쿼터를 자동으로 지우지 않는다").
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 설정 화면은 GameSetupForm 재사용, 헤더 "경기 설정", CTA "저장".
  - 추첨 뒤에는 종목·팀 수 세그먼트를 비활성하고 안내한다. "종목과 팀 수는 다시 추첨하면 바꿀 수 있어요".
  - 추천 상자는 "지금 N쿼터 · 추천 M쿼터"로 보여주고, 쿼터를 지우지 않는다.
- [ ] **Step 4: E2E** — 7대7 라인업에서 5대5로 바꾸면 각 팀 필드 5명 + 벤치 2명이 되고 참석자 수는 그대로다(Review Focus 3).
- [ ] **Step 5: 검증**
- [ ] **Step 6: Commit** — `feat: edit game settings without losing the draw`

---

### Task 11: 게시 · 공유 · 최소 보기 화면

**Files:**
- Create: `src/app/t/[teamId]/g/[gameId]/share/page.tsx`, `src/app/s/[token]/page.tsx`, `e2e/game-publish.spec.ts`
- Modify: migration, `games.test.sql`, `src/features/games/actions.ts`, `PublishBar.tsx`, `src/proxy.ts`(`/s/*`는 로그인 없이 통과하는지 확인만)

**Interfaces:**
- Consumes: Task 9 `Pitch`(`editable=false`), `QuarterBar`, `LinkShareSheet`, `InviteCopyRow`
- Produces:
  - SQL: `publish_game(p_game uuid) returns timestamptz`: 멤버만. 테이블에서 공개 필드만 골라 `published_snapshot`을 만들고 `published_rev = draft_rev`, `status = 'published'`, `published_at = now()`로 둔다.
  - 스냅샷 모양(Plan 3 계약):
    ```json
    {"game":{"starts_at","venue","sport","period_mode","format","team_count","quarter_minutes"},
     "attendees":[{"key","name","side"}],
     "matches":[{"order","home","away","slots":[{"key","role","pos","x","d"}]}]}
    ```
    `key`는 경기 안에서만 쓰는 불투명 문자열(attendee id를 그대로 쓰지 않는다. 예: `side_order`와 label로 만든 `"A3"`).
  - `get_shared_game(p_token text) returns jsonb`: **anon과 authenticated 모두 실행 가능.** 링크가 닫혔으면 `{"closed": true}`, 게시 전이면 `{"unpublished": true}`, 그 밖이면 `{"team_name", "published_at", "snapshot"}`.
  - TS: `publishGame(gameId): Promise<ActionResult<{ publishedAt: string }>>`

- [ ] **Step 1: 실패하는 pgTAP**
  - 스냅샷 JSON 텍스트에 `player_id`, `photo`, `memo`, `phone`, attendee uuid, user uuid 문자열이 없다(Review Focus 5).
  - anon이 `get_shared_game`을 호출할 수 있고, `games`는 여전히 select할 수 없다.
  - 게시 후 `draft_rev = published_rev`. 다시 편집하면 차이가 1이 된다.
  - 외부인 `publish_game` → `not_member`.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - PublishBar [게시하기] → `publishGame` → 토스트 "게시했어요 · 같은 링크에 바로 반영돼요" → `/share`.
  - 공유 화면: 프로토타입 `share`.
    - 제목 "라인업을 게시했어요", 설명 "다시 고치고 게시해도 링크는 그대로예요."
    - 보기 링크 카드(라벨 "보기 링크 · 단톡방에 올리기"): 주소, 칩 "누구나 · 로그인 없음", 버튼 [링크 복사](LinkShareSheet).
    - 초대 링크 카드(라벨 "초대 링크 · 수정 권한 주기"): "이 링크로 가입하면 라인업 수정, 대진 변경, 득점 기록을 할 수 있어요. 운영을 도와줄 사람에게만 보내세요." + InviteCopyRow.
    - 하단 [참석자 화면으로 보기 →]는 `/s/{token}`을 새 탭으로 연다.
    - 카카오톡 SDK 공유는 넣지 않는다(새 스크립트·키 필요). LinkShareSheet의 `navigator.share`로 대신한다.
    - "이미 보고 있는 사람 화면도 자동으로 바뀌어요" 문구는 실시간 반영이 생기는 Plan 3에서 넣는다.
  - `/s/[token]` 최소판(로그인 불필요):
    - 모임 이름, 날짜 "12월 13일 (토) 19:00", "구장 · 풋살 5대5 · 3팀"
    - QuarterBar(추가 버튼 없음) + 대진 바 + 읽기 전용 Pitch + 벤치 줄
    - 닫힘은 "운영자가 공유를 종료했어요", 게시 전은 "아직 게시된 라인업이 없어요"
    - 맨 아래 "광고 없음"
    - "나는 누구?", 실시간 배너, OG 미리보기는 Plan 3.
- [ ] **Step 4: E2E** — 라인업 게시 → 공유 화면 → 로그인하지 않은 새 브라우저 컨텍스트로 `/s/{token}`을 열면 선수 이름이 보인다. 그 뒤 편집하면 PublishBar가 "게시 안 된 변경 1개"가 되고, 보기 화면은 게시 전 배치 그대로다.
- [ ] **Step 5: 전체 검증** — `npm run lint && npm run build && npm test && npm run db:test && npm run test:e2e`를 두 번 연속(두 번째는 `db:reset` 없이).
- [ ] **Step 6: Commit** — `feat: publish lineup snapshot and share view link`

---

## 이 계획에서 하지 않는 것 (Plan 3·4로)

- Plan 3: "나는 누구?", 실시간 반영 배너, OG 미리보기, 대진 순서 드래그, 추첨 후 선수 제외·빈자리 채우기, IndexedDB 저장 큐, `version` 낙관적 잠금, 링크 닫기 UI, 수정 이력(audit_log) 표시, Plan 1 후속의 JoinGate 재시도와 사진 고아 파일 정리.
- Plan 4: 득점·결과, 다음 경기 만들기(설정·참석자 복사), 로그인 없이 짜보기, 지표 이벤트, 랜딩 개선, KakaoButton 대기 상태, `resizeToJpeg` 폴백.
