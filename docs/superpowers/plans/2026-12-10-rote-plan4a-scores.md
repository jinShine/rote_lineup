# 4-A · 득점 기록 · 결과 · 다음 경기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 한 주 운영을 끝까지 잇는다. 현장에서 멤버가 골을 기록하고(끊긴 연결에서도), 결과 화면에서 순위·요약을 단톡방에 올리며, 보기 링크에 점수가 게시 없이 바로 뜨고, 지난 설정 그대로 다음 경기를 만든다.

**Architecture:** 골 한 건 = `goals` 한 행(덧붙이기만, 무효는 `voided_at`). 점수·순위·요약은 `src/lib/game/score.ts` 순수 함수가 골 행에서 계산한다. 쓰기는 security definer RPC(`add_goal`·`void_goal`·`mark_draw`), 오프라인 골 추가는 기존 IndexedDB 큐 모듈에 골 전용 큐를 더해 `client_op_id`로 한 번만 저장한다. 보기 링크는 게시 스냅샷이 아니라 공개 RPC `get_shared_goals`로 점수를 읽고, 같은 broadcast 채널 `game:{share_token}`의 `"scored"` 신호로 다시 읽는다.

**Tech Stack:** Next.js 16.5 (App Router, cacheComponents/Activity), Supabase (Postgres, pgTAP, Realtime broadcast), Vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-10-rote-plan4a-scores-design.md (권위) + docs/superpowers/specs/2026-12-07-rote-mvp-design.md §9.6–§9.10. 화면: docs/superpowers/specs/prototype/flow-prototype-v3.html `SCREENS.goal`, `scorerSheet`, `SCREENS.result`.

## Global Constraints

- 새 npm 패키지 금지. 코드·커밋 영어, 주석 한국어.
- 새 마이그레이션은 `supabase/migrations/20261210000004_scores.sql` 하나(Task마다 이어 붙인다). 기존 마이그레이션은 고치지 않는다. 함수 갱신은 **가장 최신 본문**에서 `create or replace`(apply_draw → `20261210000003_polish2.sql`, clear_draw·publish_game·get_shared_game·bump_game → `20261210000002_plan3.sql`의 마지막 정의). 시그니처가 바뀌면 옛 함수를 drop하고 다시 revoke/grant.
- 모든 쓰기 RPC: `security definer`, `set search_path = public`, `lock_game_for_member`, 경기 간 id 검증, `revoke execute … from public, anon`, `grant … to authenticated`, 거부 사유마다 pgTAP 단언. 리비전 올리기는 아래 한 가지 예외를 빼고 `bump_game`.
- **예외(설계 충돌 해소):** 골 RPC(`add_goal`·`void_goal`·`mark_draw`)는 `bump_game` 대신 새 내부 헬퍼 `bump_score(p_game)`을 부른다. `bump_game`은 `draft_rev`를 올리고 게시 바가 `draft_rev − published_rev`를 "게시 안 된 변경"으로 세므로, 골마다 [게시]를 눌러야 하는 것처럼 보인다(설계 반목표 "게시를 눌러야 하면 실패"). `bump_score`는 `games.score_rev + 1`과 `last_editor_name`만 바꾼다. 골을 지우는 라인업 쓰기(apply_draw·clear_draw)는 `bump_game`과 `bump_score`를 둘 다 부른다.
- anon에는 새 공개 읽기 RPC `get_shared_goals(text)`만 grant. `goals` 테이블은 anon 권한 없음, authenticated는 RLS(`is_game_member`)로 select만.
- 터치 44px 이상, 입력 16px. 색만으로 팀·상태를 구분하지 않는다(사용자 색약): 팀은 항상 `TeamBadge` + "A팀" 글자, 상태는 "무효"·"전송 대기"·"중복일 수 있어요"·"기록 있음" 같은 글자.
- Activity로 보존되는 화면(득점·결과·참석자·라인업·새 경기)은 `useServerRev`로 다시 맞춘다. 득점 화면의 리비전은 `draft_rev + score_rev`.
- 골 추가는 오프라인 큐(`src/lib/offline/*`) + `client_op_id`. 무효·복구·무승부 표시는 큐에 넣지 않고 오프라인이면 기존 문구 "연결이 끊겼어요. 다시 연결되면 해주세요".
- 새 사유 코드는 `src/lib/reason-copy.ts`에 문구와 함께 넣고 `tests/unit/reason-copy.test.ts`가 전부 매핑을 확인한다.
- 라우팅·캐시 API를 만질 때 `node_modules/next/dist/docs/app/api-reference/file-conventions/page.md`, `.../functions/connection.md`, `node_modules/next/dist/docs/app/guides/migrating-to-cache-components.md`를 먼저 읽는다(AGENTS.md). 새 페이지는 기존 페이지 모양(`Suspense` + `connection()` + `getMembership`)을 따른다.
- E2E: 테스트마다 자기 팀을 만든다(`createTeamAs`), `db:reset` 없이 두 번 연속 통과.
- 문구는 설계·이 계획에 적힌 그대로. 전체 검증: `npm run db:reset && npm run db:test && npm run lint && npm run build && npm test && npm run test:e2e`.

## Review Focus

1. 같은 골이 두 번 저장되지 않는다 — 재전송·응답 유실 뒤 재시도·오프라인 재연결 모두 같은 `client_op_id` → 행 하나 (Task 1 pgTAP `add_goal idempotent`, Task 3 unit `GoalQueue resends same id after network failure`, Task 4 e2e offline).
2. 득점이 없는 쿼터는 0:0 무승부가 아니라 "기록 없음"이고 순위표에서 빠진다; 무효 골만 남은 쿼터도 "기록 없음" (Task 2 unit `matchScore returns null when all goals voided`).
3. 보기 링크를 열어 둔 채 멤버가 골을 기록 → 게시 없이 점수가 바뀌고 게시 바 N은 그대로 (Task 1 pgTAP `add_goal leaves draft_rev`, Task 6 e2e).
4. 다시 추첨·추첨 되돌리기·쿼터 삭제 뒤 남은 골이 다른 팀 선수를 가리키지 않는다(골이 함께 지워지고, 그 전에 개수를 경고) (Task 9 pgTAP + e2e).
5. 게스트·보관된 팀원·제외된 참석자가 다음 경기 미리 체크에 들어가지 않는다 (Task 8 e2e `prefill skips guest, archived, excluded`).

---

### Task 1: goals 스키마와 쓰기 RPC

**Files:**
- Create: `supabase/migrations/20261210000004_scores.sql`
- Modify: `src/lib/reason-copy.ts`
- Test: `supabase/tests/scores.test.sql`(create), `tests/unit/reason-copy.test.ts`

**Interfaces:**
- Produces (SQL):
  - `games.score_rev int not null default 0`.
  - 테이블 `goals(id uuid pk default gen_random_uuid(), game_id uuid not null → games on delete cascade, match_id uuid not null → matches on delete cascade, side_id uuid not null → sides on delete cascade, scorer_attendee_id uuid → attendees on delete set null, scorer_name_snapshot text, recorded_by uuid not null, recorded_by_name text, maybe_duplicate boolean not null default false, created_at timestamptz not null default now(), voided_at timestamptz, voided_by_name text, client_op_id uuid not null unique)`, 인덱스 `(match_id, side_id, created_at)`, `(game_id)`. RLS on, 정책 `goals_select using (public.is_game_member(game_id))`, `revoke all … from public, anon, authenticated; grant select … to authenticated`.
  - `bump_score(p_game uuid) returns void` — 내부(authenticated에서도 revoke). `score_rev + 1`, `last_editor_name`은 `bump_game`과 같은 식.
  - `add_goal(p_match uuid, p_side uuid, p_scorer uuid, p_client_op_id uuid) returns uuid`.
  - `void_goal(p_goal uuid, p_void boolean) returns void` — true면 `voided_at = now()`, `voided_by_name` = 호출자 표시 이름; false면 둘 다 null. 이미 그 상태면 아무것도 안 하고 성공.
  - `mark_draw(p_match uuid, p_on boolean) returns void` — p_on이고 그 쿼터에 유효한 골이 있으면 `has_goals`.
- Produces (TS): `reason-copy` 새 코드 `invalid_side` → "팀이 바뀌었어요. 새로고침 후 다시 기록해주세요", `invalid_scorer` → "선수 명단이 바뀌었어요. 다시 골라주세요", `has_goals` → "득점 기록이 있어 무승부로 표시할 수 없어요".

`add_goal` 순서(경기 잠금 → 멱등 → 검증 → 쓰기):
1. `auth.uid()` null → `not_authenticated`. match 없으면 `not_found`. `lock_game_for_member(v_game)`.
2. `client_op_id`가 이미 있으면: 그 행의 match_id = p_match면 그 id를 돌려준다(아무것도 안 함), 아니면 `invalid_input`.
3. `not public.is_game_drawn(v_game)` → `not_drawn`.
4. p_side ∉ {그 match의 home_side_id, away_side_id} → `invalid_side`(다른 경기 side 포함).
5. p_scorer가 null이 아니고 `attendees`에서 `id = p_scorer and game_id = v_game and side_id = p_side`가 아니면 `invalid_scorer`(제외자 `excluded_at`은 허용).
6. 중복 표시 계산(아래), insert(`scorer_name_snapshot` = 참석자 `name_snapshot`, `recorded_by_name` = team_members.display_name), `update matches set draw_marked = false where id = p_match`, `bump_score(v_game)`. match `version`은 건드리지 않는다.

```sql
-- 30초 중복 규칙: 같은 쿼터·같은 팀의 유효한 골이 30초 안에 "다른 기록자"로 이미 있으면 표시
v_dup := exists (
  select 1 from public.goals g
   where g.match_id = p_match and g.side_id = p_side and g.voided_at is null
     and g.recorded_by <> auth.uid()
     and g.created_at > now() - interval '30 seconds'
);
```

- [ ] **Step 1: 실패하는 pgTAP 작성** — `supabase/tests/scores.test.sql`(client_ops.test.sql처럼 owner·member·outsider, 2팀 2쿼터 추첨된 경기 G와 다른 경기 G2). 단언:
  - `add_goal inserts one row with scorer snapshot and recorder name` (`scorer_name_snapshot = '갑'`, `recorded_by_name = '박서진'`)
  - `add_goal idempotent`: 같은 op id 두 번 → 같은 id, `count(*) = 1`
  - `add_goal rejects op id reused on another match` → `throws_ok(..., 'invalid_input')`
  - 거부: `not_authenticated`(claims 없음), `not_found`(없는 match), `not_member`(outsider), `not_drawn`(추첨 전 경기), `invalid_side`(G2의 side), `invalid_scorer`(다른 팀 참석자, G2 참석자), anon `42501`
  - `add_goal allows excluded scorer`
  - `add_goal unknown scorer` (p_scorer null → scorer 칼럼 null)
  - 중복: member가 20초 전 골을 owner가 넣으면 `maybe_duplicate = true`; 40초 전이면 false; 같은 기록자면 false; 무효 골이면 false (사전 행은 postgres로 `created_at = now() - interval '20 seconds'` 삽입)
  - `add_goal clears draw_marked`, `add_goal bumps score_rev`, `add_goal leaves draft_rev and match version`
  - `void_goal`: 무효 → `voided_at is not null`·`voided_by_name = '박서진'`, 복구 → null; 거부 `not_found`, `not_member`, `not_authenticated`, anon `42501`
  - `mark_draw`: on/off, 유효한 골 있으면 `has_goals`, 무효 골만 있으면 허용; 거부 `not_found`, `not_member`
  - `goals readable by member, not by outsider` (RLS)
- [ ] **Step 2:** `npm run db:reset && npm run db:test` → FAIL(`function add_goal does not exist`).
- [ ] **Step 3:** 위 Interfaces대로 마이그레이션 작성. reason-copy 세 코드 추가, `tests/unit/reason-copy.test.ts`에 `expect(reasonCopy("has_goals")).toBe("득점 기록이 있어 무승부로 표시할 수 없어요")` 등 세 줄.
- [ ] **Step 4:** `npm run db:reset && npm run db:test && npx vitest run tests/unit/reason-copy.test.ts` → 모두 PASS(`All tests successful`).
- [ ] **Step 5:** Commit `feat: goals table and scoring RPCs`

### Task 2: 점수·순위·요약 순수 함수

**Files:**
- Create: `src/lib/game/score.ts`
- Test: `tests/unit/score.test.ts`

**Interfaces:**
- Consumes: `periodLabel(mode, i, total)`(`src/lib/game/periods.ts`), `formatGameDateShort(iso)`, `seoulDatePlus`, `seoulDateTime`, `toSeoulIso`(`src/lib/game/datetime.ts`), `TeamLabel`.
- Produces:
  ```ts
  export type ScoreGoal = { side: TeamLabel; scorerName: string | null; voided: boolean };
  export type ScoredMatch = { home: TeamLabel; away: TeamLabel; drawMarked: boolean; goals: ScoreGoal[] };
  export type MatchScore = { home: number; away: number };
  export type StandingRow = { team: TeamLabel; w: number; d: number; l: number; gf: number; ga: number; gd: number; pts: number };
  export function matchScore(m: ScoredMatch): MatchScore | null;            // 유효 골 0개이고 drawMarked도 아니면 null(기록 없음)
  export function standings(teams: TeamLabel[], matches: ScoredMatch[]): StandingRow[];
  export function topScorers(goals: ScoreGoal[], limit: number): { name: string; goals: number }[];
  export function scoreLine(label: string, m: ScoredMatch): string;          // "1Q A팀 2 : 1 B팀" | "1Q A팀 vs B팀 · 기록 없음"
  export function chipScore(m: ScoredMatch): string | null;                 // "2:1" | null
  export function resultOneLiner(teams: TeamLabel[], matches: ScoredMatch[]): string; // "A팀 1위 · 2승 1무" | "기록 없음"
  export function summaryText(input: { teamName: string; startsAt: string; periodMode: PeriodMode; teams: TeamLabel[]; matches: ScoredMatch[]; shareUrl: string | null }): string;
  export function ago(iso: string, now: Date): string;                      // "방금" | "{n}분 전" | "{n}시간 전"
  export function nextGameStart(fromIso: string, now?: Date): { date: string; time: string };
  ```
- 규칙:
  - 순위 정렬: 승점(승 3, 무 1) 내림차순 → 득실(gd) 내림차순 → 다득점(gf) 내림차순 → 팀 글자 오름차순. 기록 없는 쿼터는 승·무·패·득실 어디에도 넣지 않는다. 모든 `teams`가 0으로라도 행을 가진다.
  - `topScorers`: 무효 아님 + 득점자 있음만, 골 수 내림차순 → 이름 `localeCompare(…, "ko")`.
  - `resultOneLiner`: 1위 팀 "{X}팀 1위 · " + 0이 아닌 항목만 "{w}승 {d}무 {l}패" 순서로 공백 연결. 기록된 쿼터가 없으면 "기록 없음".
  - `ago`: 60초 미만 "방금", 60분 미만 "{분}분 전", 그 외 "{시간}시간 전".
  - `nextGameStart`: 서울 기준 날짜 +7일, 시각 그대로. 그 날짜가 오늘(서울)보다 앞이면 오늘 이상이 될 때까지 7일씩 더한다.
  - `summaryText` 형식(줄 단위). 기록된 쿼터가 하나도 없으면 🏆 줄을 뺀다, 득점자가 없으면 ⚽ 득점 줄을 뺀다(득점은 상위 3명), `shareUrl`이 null이면 마지막 빈 줄과 "자세히 보기" 줄을 뺀다:
    ```
    ⚽ {teamName} · {formatGameDateShort(startsAt)}

    {scoreLine(periodLabel(i), m)} …(쿼터마다 한 줄)

    🏆 1위 A팀 2승 0무 1패 / 2위 B팀 1승 0무 2패
    ⚽ 득점 서동현 2, 김민수 1

    자세히 보기 {shareUrl}
    ```

- [ ] **Step 1: 실패하는 테스트** `tests/unit/score.test.ts`:
  - `matchScore returns null when no goals and not draw-marked`; `matchScore returns null when all goals voided`; `matchScore 0:0 when draw-marked` → `{ home: 0, away: 0 }`
  - `standings orders by points then goal difference`: A 2승 1패 gd +1, B 2승 1패 gd +3 → `["B","A",…]`; `standings ignores unrecorded quarters`(기록 없음 쿼터만 있는 팀 → w=d=l=0)
  - `scoreLine` → `"1Q A팀 2 : 1 B팀"`, `"1Q A팀 vs B팀 · 기록 없음"`; 하프 2개 → `"전반 A팀 1 : 0 B팀"`, `"후반 …"`
  - `chipScore` → `"2:1"` / `null`
  - `resultOneLiner` → `"A팀 1위 · 2승 1무"`, 기록 없으면 `"기록 없음"`
  - `summaryText matches prototype format`: 팀 "FC 수요일", `startsAt: "2026-12-12T19:00:00+09:00"`(토) → 첫 줄 `"⚽ FC 수요일 · 12/12 (토)"`, 마지막 줄 `"자세히 보기 https://rote.app/s/tok"`; `summaryText omits link line when shareUrl null`; `summaryText omits trophy line when nothing recorded`
  - `ago` → 30초 `"방금"`, 5분 `"5분 전"`
  - `nextGameStart adds 7 days keeping time` (`"2026-12-05T19:30:00+09:00"`, now 2026-12-06 → `{ date: "2026-12-12", time: "19:30" }`); `nextGameStart rolls forward past dates` (3주 전 경기 → 오늘 이상 같은 요일)
- [ ] **Step 2:** `npx vitest run tests/unit/score.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3:** `src/lib/game/score.ts` 구현.
- [ ] **Step 4:** 같은 명령 → PASS.
- [ ] **Step 5:** Commit `feat: pure score, standings and summary helpers`

### Task 3: 골 서버 action, "scored" 신호, 오프라인 골 큐

**Files:**
- Create: `src/features/games/score-actions.ts`, `src/lib/offline/goalQueue.ts`
- Modify: `src/lib/offline/queue.ts`(IndexedDB 저장소를 store 이름으로 일반화), `src/lib/realtime.ts`
- Test: `tests/unit/goal-queue.test.ts`(create), `tests/unit/offline-queue.test.ts`(회귀만)

**Interfaces:**
- Consumes: Task 1 RPC, `rpcReason`, `ActionResult`, `UUID_RE`, `gameChannelName`, `newClientOpId`.
- Produces:
  - `src/lib/realtime.ts`: `export const SCORED_EVENT = "scored"`; `broadcastScored(client: SupabaseClient, shareToken: string): Promise<void>`(payload `{}`, `httpSend`, 3초 timeout, 채널 제거); `subscribeScored(client, shareToken, handlers: { onSignal: () => void; onSubscribed: () => void }): () => void`.
  - `src/features/games/score-actions.ts`("use server"): 
    - `addGoal(input: { matchId: string; sideId: string; scorerId: string | null; clientOpId: string }): Promise<ActionResult<{ goalId: string }>>`
    - `voidGoal(goalId: string, voided: boolean): Promise<ActionResult>`
    - `markDraw(matchId: string, on: boolean): Promise<ActionResult>`
    - 셋 다 입력 uuid 검사(`invalid_input`) → RPC → 성공 시 `games.share_token`을 읽어 `broadcastScored`(실패는 `console.error`만, 결과는 성공). 링크가 닫혀 있어도 보낸다(받는 쪽이 closed를 그린다).
  - `src/lib/offline/queue.ts`: `QueueStore<T = QueuedSave>` 제네릭; `idbStore`가 store 이름을 받는다; DB 버전 2, `onupgradeneeded`가 없는 store(`saves`, `goals`)만 만든다. `openQueueStore()` 동작 그대로. `openGoalStore(): QueueStore<QueuedGoal>` 추가, `resetQueueStoreForTests`가 둘 다 비운다.
  - `src/lib/offline/goalQueue.ts`:
    ```ts
    export type QueuedGoal = { clientOpId: string; gameId: string; matchId: string; sideId: string; scorerId: string | null; scorerName: string | null; createdAt: number; sent: boolean };
    export type GoalSettled = { kind: "saved"; op: QueuedGoal; goalId: string } | { kind: "rejected"; op: QueuedGoal; reason: string };
    export class GoalQueue {
      constructor(o: { gameId: string; store: QueueStore<QueuedGoal>; send: (op: QueuedGoal) => Promise<ActionResult<{ goalId: string }>>; isOnline: () => boolean; onSettled: (s: GoalSettled) => void; onChange?: () => void; newId?: () => string; now?: () => number });
      get size(): number; get failedCount(): number; get flushing(): boolean;
      list(): readonly QueuedGoal[];
      add(g: Omit<QueuedGoal, "clientOpId" | "gameId" | "createdAt" | "sent">): QueuedGoal;
      restore(): Promise<QueuedGoal[]>;
      flush(): Promise<void>;
    }
    ```
    FIFO, 합치기 없음(골은 매번 새 행), 보내기 전에 `sent = true` 저장, `send`가 던지면(네트워크) 남기고 멈춤, `unknown` 거부는 남김, 그 밖의 거부는 빼고 `onSettled(rejected)`. 같은 op는 언제나 같은 `clientOpId`로 다시 보낸다.

- [ ] **Step 1: 실패하는 테스트** `tests/unit/goal-queue.test.ts`(`memoryStore` 사용):
  - `GoalQueue sends FIFO one at a time`(send 호출 순서 = add 순서)
  - `GoalQueue resends same id after network failure`(첫 send throw → `size === 1`, `failedCount === 1`; flush 다시 → 두 번째 호출의 `clientOpId`가 첫 번째와 같음)
  - `GoalQueue keeps ops while offline`(isOnline false → send 0회, `size === 1`)
  - `GoalQueue drops rejected op and reports reason`(`{ ok:false, reason:"invalid_scorer" }` → `onSettled({kind:"rejected", reason:"invalid_scorer"})`, size 0)
  - `GoalQueue restore loads stored ops before new ones`
  - `queue.ts saves store unaffected by goals store`(기존 `offline-queue.test.ts` 전부 PASS 유지)
- [ ] **Step 2:** `npx vitest run tests/unit/goal-queue.test.ts tests/unit/offline-queue.test.ts` → FAIL.
- [ ] **Step 3:** 구현. 서버 action은 Task 4 e2e가 덮는다.
- [ ] **Step 4:** 같은 명령 PASS, `npm run lint && npm run build` 통과.
- [ ] **Step 5:** Commit `feat: goal actions, scored signal and offline goal queue`

### Task 4: 득점 기록 화면 `/t/{teamId}/g/{gameId}/score`

**Files:**
- Create: `src/app/t/[teamId]/g/[gameId]/score/page.tsx`, `src/components/game/ScoreBoard.tsx`, `src/components/game/ScorerSheet.tsx`, `e2e/game-score.spec.ts`
- Modify: `src/components/game/QuarterBar.tsx`(점수 표시), `src/components/game/LineupEditor.tsx` + `src/app/t/[teamId]/g/[gameId]/lineup/page.tsx`([득점 기록 →] 링크), `e2e/helpers/game.ts`, `e2e/helpers/db.ts`
- Test: `tests/unit/ScoreBoard.test.tsx`(create), `tests/unit/QuarterBar.test.tsx`

**Interfaces:**
- Consumes: Task 2 `matchScore`, `chipScore`, `ago`; Task 3 `addGoal`/`voidGoal`/`markDraw`, `GoalQueue`, `openGoalStore`, `subscribeScored`; `SaveBadge`, `useServerRev`, `useToast`, `TeamBadge`, `Sheet`.
- Produces:
  - `QuarterBar` 새 prop `scores?: (string | null)[]` — 있으면 칩 라벨 뒤에 " 2:1" 글자.
  - 페이지가 읽는 것: games(`id, period_mode, draft_rev, score_rev, starts_at`), sides, matches(order_index 순, `draw_marked`), 추첨된 참석자(제외자 포함, `excluded_at`), placements(`match_id, attendee_id, role`), goals(`id, match_id, side_id, scorer_name_snapshot, recorded_by_name, maybe_duplicate, created_at, voided_at`, created_at 순). 추첨 전이면 라인업과 같은 방식으로 draw로 redirect.
  - `ScoreBoard` props: `{ gameId; teamId; periodMode; matches: { id; home: TeamLabel; away: TeamLabel; homeSideId; awaySideId; drawMarked: boolean }[]; players: { id; name; label: TeamLabel; excluded: boolean }[]; roles: Record<string /*matchId*/, Record<string /*attendeeId*/, "field" | "bench">>; goals: GoalView[]; serverRev: number /* draft_rev + score_rev */; shareToken: string; resultHref: string }`, `GoalView = { id; matchId; side: TeamLabel; scorerName: string | null; recordedByName: string | null; createdAt: string; voided: boolean; maybeDuplicate: boolean }`.
  - `ScorerSheet` props: `{ team: TeamLabel; field: {id;name}[]; bench: {id;name}[]; onPick: (scorer: {id;name} | null) => void; onClose }` — 제목 "{팀}팀 골 · 누가 넣었나요?", 그 쿼터 필드 선수 → 벤치 선수 → [모름]. 제외자는 목록에서 뺀다(서버는 허용하지만 새 골의 득점자로 고르지 않는다).
- 화면 동작(설계 §5.2 그대로):
  - 위 쿼터 칩(`scores`), `SaveBadge`, 큰 점수 `A팀 2 : 1 B팀`(팀 배지 + 글자), [＋ A 골 / 득점자 고르기] [＋ B 골 / 득점자 고르기](각 높이 ≥ 72px).
  - 골 추가는 항상 `GoalQueue.add` → `flush`. 목록은 서버 골 + 큐의 대기 골(맨 위, "전송 대기", [무효] 없음). 온라인 저장 성공 토스트 "{팀}팀 골 · {이름}"(득점자 모름이면 "{팀}팀 골"), 오프라인이면 "연결이 끊겨 기기에 보관했어요. 연결되면 다시 보내요". 다시 연결해 n건 보내면 "보관해 둔 {n}건을 저장했어요"(프로토타입).
  - 기록 줄: 팀 배지+글자, "득점자 모름" 또는 이름, "중복일 수 있어요"(무효 아닐 때), "{기록자}님 기록 · {ago}"(30초마다 갱신), 무효면 취소선 + "무효" 글자 + [복구], 아니면 [무효]. 비었으면 "아직 기록이 없어요".
  - 유효 골 0이고 표시 없음 → [0:0 무승부로 기록]; 표시됨 → "0:0 무승부로 기록됨" + [취소].
  - 성공한 쓰기 뒤 `router.refresh()`. `"scored"` 신호를 구독해 다른 멤버의 기록이 오면 `router.refresh()`(중복 표시가 양쪽에 보인다). `useServerRev(serverRev, resync)`로 서버 골·draw 상태를 다시 맞춘다(큐 대기 골은 큐에서 그리므로 사라지지 않는다).
  - 하단 CTA [결과 보기 →] → `resultHref`. 헤더 제목 "득점 기록", 뒤로 → 라인업.
  - 라인업 화면: 쿼터 작업 줄 아래 전폭 링크 [득점 기록 →](44px) → `/t/{teamId}/g/{gameId}/score`. LineupEditor에 `scoreHref: string` prop.
- e2e 헬퍼: `addGoalAs(who: Who, gameId: string, g: { order: number; side: TeamLabel; scorer: string | null; agoSeconds?: number }): Promise<string>`(RPC 호출, `agoSeconds`는 db 헬퍼로 created_at만 당긴다), `readGoals(gameId): Promise<{ order: number; side: string; scorer: string | null; voided: boolean; dup: boolean }[]>`.

- [ ] **Step 1: 실패하는 테스트**
  - `tests/unit/QuarterBar.test.tsx`: `shows score text on recorded chips` → `getByRole("button", { name: /1Q.*2:1/ })`.
  - `tests/unit/ScoreBoard.test.tsx`(action·큐 mock): `scorer sheet lists field players before bench and offers 모름`; `shows 전송 대기 and offline toast when offline` → 토스트 텍스트 `"연결이 끊겨 기기에 보관했어요. 연결되면 다시 보내요"`; `void row shows strike and 복구`(`getByText("무효")`, `getByRole("button", { name: "복구" })`); `duplicate tag only on live rows` → `"중복일 수 있어요"`; `draw button hidden once a goal exists`; `draw marked shows 0:0 무승부로 기록됨 with 취소`.
  - `e2e/game-score.spec.ts`(390×844, 10명 5v5, 추첨):
    - `라인업 [득점 기록 →] → A 골 기록 → 토스트·점수·칩·DB 한 건`: 토스트 `"A팀 골 · {이름}"`, 큰 점수 `1 : 0`, 칩 `1:0`, `readGoals` 길이 1.
    - `[무효] → 점수 0 : 0, "무효"; [복구] → 1 : 0`.
    - `끊긴 동안 골 → "전송 대기", 다시 연결 → DB에 한 번`: `context.setOffline(true)` → 토스트 문구 → `setOffline(false)` → `"보관해 둔 1건을 저장했어요"`, `readGoals` 길이 1(두 번 확인).
    - `두 멤버가 30초 안에 A 골 → 늦은 기록에 "중복일 수 있어요"`(owner·member 두 컨텍스트).
    - `[0:0 무승부로 기록] → "0:0 무승부로 기록됨" → [취소]`.
- [ ] **Step 2:** `npx vitest run tests/unit/QuarterBar.test.tsx tests/unit/ScoreBoard.test.tsx` → FAIL; `npx playwright test e2e/game-score.spec.ts` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 PASS, e2e는 두 번 연속 PASS.
- [ ] **Step 5:** Commit `feat: score recording screen with offline goals`

### Task 5: 결과 화면 `/t/{teamId}/g/{gameId}/result`

**Files:**
- Create: `src/app/t/[teamId]/g/[gameId]/result/page.tsx`, `src/components/game/ResultView.tsx`, `e2e/game-result.spec.ts`
- Modify: `src/components/share/LinkShareSheet.tsx`(`copyText`를 export만)
- Test: `tests/unit/ResultView.test.tsx`(create)

**Interfaces:**
- Consumes: Task 2 `standings`, `scoreLine`, `topScorers`, `summaryText`, `periodLabel`; `copyText(text, input)`.
- Produces:
  - 페이지: teams.name, games(`starts_at, period_mode, team_count, share_token, share_closed, draft_rev, score_rev`), sides, matches, goals(무효 포함) → `ScoredMatch[]`를 만들어 `ResultView`에 넘긴다.
  - `ResultView` props: `{ teamId; gameId; teamName; startsAt; periodMode; teams: TeamLabel[]; matches: ScoredMatch[]; shareToken: string | null /* 닫혔으면 null */; serverRev: number }`. 보기 링크 URL은 브라우저 origin + `/s/{token}`(`useSyncExternalStore`, ViewLinkCard와 같은 방식).
- 화면: 헤더 "오늘 결과"(뒤로 → 득점 화면). 순위표 열 팀·승·무·패·득실(득실은 양수면 "+"), 1위 행에 🏆(기록된 쿼터가 있을 때만). 쿼터별 줄(`scoreLine`). 득점 순위(무효 아님 + 득점자 있음, 전부). "단톡방에 올릴 요약" 아래 `summaryText` 미리보기. [텍스트 복사] → 성공 토스트 "요약을 복사했어요". [공유] → `navigator.share({ text })`; `navigator.share`가 없으면 버튼을 그리지 않는다(마운트 뒤 판정, 서버 렌더는 숨김). 하단 CTA [＋ 다음 경기 만들기] → `/t/{teamId}/games/new?from={gameId}`.

- [ ] **Step 1: 실패하는 테스트**
  - `tests/unit/ResultView.test.tsx`: `trophy on first row only`; `goal difference shows plus sign`(`"+2"`); `share button hidden without navigator.share`; `copy shows 요약을 복사했어요`; `summary omits 자세히 보기 when link closed`.
  - `e2e/game-result.spec.ts`(클립보드 권한 grant): `addGoalAs`로 1Q A 2골(서동현 2), B 1골, 2Q 기록 없음 → 결과 화면 `"1Q A팀 2 : 1 B팀"`, `"2Q A팀 vs B팀 · 기록 없음"`, [텍스트 복사] 후 `navigator.clipboard.readText()`가 `"⚽ 득점 서동현 2"`와 `"자세히 보기 "`+`/s/{token}`을 포함; `setShareClosed(gameId, true)` 뒤 다시 열면 "자세히 보기" 없음; [＋ 다음 경기 만들기] → URL `/games/new?from=`.
- [ ] **Step 2:** `npx vitest run tests/unit/ResultView.test.tsx` → FAIL; `npx playwright test e2e/game-result.spec.ts` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 PASS(e2e 두 번).
- [ ] **Step 5:** Commit `feat: result screen with standings and chat summary`

### Task 6: 보기 링크 실시간 점수

**Files:**
- Modify: `supabase/migrations/20261210000004_scores.sql`(append), `src/app/s/[token]/page.tsx`, `src/components/share/SharedGameView.tsx`, `src/components/share/SharedLineup.tsx`, `src/lib/game/snapshot.ts`
- Create: `src/lib/game/sharedGoals.ts`, `supabase/tests/scores_shared.test.sql`
- Test: `tests/unit/SharedGameView.live.test.tsx`, `tests/unit/SharedLineup.test.tsx`, `e2e/game-viewer.spec.ts`(추가)

**Interfaces:**
- Produces (SQL):
  - `match_key(p_match uuid) returns text` — `left(md5('rote-match:' || p_match::text), 10)`, immutable, 내부(revoke from public, anon, authenticated).
  - `publish_game(p_game uuid)` `create or replace`(plan3 마지막 본문) — 스냅샷 matches 원소에 `'key', public.match_key(m.id)` 추가. 그 밖은 그대로.
  - `get_shared_goals(p_token text) returns jsonb` — stable, security definer. 없는 토큰 → null; 닫힘 → `{"closed": true}`; 그 외 `{"matches": [{ "key", "home": int, "away": int, "draw_marked": bool, "scorers": [{ "side": "A", "name": "서동현" }] }]}`(경기의 모든 쿼터, 점수는 유효 골 수, scorers는 무효 아님 + 득점자 있음, created_at 순). uuid·기록자 이름은 담지 않는다. `grant execute … to anon, authenticated`.
- Produces (TS):
  - `snapshot.ts`: matches 원소에 `key?: string`(옛 스냅샷엔 없음).
  - `sharedGoals.ts`: `type SharedGoals = Record<string /*key*/, { home: number; away: number; drawMarked: boolean; scorers: { side: TeamLabel; name: string }[] }>`; `parseSharedGoals(raw: unknown): SharedGoals | null`; `toScoredMatches(snapshot: SharedSnapshot, goals: SharedGoals): ScoredMatch[]`(key 없는 스냅샷 쿼터 → 기록 없음); `changedKeys(prev: SharedGoals, next: SharedGoals): string[]`.
  - `SharedGameView`: 초기 goals를 페이지가 서버에서 `get_shared_goals`로 읽어 넘긴다(`loadShared`처럼 React `cache`). `subscribeScored`로 신호를 받으면 `get_shared_goals`만 다시 읽는다(1초 간격 제한, 탭 복귀 때 한 번). 배너는 없다. 바뀐 쿼터는 기존 `QuarterBar fresh`로 3초 "새로" 배지.
  - `SharedLineup` 새 prop `goals: SharedGoals`: 칩에 `chipScore`, 선택 쿼터 아래 "A팀 2 : 1 B팀 · 득점 서동현, 김민수"(득점자 없으면 " · 득점 …" 생략, 기록 없으면 줄 없음). 기록이 하나라도 있으면 위쪽 결과 요약 카드: 한 줄 "🏆 1위 A팀 2승 0무 1패 / …"와 "⚽ 득점왕 {이름} {n}골"(동률이면 이름을 "·"로 잇는다).

- [ ] **Step 1: 실패하는 테스트**
  - pgTAP `scores_shared.test.sql`: `get_shared_goals null for unknown token`; `closed link returns closed only`; `scores per key exclude voided`; `scorers exclude unknown scorer`; `output contains no uuid`(`not (result::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-')`); `snapshot match key equals get_shared_goals key`; `anon can execute get_shared_goals`; `anon cannot select goals`.
  - `SharedLineup.test.tsx`: `chip shows 2:1 and selected line "A팀 2 : 1 B팀 · 득점 서동현, 김민수"`; `summary card only when any record`.
  - `SharedGameView.live.test.tsx`: `scored signal refetches goals without banner`(배너 텍스트 "방금 라인업이 바뀌었어요" 없음, 칩 "새로").
  - `e2e/game-viewer.spec.ts`: `보기 링크를 연 채 멤버가 골 기록 → 새로고침 없이 칩 1:0, 게시 바 변화 없음`(비로그인 컨텍스트 + owner 컨텍스트 UI 기록; owner 라인업 화면 게시 바에 "게시 안 된 변경"이 없음).
- [ ] **Step 2:** `npm run db:reset && npm run db:test`, `npx vitest run tests/unit/SharedLineup.test.tsx tests/unit/SharedGameView.live.test.tsx` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 + `npx playwright test e2e/game-viewer.spec.ts` PASS(두 번).
- [ ] **Step 5:** Commit `feat: live scores on the viewer link`

### Task 7: 결과 목록과 홈 상태 칩

**Files:**
- Modify: `src/lib/game/gameStatus.ts`, `src/components/game/GameListCard.tsx`, `src/app/t/[teamId]/page.tsx`, `src/app/t/[teamId]/games/page.tsx`
- Test: `tests/unit/gameStatus.test.ts`, `e2e/home-games.spec.ts`(추가)

**Interfaces:**
- Consumes: Task 2 `resultOneLiner`, `topScorers`.
- Produces:
  - `GAME_LIST_SELECT`에 `sides(id, label), matches(id, order_index, home_side_id, away_side_id, draw_marked), goals(match_id, side_id, scorer_name_snapshot, voided_at)` 추가(`matches(id)` 대체). `GameListItem` 타입 갱신. `toScoredMatches(item: GameListItem): ScoredMatch[]`를 `GameListCard.tsx`에서 export.
  - `gameStatus(game: GameStatusInput, now?: Date): { label: string; tone: "default" | "lime"; target: "score" | "result" | null }` — `GameStatusInput`에 `starts_at: string`, `recorded: boolean`(유효 골 또는 draw_marked), `goals: number`(유효 골 수) 추가. 순서: 지난 날짜(서울 오늘 0시 이전) && recorded → "결과 있음"(target result); 오늘(서울 같은 날) && status published && goals > 0 → "경기 중"(target score); 그 밖은 지금 규칙(target null).
  - `GameListCard` 링크: target result → `/g/{id}/result`, score → `/g/{id}/score`, null → 지금처럼(lineup/attend). 새 prop `showResult?: boolean`이면 요약 줄 아래 `resultOneLiner` 한 줄.
  - `/games` 목록: 카드마다 `showResult`. 목록 위 섹션 "최근 경기 득점 순위": 최근 10경기(이미 최근 순으로 읽은 목록의 앞 10개) 골을 모아 `topScorers(…, 5)`, 줄 "{순위}. {이름} {n}골". 득점자가 없으면 섹션을 그리지 않는다.

- [ ] **Step 1: 실패하는 테스트**
  - `gameStatus.test.ts`: `past game with goals is 결과 있음 → result`; `past game with only draw mark is 결과 있음`; `today published with goals is 경기 중 → score`; `today unpublished with goals keeps old label`; `future game unaffected`.
  - `e2e/home-games.spec.ts`: `오늘 게시된 경기에 골 → 홈 칩 "경기 중", 누르면 득점 화면`; `지난 경기에 골 → 칩 "결과 있음", 누르면 결과 화면, /games 카드에 "A팀 1위 · 1승"`, `기록 없는 지난 경기는 "기록 없음"`, `"최근 경기 득점 순위"에 득점자 이름`.
- [ ] **Step 2:** `npx vitest run tests/unit/gameStatus.test.ts` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 + `npx playwright test e2e/home-games.spec.ts` PASS(두 번).
- [ ] **Step 5:** Commit `feat: results list and match-day status chips`

### Task 8: 다음 경기 만들기 (§9.9)

**Files:**
- Modify: `src/app/t/[teamId]/games/new/page.tsx`, `src/components/game/GameSetupForm.tsx`, `src/app/t/[teamId]/g/[gameId]/attend/page.tsx`, `src/components/game/AttendancePicker.tsx`, `src/app/t/[teamId]/page.tsx`
- Create: `e2e/game-next.spec.ts`
- Test: `tests/unit/GameSetupForm.test.tsx`, `tests/unit/AttendancePicker.test.tsx`

**Interfaces:**
- Consumes: Task 2 `nextGameStart`; `createGame`.
- Produces:
  - 경로는 기존 새 경기 화면 `/t/{teamId}/games/new?from={gameId}`(설계의 `/g/new`는 이 라우트로 읽는다).
  - new 페이지: `from`이 uuid이고 같은 모임 경기면 읽어서 `defaultSport`·`defaultVenue`(그 경기 venue)·`defaultDate`/`defaultTime`(`nextGameStart`)과 `prefill={ fromGameId, format, teamCount, periodMode, qmin: quarter_minutes, rental: rental_minutes, brk: break_minutes }`을 넘긴다. 아니면 지금과 같다. `GameSetupForm`에 `key={from ?? "new"}`(Activity 보존 중 다른 from으로 오면 새로 마운트).
  - `GameSetupForm` 새 prop `prefill?: GameSetupPrefill`(`export type GameSetupPrefill = { fromGameId: string; format: number; teamCount: TeamCount; periodMode: PeriodMode; qmin: number; rental: number; brk: number }`): 초기값·`resetFields` 값으로 쓰고, 마운트 때 한 번 토스트 "지난 경기 설정을 그대로 가져왔어요". 만들면 `/t/{teamId}/g/{id}/attend?from=new&prev={fromGameId}`로.
  - attend 페이지: `prev`가 uuid이고 같은 모임 경기이며 이 경기가 참석자 0명·추첨 전이면, prev의 `excluded_at is null and player_id is not null` 참석자 중 `players.archived_at is null`인 player id 목록을 `suggested`로 넘긴다.
  - `AttendancePicker` 새 prop `suggested?: string[]`: 로컬 상태(저장하지 않음)로 그 팀원들을 체크해 보이고 행에 "미리 고름" 글자. 위에 안내 카드 "지난 경기 참석자를 미리 골라 뒀어요 · 확인해 주세요"와 [{n}명 참석 확정] 버튼(기존 `addPlayers` 한 번 호출, 성공하면 미리 고름 상태 해제). 미리 고른 팀원을 누르면 미리 고름에서만 빠진다. 서버 리비전이 바뀌거나 참석자가 생기면 미리 고름을 버린다.
  - 홈: 모든 경기 중 `starts_at`이 가장 늦은 경기 카드 바로 아래 [＋ 다음 경기 만들기] 링크(44px 이상) → `/t/{teamId}/games/new?from={그 경기 id}`. 결과 화면 CTA는 Task 5에서 이미 같은 경로.

- [ ] **Step 1: 실패하는 테스트**
  - `GameSetupForm.test.tsx`: `prefill sets format, team count, times and toasts once` → 토스트 `"지난 경기 설정을 그대로 가져왔어요"` 1회, 경기 인원 6대6·3팀 `aria-pressed=true`; `create navigates with prev param` → `router.push`가 `?from=new&prev=` 포함.
  - `AttendancePicker.test.tsx`: `suggested players appear checked but unsaved`(`addAttendees` 미호출, "미리 고름"); `confirm saves all suggested once`(`addAttendees` 1회, 인자 = 남은 id); `tapping suggested only unchecks locally`.
  - `e2e/game-next.spec.ts`: 지난 경기(6대6·3팀·쿼터 12분·대관 120분, 19:30, 참석 6명 + 게스트 1명, 1명 보관, 1명 제외) → 홈 [＋ 다음 경기 만들기] → 토스트, 날짜 = +7일, 시각 19:30, 6대6·3팀 선택됨 → [참석자 고르기] → 안내 문구, `prefill skips guest, archived, excluded`(미리 고름 4명), [4명 참석 확정] → `listAttendeeNames` 4명; 새 경기 share_token ≠ 지난 경기.
- [ ] **Step 2:** `npx vitest run tests/unit/GameSetupForm.test.tsx tests/unit/AttendancePicker.test.tsx` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 + `npx playwright test e2e/game-next.spec.ts` PASS(두 번).
- [ ] **Step 5:** Commit `feat: create next game from the last one`

### Task 9: 3차에서 미룬 득점 분기와 골 삭제 경고

**Files:**
- Modify: `supabase/migrations/20261210000004_scores.sql`(append), `src/components/game/MatchOrderSheet.tsx`, `src/components/game/ExcludeSheet.tsx`, `src/lib/game/exclude.ts`, `src/components/game/LineupEditor.tsx`, `src/app/t/[teamId]/g/[gameId]/lineup/page.tsx`, `src/components/game/RedrawConfirmSheet.tsx`, `src/components/game/DrawBoard.tsx`, `src/components/game/AttendancePicker.tsx`, `src/app/t/[teamId]/g/[gameId]/draw/page.tsx`, `src/app/t/[teamId]/g/[gameId]/attend/page.tsx`
- Create: `supabase/tests/scores_reset.test.sql`
- Test: `tests/unit/MatchOrderSheet.test.tsx`, `tests/unit/ExcludeSheet.test.tsx`, `tests/unit/LineupEditor.exclude.test.tsx`, `tests/unit/DrawBoard.test.tsx`, `e2e/game-reorder.spec.ts`, `e2e/game-exclude.spec.ts`, `e2e/game-redraw-entry.spec.ts`(추가)

**Interfaces:**
- Produces (SQL): `apply_draw(uuid, jsonb, jsonb)`(polish2 본문)와 `clear_draw(uuid)`(plan3 마지막 본문)를 `create or replace` — 쓰기 끝에 `delete from public.goals where game_id = p_game`, `update public.matches set draw_marked = false where game_id = p_game`, 지운 골·표시가 있었으면 `bump_score(p_game)`. 나머지 동작·검사는 그대로. `delete_match`는 FK cascade로 골이 지워지므로 SQL 변경 없음(pgTAP로 확인만).
- Produces (TS):
  - lineup 페이지가 `recorded: string[]`(유효 골 또는 draw_marked가 있는 match id)과 `goalCounts: Record<string, number>`(유효 골 수)를 읽어 `LineupEditor`에 prop으로 넘긴다(상태로 복사하지 않아 서버 렌더마다 최신).
  - `MatchOrderSheet` 새 prop `recorded?: string[]`: [저장] 때 recorded 쿼터의 위치가 바뀌었으면 저장 전에 확인 단계 — 제목 "기록이 있는 경기예요", 본문 "득점 기록도 대진과 함께 옮겨져요. 옮길까요?", [옮기기](→ `onSubmit`) [취소](순서 편집 화면으로 돌아감, 바꾼 순서 유지).
  - `ExcludeRow`에 `recorded: boolean`; `excludeRows(…, recorded: Set<string>)` 인자 추가. `ExcludeSheet`: recorded 행의 기본 선택은 "비워두기", 행 제목 뒤 "· 기록 있음" 글자. 제외 성공 토스트는 경기에 기록이 하나라도 있으면 "{이름}님을 제외했어요 · 득점 기록은 그대로예요".
  - 쿼터 삭제 시트: 그 쿼터 유효 골이 n>0이면 본문 아래 "기록된 득점 {n}개도 함께 지워져요".
  - `RedrawConfirmSheet` 새 prop `goalCount?: number`: >0이면 본문 아래 "기록된 득점 {N}개가 지워져요". draw·attend 페이지가 경기 유효 골 수를 읽어 `DrawBoard`·`AttendancePicker`를 거쳐 넘긴다. 설정 화면은 추첨 뒤 팀 수를 바꿀 수 없고(already_drawn) 인원 변경은 side를 다시 만들지 않으므로 경고하지 않는다.

- [ ] **Step 1: 실패하는 테스트**
  - pgTAP `scores_reset.test.sql`: `apply_draw deletes goals and draw marks`; `clear_draw deletes goals`; `apply_draw bumps score_rev when goals existed`; `delete_match cascades its goals only`(다른 쿼터 골은 남음); `reorder_matches keeps goals on their match`.
  - `MatchOrderSheet.test.tsx`: `moving a recorded quarter asks 기록이 있는 경기예요 before saving`(onSubmit 미호출 → [옮기기] 후 1회); `moving only unrecorded quarters saves directly`; `취소 returns to order list`.
  - `ExcludeSheet.test.tsx`: `recorded rows default to 비워두기 with 기록 있음`.
  - `LineupEditor.exclude.test.tsx`: `exclude toast appends 득점 기록은 그대로예요 when recorded`.
  - `DrawBoard.test.tsx`: `redraw sheet warns 기록된 득점 3개가 지워져요`.
  - e2e: `game-reorder.spec.ts` `기록 있는 1Q를 옮기면 확인 시트 → [옮기기] → 골이 대진과 함께 이동`(`readGoals` order 확인); `game-exclude.spec.ts` `기록 있는 쿼터는 비워두기 기본, 토스트 꼬리말`; `game-redraw-entry.spec.ts` `골이 있는 경기 다시 추첨 → "기록된 득점 2개가 지워져요" → 진행 후 readGoals 비어 있음`.
- [ ] **Step 2:** `npm run db:reset && npm run db:test` + 위 unit 파일 → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 전체 검증 `npm run db:reset && npm run db:test && npm run lint && npm run build && npm test && npm run test:e2e` → 모두 PASS, 이어서 `npm run test:e2e` 한 번 더 PASS(db:reset 없이).
- [ ] **Step 5:** Commit `feat: score-aware reorder, exclude and redraw warnings`
