# 3차 · 현장 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 경기 당일 현장에서 쓰는 기능을 더한다: 대진 순서 바꾸기, 추첨 뒤 선수 제외, 보기 링크의 "나는 누구?"·실시간 게시 반영·카톡 미리보기, 동시 수정 충돌 처리, 끊긴 연결에서도 남는 저장 큐.

**Architecture:** 기존 Plan 2 구조 위에 얹는다. 쓰기는 security definer RPC, 클라이언트는 Activity 보존 + `useServerRev` 재동기화. 실시간은 Supabase Realtime 공개 broadcast 채널 `game:{share_token}`의 "게시됨" 신호만 쓰고, 스냅샷은 공개 RPC로 다시 읽는다. 낙관적 잠금은 이미 있는 `games.version`·`matches.version` 컬럼을 쓴다. 오프라인 큐는 IndexedDB(브라우저 내장 API, 새 패키지 없음).

**Tech Stack:** Next.js 16.5 (App Router, cacheComponents), Supabase (Postgres, pgTAP, Realtime broadcast), Vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-07-rote-mvp-design.md §9.2(추첨 후 제외), §9.6, §9.7, §9.10. 입력: docs/superpowers/plans/2026-12-09-plan2-followups.md ("Plan 3 시작 전에 먼저", "Plan 3").

## Global Constraints

- 새 npm 패키지 금지(`@supabase/supabase-js`의 realtime, 브라우저 IndexedDB만 사용). 코드·커밋 영어, 주석 한국어.
- 새 마이그레이션 파일만 추가: `supabase/migrations/20261210000002_plan3.sql`(Task별로 같은 파일에 이어 붙인다). main에 있는 마이그레이션은 고치지 않는다(함수 갱신은 `create or replace`로 새 파일에서).
- 모든 쓰기 함수: `security definer`, `set search_path = public`, `lock_game_for_member`, 경기 간 id 검증, `bump_game`, `revoke execute … from public, anon`, `grant … to authenticated`. 거부 사유마다 pgTAP. anon에 새 grant 없음.
- 득점(§9.8)은 Plan 4다. 득점 관련 분기("기록이 있는 쿼터예요" 확인, "득점 기록이 없는 쿼터만" 기본 선택)는 득점 테이블이 생길 때 붙인다 — 이번엔 모든 쿼터를 기록 없음으로 다룬다.
- 터치 44px 이상, 입력 16px, 색만으로 상태 표시 금지(글자·아이콘 병기), Activity 보존 화면은 `draft_rev` 기반 `useServerRev`로 재동기화.
- 게시 스냅샷은 key(`A1`)만 쓰고 uuid를 노출하지 않는다. 스냅샷 key는 다시 추첨하면 바뀌므로, 보기 화면에 저장하는 "나"는 **이름**으로 저장한다.
- E2E: 테스트마다 자기 팀, db:reset 없이 두 번 연속 통과.
- 문구는 각 Task에 적힌 그대로.

## Review Focus

1. 제외된 참석자가 추첨·복사·스냅샷·판정 어디에도 다시 나타나지 않는다 — "추첨됨" 정의 통일 이후 모든 경로 (Task 1, 3).
2. 두 멤버가 같은 쿼터를 동시에 편집 → 늦은 쪽이 `stale`을 받고 최신 상태로 다시 맞춰지며 "방금 {이름}님이 바꿨어요"가 뜬다 (Task 6 e2e: 두 브라우저 컨텍스트).
3. 오프라인에서 배치를 옮기고 다시 연결 → 큐가 자동 재전송되고, 같은 작업이 두 번 저장되지 않는다(`client_op_id`) (Task 7).
4. 보기 링크를 열어 둔 상태에서 게시 → 새로고침 없이 바뀌고 배너가 뜬다. 게시하지 않은 편집은 신호가 가지 않는다 (Task 5 e2e).
5. 대진 순서를 바꿔도 각 쿼터의 배치가 그 대진과 함께 이동한다(배치가 순서 번호에 묶여 있지 않음) (Task 2 pgTAP + e2e).

---

### Task 1: 공통 기반 — "추첨됨" 정의와 사유 문구 맵

**Files:**
- Modify: `supabase/migrations/20261210000002_plan3.sql`(create), `src/lib/game/drawn.ts`(create), `src/lib/reason-copy.ts`(create), 사용하는 페이지·action·컴포넌트(아래 목록)
- Test: `supabase/tests/plan3_foundation.test.sql`, `tests/unit/reason-copy.test.ts`

**Interfaces:**
- Produces: SQL `is_game_drawn(p_game uuid) returns boolean` (제외되지 않은 참석자 중 side_id 있는 사람이 있으면 true; 내부 헬퍼라 authenticated에서도 revoke). `assert_not_drawn`·`update_game_settings`·`publish_game`이 이 함수를 쓰도록 `create or replace`. TS `isDrawn(attendees: { side_id: string | null; excluded_at: string | null }[]): boolean`. `reasonCopy(reason: string, ctx?: Record<string, string | number>): string` — 모든 사유 코드의 한국어 문구, 모르는 코드는 "잠시 후 다시 시도해주세요".
- 적용 대상: settings 페이지, 홈 카드(`src/app/t/[teamId]/page.tsx`), attend·draw·lineup 페이지, `commitDraw`, `updateGameSettings`; AttendancePicker·DrawBoard·LineupEditor·GameSetupForm의 사유 문구를 `reasonCopy`로. `not_authenticated` → "다시 로그인해주세요", `not_member` → "모임 멤버만 할 수 있어요", `invalid_player` → "보관된 팀원이 있어요. 새로고침 후 다시 시도해주세요".

- [ ] Step 1: 실패하는 테스트 — pgTAP: 제외된 참석자만 side_id를 가진 경기는 `is_game_drawn` false이고 `assert_not_drawn` 통과. 단위: 알려진 코드 전부 매핑, 모르는 코드 기본 문구.
- [ ] Step 2: FAIL 확인 → Step 3: 구현 → Step 4: 전체 검증(`npm run db:reset && npm run db:test && npm run lint && npm run build && npm test && npm run test:e2e` ×2)
- [ ] Step 5: Commit `refactor: single drawn definition and shared reason copy`

### Task 2: 대진 순서 바꾸기 (§9.6)

**Files:** migration(append), `src/features/games/actions.ts`(`reorderMatches`), `src/components/game/MatchOrderSheet.tsx`(create), `LineupEditor.tsx`; Test: `supabase/tests/reorder.test.sql`, `tests/unit/MatchOrderSheet.test.tsx`, `e2e/game-reorder.spec.ts`

**Interfaces:**
- Produces: `reorder_matches(p_game uuid, p_match_ids uuid[]) returns void` — `p_match_ids`가 이 경기 쿼터 id의 순열이 아니면 `invalid_order`. order_index를 배열 순서(0부터)로. 각 match `version` +1. `bump_game`.
- UI: 라인업 화면 하단 행을 [⧉ 이전 배치 복사] [⇅ 순서] [🗑 3Q 삭제]로(세 버튼, 44px, 좁으면 아이콘+짧은 글자). [⇅ 순서] → 시트 "대진 순서 바꾸기": 쿼터 카드 목록, 각 카드 `≡` 손잡이(포인터 드래그, 5px 임계, 스크롤과 구분) + 접근성용 [↑][↓] 버튼, 카드 내용 "{label} · A vs B", 세 팀이면 "{C}팀 쉬어요". [저장]하면 RPC, 토스트 "대진 순서를 바꿨어요". 변경이 없으면 [저장] 비활성.

- [ ] Step 1: 실패하는 테스트 — pgTAP: 순열 아님(누락·중복·다른 경기 id) `invalid_order`, 성공 시 placements의 match_id 그대로(배치가 대진과 함께 이동), order_index 연속, anon 거부. 단위: ↑↓ 이동, 손잡이 드래그 결과 순서, 3팀 "쉬어요". e2e: 1Q와 3Q 순서 바꾸고 새로고침 → 칩 순서와 각 칩의 배치 유지.
- [ ] Step 2~4: FAIL 확인 → 구현 → 전체 검증
- [ ] Step 5: Commit `feat: reorder matches on match day`

### Task 3: 추첨 뒤 선수 제외 (§9.2)

**Files:** migration(append), actions(`excludeAttendee`), `src/components/game/ExcludeSheet.tsx`(create), `PlayerActionSheet.tsx`, `LineupEditor.tsx`, `copyPrevious` 경로; Test: `supabase/tests/exclude.test.sql`, `tests/unit/ExcludeSheet.test.tsx`, `e2e/game-exclude.spec.ts`

**Interfaces:**
- Produces: `exclude_attendee(p_attendee uuid, p_fills jsonb) returns void` — `p_fills`: `[{ "match_id": uuid, "attendee_id": uuid | null }]`. 추첨된 경기에서만(`not_drawn`이면 거부: 추첨 전에는 기존 [빼기]를 쓴다). 동작: `excluded_at = now()`, `side_id`·`side_order`·`bundle_no` 유지(기록용)하되 제외자 placements 삭제; 각 fill은 그 쿼터에서 제외자가 필드였던 자리(pos, x, d)에 같은 팀의 그 쿼터 벤치 선수를 필드로 올린다. fill의 attendee가 같은 팀·그 쿼터 벤치가 아니면 `invalid_fill`. 제외자가 필드였던 쿼터가 아닌 match_id면 `invalid_fill`. 이미 제외됨 `already_excluded`. `bump_game`, 관련 match `version` +1.
- 클라이언트 동작: PlayerActionSheet 메뉴에 [⊘ 이번 경기에서 제외 · 기록은 남아요]. ExcludeSheet 제목 "{이름}님을 이번 경기에서 제외할까요?", 본문 "뛰기로 한 쿼터의 빈자리를 채울 사람을 골라주세요", 쿼터마다 행 "{label} · {pos}" + 선택(같은 팀 그 쿼터 벤치 선수들, 기본 첫 번째, 없으면 "비워두기"만). [제외하기] [취소]. 성공 토스트 "{이름}님을 제외했어요".
- `copyPrevious`·`addMatch`·`commitDraw`는 제외자를 넣지 않는다. 참석자 화면(추첨 뒤 읽기 전용)에 제외자는 "제외됨" 글자로 표시.
- 제외 취소는 만들지 않는다(비목표 — 다시 넣으려면 추첨 되돌리기).

- [ ] Step 1: 실패하는 테스트 — pgTAP: 각 거부 사유, 성공 시 placements·fill 결과, 다른 경기 id 거부, `publish_game` 스냅샷에서 제외자 없음. 단위: 기본 선택, 벤치 없음 → 비워두기. e2e: 7명 5v5에서 필드 선수 제외 → 각 쿼터 벤치 선수가 그 자리로, 쿼터 추가 시 제외자 없음.
- [ ] Step 2~4 → Step 5: Commit `feat: exclude a player after the draw`

### Task 4: 보기 링크 — "나는 누구?"와 카톡 미리보기 (§9.7)

**Files:** `src/app/s/[token]/page.tsx`, `src/components/share/SharedGameView.tsx`·`SharedLineup.tsx`(기존 위치), `src/components/share/WhoAmISheet.tsx`(create), `src/app/join/[token]/page.tsx`(metadata); Test: `tests/unit/WhoAmI.test.tsx`, `e2e/game-viewer.spec.ts`

**Interfaces:**
- 보기 화면 상단에 [나는 누구?] 버튼 → 시트 "나는 누구예요?": 스냅샷 참석자 이름 목록(팀 배지+이름). 고르면 localStorage `rote:me:{token}` = 이름 저장, 내가 처음 뛰는(필드) 쿼터로 이동. 경기장 내 토큰에 "나" 글자 배지와 굵은 테두리. 상단에 "내 출전 {n}쿼터" 카드와 출전 쿼터 칩(누르면 그 쿼터로). 저장된 이름이 새 스냅샷에 없으면 조용히 해제. [바꾸기]로 다시 고르기.
- `generateMetadata`(`/s/[token]`): title "{모임 이름} · {날짜 짧게}", description "{구장} · {형식} 라인업", robots noindex 유지. 링크가 없거나 닫혔거나 미게시면 일반 title "로테 라인업". `/join/[token]`: title "{모임 이름}에 초대받았어요"(invite_preview RPC 재사용), 실패 시 일반 title.
- 스냅샷·RPC 모양은 바꾸지 않는다.

- [ ] Step 1~4 (단위: 저장·해제·첫 출전 쿼터 이동; e2e: 비로그인 컨텍스트에서 나 고르기 → 새로고침 후 유지, metadata title 확인)
- [ ] Step 5: Commit `feat: who-am-i and link previews on the viewer`

### Task 5: 게시 즉시 반영 (§9.7)

**Files:** `src/features/games/actions.ts`(`publishGame` 뒤 broadcast), `src/lib/realtime.ts`(create), `src/components/share/SharedGameView.tsx`, migration(append: 스냅샷에 게시자 이름); Test: `tests/unit/snapshot-diff.test.ts`, `e2e/game-viewer.spec.ts`(추가)

**Interfaces:**
- `publish_game`을 `create or replace`: 스냅샷 `game` 객체에 `published_by_name`(게시한 멤버의 team_members 표시 이름) 추가 — 이름 외 식별자 금지.
- 서버 action은 `publish_game` 성공 뒤 Realtime broadcast `channel("game:{share_token}")`, event `"published"`, payload `{ rev: number }`만 보낸다(이름·내용 없음). 전송 실패는 게시 성공에 영향 없음(로그만).
- `snapshotDiff(prev, next): string` (`src/lib/game/snapshot-diff.ts`): 순서만 바뀜 → "{a} ↔ {b} 순서 변경"(두 쿼터가 맞바뀐 경우, 그 외 "대진 순서 변경"), 배치 변경 쿼터 1개 → "{label} 배치 변경", 여러 개 → "{n}개 쿼터 변경", 쿼터 수 변화 → "쿼터 {n}개로 변경". 바뀐 쿼터 label 목록도 반환하도록 `{ text: string; changed: string[] }`.
- 보기 화면은 anon 클라이언트로 채널 구독 → 신호 받으면 `get_shared_game` 재호출 → 배너 "방금 라인업이 바뀌었어요 · {text} ({published_by_name}님)", [닫기], 바뀐 쿼터 칩에 "새로" 글자 배지 3초. 탭이 숨겨져 있다 돌아오면(visibilitychange) 한 번 재조회.

- [ ] Step 1~4 (단위: diff 경우별; e2e: 두 컨텍스트 — 비로그인 뷰어 열어 둔 채 멤버가 배치 바꾸고 게시 → 새로고침 없이 배너와 새 배치, 게시 안 한 편집은 뷰어 무변)
- [ ] Step 5: Commit `feat: live viewer updates on publish`

### Task 6: 동시 수정 충돌 (낙관적 잠금, §9.10)

**Files:** migration(append), actions, `LineupEditor.tsx`, `src/lib/game/useServerRev.ts`(필요 시); Test: `supabase/tests/optimistic.test.sql`, `tests/unit/LineupEditor.test.tsx`, `e2e/game-conflict.spec.ts`

**Interfaces:**
- `games`에 `last_editor_name text` 추가. `bump_game`을 `create or replace`해 호출자의 team_members 표시 이름을 기록.
- `save_slots(p_match uuid, p_slots jsonb, p_version int)`로 시그니처 변경(이전 2인자 버전은 drop). 그 쿼터 `matches.version` ≠ `p_version`이면 `stale`; 성공 시 version +1 하고 새 version 반환(`returns int`). `add_match`, `delete_match`, `reorder_matches`, `exclude_attendee`, 복사 경로는 `games.version` 검사(`p_game_version int` 인자 추가, 다르면 `stale`, 성공 시 +1).
- 클라이언트는 쿼터별 version과 game version을 들고 있다가 같이 보낸다. `stale`이면: 해당 낙관적 변경 되돌림 → `router.refresh()` → 토스트 "방금 {last_editor_name}님이 바꿨어요" + 토스트 안 [다시 적용](같은 변경을 새 version으로 한 번 재전송). 이름이 없으면 "방금 다른 멤버가 바꿨어요".
- 참석·추첨 화면은 지금처럼 마지막 저장 우선(범위 밖 — 기록만).

- [ ] Step 1~4 (pgTAP: 버전 불일치 각 RPC `stale`·변경 없음, 성공 시 +1; e2e: 두 로그인 컨텍스트가 같은 쿼터를 옮김 → 늦은 쪽 토스트와 최신 배치)
- [ ] Step 5: Commit `feat: optimistic locking for lineup edits`

### Task 7: 저장 큐와 끊긴 연결 (§9.10)

**Files:** `src/lib/offline/queue.ts`(create, IndexedDB), migration(append: `client_ops`), actions(`saveSlots`에 `clientOpId`), `LineupEditor.tsx`, `SaveBadge.tsx`; Test: `tests/unit/offline-queue.test.ts`(fake-indexeddb 없이 — 큐 저장소를 인터페이스로 분리해 메모리 구현으로 테스트), `supabase/tests/client_ops.test.sql`, `e2e/game-offline.spec.ts`

**Interfaces:**
- 테이블 `client_ops(client_op_id uuid primary key, game_id uuid not null references games on delete cascade, created_at timestamptz default now())`, RLS on, 직접 접근 없음. `save_slots`에 `p_client_op_id uuid` 추가: 이미 있으면 아무것도 하지 않고 현재 version 반환(성공으로 취급), 없으면 처리 후 기록.
- 큐: 라인업의 `save_slots` 작업만 큐에 넣는다(`{ clientOpId, matchId, slots, version, createdAt }`). 다른 작업(쿼터 추가·삭제·순서·제외·게시)은 오프라인이면 실행하지 않고 토스트 "연결이 끊겼어요. 다시 연결되면 해주세요".
- 순서 보장: 큐는 FIFO로 하나씩 전송. `online` 이벤트·화면 진입·[다시 시도]에서 비운다. 전송 실패(네트워크)는 남기고, 서버 거부(`stale` 등)는 Task 6 규칙으로 처리하고 큐에서 뺀다.
- SaveBadge 상태: "저장 중…" / "저장됨" / "재시도 · 실패 {n}건"(누르면 즉시 재시도) / 오프라인이면 "오프라인 · {n}건 대기". 아이콘+글자. 오류 상태도 live region 안에서 안내(followup M7).
- 화면을 다시 열었을 때 큐에 남은 작업이 있으면 먼저 보내고 그다음 서버 상태로 맞춘다.

- [ ] Step 1~4 (단위: 큐 FIFO·중복 없음·실패 유지; pgTAP: 같은 client_op_id 두 번 → 한 번만 반영; e2e: `context.setOffline(true)`로 끊고 선수 이동 → 배지 "오프라인 · 1건 대기" → 다시 연결 → "저장됨", DB에 한 번 반영)
- [ ] Step 5: Commit `feat: offline save queue for lineup edits`
