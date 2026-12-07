# 로테 Plan 1: 기반 · 로그인 · 모임 · 팀원 명단 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 카카오로 로그인해 모임을 만들고(운영자), 팀원 명단을 붙여넣기로 등록하고(동명이인 처리), 초대 링크로 멤버가 합류해 "나는 누구?"로 선수와 연결되는 데까지 실제로 동작하게 만든다.

**Architecture:** Next.js App Router(서버 컴포넌트 + server actions)가 Supabase(Postgres + RLS + Auth + Storage)를 직접 쓴다. 권한은 전부 RLS와 `security definer` RPC로 데이터베이스에서 막고, 화면은 프로토타입 v3의 나이트 매치 디자인을 Tailwind 토큰으로 옮긴다. 이름 중복 판단 같은 규칙은 `src/lib`의 순수 함수로 두고 단위 테스트한다.

**Tech Stack:** Next.js(App Router, TypeScript), Tailwind CSS v4, @supabase/supabase-js, @supabase/ssr, Supabase CLI(로컬 Docker), Vitest + Testing Library, Playwright, pgTAP(`supabase test db`).

**Spec:** `docs/superpowers/specs/2026-12-07-rote-mvp-design.md` (화면 기준: `docs/superpowers/specs/prototype/flow-prototype-v3.html`)

## 전체 로드맵 (이 문서는 Plan 1)

| 계획 | 범위 | 끝나면 할 수 있는 것 |
|---|---|---|
| **Plan 1 (이 문서)** | 프로젝트 기반, 디자인 토큰, 카카오 로그인, 모임 만들기, 팀원 등록·관리, 동명이인, 초대 합류, 멤버 관리 | 모임을 만들고 팀원과 멤버를 관리한다 |
| Plan 2 | 종목·포맷 상수, 경기 만들기(쿼터 추천), 참석자(불러오기·붙여넣기), 추첨(사다리), 라인업 편집(드래그, 교체, 복사, 쿼터 추가), 게시 스냅샷, 공유 화면 | 라인업을 짜서 게시한다 |
| Plan 3 | 보기 링크(`/s/[token]`, 나는 누구?, OG, 사진 공개 설정과 공개 화면 미리보기), 실시간 반영 배너, 대진 순서 드래그, 선수 제외·빈자리, 저장 큐(IndexedDB)·재시도, 낙관적 잠금 | 단톡방 링크로 보고, 현장에서 바꾼다 |
| Plan 4 | 득점 기록(중복 표시·무효·0:0), 결과·순위·요약 텍스트, 결과 목록, 다음 경기 만들기, 로그인 없이 짜보기(초안 → 게시 시 로그인), 지표 이벤트·뷰 | 한 주 운영이 처음부터 끝까지 이어진다 |

Plan 2~4는 앞 계획이 끝난 뒤 각각 따로 작성한다.

## 설치 목록 (사용자 승인 후 설치)

| 패키지 | 용도 | 구분 |
|---|---|---|
| `create-next-app@latest` (next, react, react-dom, typescript, tailwindcss, eslint 포함) | 앱 뼈대 | 생성 도구 |
| `@supabase/supabase-js`, `@supabase/ssr` | DB·로그인 클라이언트, 쿠키 세션 | dependencies |
| `supabase` (CLI) | 로컬 DB(Docker), 마이그레이션, pgTAP 테스트 | devDependencies |
| `vitest`, `@vitejs/plugin-react`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom` | 단위·컴포넌트 테스트 | devDependencies |
| `@playwright/test` (+ `npx playwright install chromium`) | E2E 테스트 | devDependencies |

이 밖의 패키지는 추가하지 않는다. 필요해지면 작업을 멈추고 사용자에게 먼저 묻는다.

## Global Constraints

- 사용자 대화는 한국어, 코드·식별자·커밋 메시지는 영어, 코드 주석은 한국어.
- 패키지 매니저는 npm. 새 의존성은 사용자 승인 없이 추가하지 않는다.
- 모바일 우선(카카오톡 인앱 브라우저). 기준 폭 375~430px. 한 손 터치. 터치 대상은 44px 이상.
- 디자인 토큰(프로토타입 v3): `--bg #0b0f14`, `--bg2 #0f141b`, `--card #151b23`, `--card2 #1b222c`, `--line #262f3b`, `--text #f3f4f6`, `--sub #8b95a3`, `--mute #5b6573`, `--lime #c6ff3d`, `--warn #ffb020`, `--ok #34d399`, `--danger #ff6b6b`, 카카오 버튼 `#fee500` / 글자 `#191919`.
- 팀 색은 고정: A `#ff8a3d`, B `#4cc3ff`, C `#e8ecf1`. 팀을 표시하는 모든 곳에 A·B·C 글자를 함께 쓴다. 색 선택 UI는 없다.
- 카카오 로그인 동의 항목은 닉네임·프로필 이미지만. 이메일을 받지 않는다.
- 모임 안에서 `players.display_name`은 고유하다(보관된 선수 포함).
- 운영 메모·전화번호는 운영자만 읽고 쓴다. 공개 화면에 내부 정보를 내보내지 않는다.
- 모든 테이블에 RLS를 켠다. 익명(anon)은 이 계획의 어떤 테이블도 직접 읽지 못한다.
- 문구는 프로토타입 v3의 문구를 그대로 쓴다(예: "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.", "팀원 ○○님인가요?", "연결됨", "명단에 없어요").

## Review Focus

1. **붙여넣기에 공백·빈 줄·전각 쉼표(，)·탭이 섞인 입력** → 빈 이름은 버리고, 앞뒤 공백을 제거하고, `,` `，` 줄바꿈 탭 모두를 구분자로 처리한다. (Task 3 테스트에 추가)
2. **같은 선수를 두 계정이 동시에 "나는 누구?"로 고르는 경우** → 늦게 고른 쪽은 실패하고 "이미 다른 분과 연결된 이름이에요"를 본다. (Task 4 pgTAP, Task 9 화면 처리)
3. **초대 링크를 재발급한 뒤 옛 링크로 들어오는 경우** → 가입하지 못하고 "만료된 초대 링크예요"를 본다. (Task 4 pgTAP, Task 9 E2E)
4. **이미 멤버인 사람이 초대 링크를 다시 여는 경우** → 중복 행을 만들지 않고 모임 홈으로 보낸다. (Task 4 pgTAP)
5. **보관(삭제)된 선수와 같은 이름으로 새 팀원을 등록하는 경우** → 고유 제약에 걸리므로 구분 이름을 요구한다. 중복 검사에 보관된 선수 이름도 포함한다. (Task 3 단위 테스트, Task 7)

---

## 파일 구조

```
.gitignore                         .superpowers/, .playwright-mcp/, .env*.local 포함
middleware.ts                      세션 갱신 (@supabase/ssr)
vitest.config.ts / playwright.config.ts
supabase/
  config.toml                      kakao provider, 로컬 테스트용 email 로그인
  migrations/20261207000001_core.sql   teams, team_members, players, player_private, RPC, RLS, storage
  seed.sql                         로컬 E2E용 사용자 2명
  tests/core_rls.test.sql          pgTAP
src/
  app/
    globals.css                    Tailwind v4 @theme 토큰
    layout.tsx
    page.tsx                       랜딩
    auth/callback/route.ts         OAuth 코드 교환 → next로 이동
    auth/after-login/route.ts      로그인 후 분기 (모임 있으면 홈, 없으면 만들기)
    teams/new/page.tsx             모임 만들기
    t/[teamId]/page.tsx            모임 홈
    t/[teamId]/roster/page.tsx     팀원 명단(관리)
    t/[teamId]/roster/add/page.tsx 팀원 등록(붙여넣기) — 온보딩 겸용
    t/[teamId]/members/page.tsx    가입 멤버 목록(운영자 기능 포함)
    join/[token]/page.tsx          초대 합류 + 나는 누구?
  lib/
    supabase/server.ts             createServerSupabase()
    supabase/browser.ts            createBrowserSupabase()
    teamColors.ts                  TEAM_COLORS, textOn()
    names.ts                       붙여넣기 해석 · 동명이인 규칙
  components/ui/                   Button, Chip, Sheet, Toast, Avatar, TeamBadge, Field, Header
  components/auth/KakaoButton.tsx
  components/roster/PasteResolver.tsx
  components/roster/PlayerEditSheet.tsx
  features/teams/actions.ts        createTeam, regenerateInvite, kickMember, relinkMember
  features/roster/actions.ts       addPlayers, updatePlayer, archivePlayer, clearPersonalData, uploadPhoto
  features/join/actions.ts         joinTeam, claimPlayer, createAndClaimPlayer
tests/unit/                        Vitest
e2e/                               Playwright (helpers/login.ts)
```

---

### Task 1: 프로젝트 뼈대와 테스트 도구

**Files:**
- Create: 프로젝트 루트 전체(create-next-app), `vitest.config.ts`, `playwright.config.ts`, `tests/unit/smoke.test.ts`, `e2e/smoke.spec.ts`
- Modify: `.gitignore`, `package.json` scripts

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `lint`, `test`(vitest run), `test:e2e`(playwright test), `db:start`(supabase start), `db:reset`(supabase db reset), `db:test`(supabase test db)

- [ ] **Step 1: 저장소 초기화** — `git init -b main`, 기존 `docs/`를 첫 커밋(`docs: add MVP design and prototype`)으로 남기고 `git switch -c feat/plan1-foundation`.
- [ ] **Step 2: 앱 생성** — 루트에서 `npx create-next-app@latest . --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --no-turbopack`. 기존 `docs/`는 그대로 둔다.
- [ ] **Step 3: 승인된 개발 의존성 설치** — 위 설치 목록의 패키지만 설치. `npx playwright install chromium`.
- [ ] **Step 4: `.gitignore`에 추가** — `.superpowers/`, `.playwright-mcp/`, `.env*.local`, `supabase/.temp/`, `playwright-report/`, `test-results/`.
- [ ] **Step 5: 설정 파일 작성** — `vitest.config.ts`(environment `jsdom`, setupFiles에서 `@testing-library/jest-dom/vitest` import, include `tests/unit/**/*.test.{ts,tsx}`, alias `@`→`src`). `playwright.config.ts`(baseURL `http://localhost:3000`, `webServer: npm run dev`, 프로젝트 1개: chromium + 기기 `iPhone 13` 뷰포트).
- [ ] **Step 6: 스모크 테스트 작성** — `tests/unit/smoke.test.ts`: `expect(1+1).toBe(2)`. `e2e/smoke.spec.ts`: `/` 접속 시 응답 200.
- [ ] **Step 7: 검증** — `npm run lint && npm run build && npm test && npm run test:e2e` 모두 성공.
- [ ] **Step 8: Commit** — `chore: scaffold Next.js app with test tooling`

---

### Task 2: 디자인 토큰과 기본 UI 컴포넌트

**Files:**
- Modify: `src/app/globals.css`, `src/app/layout.tsx`
- Create: `src/lib/teamColors.ts`, `src/components/ui/{Button,Chip,Sheet,Toast,Avatar,TeamBadge,Field,Header}.tsx`
- Test: `tests/unit/teamColors.test.ts`, `tests/unit/ui.test.tsx`

**Interfaces:**
- Produces:
  - `type TeamLabel = 'A' | 'B' | 'C'`
  - `TEAM_COLORS: Record<TeamLabel, string>` = `{ A: '#ff8a3d', B: '#4cc3ff', C: '#e8ecf1' }`
  - `textOn(hex: string): '#0b0f14' | '#ffffff'` — 밝기 `0.299r+0.587g+0.114b > 150`이면 `#0b0f14`
  - `<TeamBadge label size?: 'sm'|'lg'>` — 색 배경 + 글자, `aria-label="{label}팀"`
  - `<Button variant: 'primary'|'secondary'|'kakao' size?: 'md'|'sm'>`, `<Chip tone?: 'default'|'lime'|'danger'>`, `<Sheet open onClose title>`(아래에서 올라오는 시트, 배경 탭으로 닫힘, `role="dialog"`), `useToast(): (message: string) => void` + `<ToastProvider>`, `<Avatar src?>`(없으면 실루엣 SVG), `<Field label>`, `<Header title backHref? right?>`

- [ ] **Step 1: 실패 테스트 작성**

```ts
// tests/unit/teamColors.test.ts
expect(TEAM_COLORS).toEqual({ A: '#ff8a3d', B: '#4cc3ff', C: '#e8ecf1' })
expect(textOn('#ff8a3d')).toBe('#0b0f14')
expect(textOn('#4cc3ff')).toBe('#0b0f14')
expect(textOn('#e8ecf1')).toBe('#0b0f14')
expect(textOn('#2a2f36')).toBe('#ffffff')
```

```tsx
// tests/unit/ui.test.tsx
render(<TeamBadge label="B" />)
expect(screen.getByLabelText('B팀')).toHaveTextContent('B')
expect(screen.getByLabelText('B팀')).toHaveStyle({ backgroundColor: '#4cc3ff' })
// Sheet: open=false면 dialog 없음, open=true면 role=dialog와 title 표시, 배경 클릭 시 onClose 호출
```

- [ ] **Step 2: 실행해서 실패 확인** — `npm test` → `teamColors` 모듈 없음으로 FAIL.
- [ ] **Step 3: 구현** — `globals.css`에 Tailwind v4 `@theme`으로 Global Constraints의 색 토큰을 `--color-bg` 등 이름으로 등록. 글꼴 스택 `-apple-system, BlinkMacSystemFont, "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`. `body`는 `bg-bg text-text`. 컴포넌트는 프로토타입 v3의 `.btn`, `.chip`, `.sheet`, `.toast`, `.av`, `.tb`, `.field`, `.hdr` 스타일을 그대로 옮긴다. `layout.tsx`에 `<html lang="ko">`, viewport `width=device-width, initial-scale=1, viewport-fit=cover`, `ToastProvider`.
- [ ] **Step 4: 테스트 통과 확인** — `npm test` PASS.
- [ ] **Step 5: Commit** — `feat: add night-match design tokens and base UI`

---

### Task 3: 붙여넣기 해석 · 동명이인 규칙 (순수 함수)

**Files:**
- Create: `src/lib/names.ts`
- Test: `tests/unit/names.test.ts`

**Interfaces:**
- Produces:

```ts
export type RosterEntry = { id: string; displayName: string; archived?: boolean }
export type Choice = { kind: 'member'; playerId: string } | { kind: 'new' } | null
export type PasteItem = { key: string; raw: string; name: string; candidates: RosterEntry[]; choice: Choice }

export function splitNames(raw: string): string[]
export function baseName(name: string): string
export function parsePaste(raw: string, roster: RosterEntry[], opts: { matchRoster: boolean }): PasteItem[]
export function conflictKeys(items: PasteItem[], takenNames: Set<string>): Set<string>
export function suggestName(name: string, taken: Set<string>): string
export function isResolved(items: PasteItem[], takenNames: Set<string>): boolean
```

규칙:
- `splitNames`: 구분자 `,` `，` `\n` `\t`. 각 항목 trim, 빈 문자열 제거.
- `baseName`: 끝의 `(…)`를 떼고, 그다음 끝의 영문 대문자 한 글자를 떼고, trim.
- `parsePaste`: `matchRoster`가 true면 보관되지 않은 선수 중 `displayName === raw` 또는 `baseName(displayName) === raw`인 선수를 후보로 넣는다. 후보가 없으면 `choice = { kind: 'new' }`, 있으면 `null`(사용자 확인 필요). `key`는 `${index}`.
- `conflictKeys`: `choice.kind === 'new'`인 항목 중 (a) `takenNames`에 같은 이름이 있거나 (b) 앞쪽의 다른 'new' 항목과 이름이 같은 항목의 key. 첫 번째로 나온 항목은 (b)에 걸리지 않는다.
- `suggestName`: `baseName(name)` + `B`, `C`, … `Z` 중 `taken`에 없는 첫 이름. 모두 쓰였으면 `base2`, `base3` ….
- `isResolved`: 모든 항목의 `choice !== null`이고 `conflictKeys`가 비어 있음.
- `takenNames`에는 보관된 선수 이름도 넣는다(호출하는 쪽 책임, Task 7).

- [ ] **Step 1: 실패 테스트 작성**

```ts
expect(splitNames(' 김민수, 이준호\n\n박서진，최도윤\t정우성 ')).toEqual(['김민수','이준호','박서진','최도윤','정우성'])
expect(baseName('김민수B')).toBe('김민수')
expect(baseName('김민수(92)')).toBe('김민수')
expect(baseName('Kim')).toBe('Kim')            // 소문자로 끝나면 그대로
const roster = [{id:'p1',displayName:'김민수B'},{id:'p2',displayName:'김민수(92)'},{id:'p3',displayName:'이준호'},{id:'p4',displayName:'박서진',archived:true}]
const items = parsePaste('김민수, 이준호, 홍길동, 홍길동, 박서진', roster, { matchRoster: true })
expect(items.map(i => i.candidates.map(c => c.id))).toEqual([['p1','p2'],['p3'],[],[],[]])
expect(items.map(i => i.choice)).toEqual([null,null,{kind:'new'},{kind:'new'},{kind:'new'}])
const taken = new Set(['김민수B','김민수(92)','이준호','박서진'])
expect([...conflictKeys(items, taken)]).toEqual(['3','4'])   // 두 번째 홍길동, 보관된 박서진과 같은 이름
expect(suggestName('홍길동', new Set(['홍길동']))).toBe('홍길동B')
expect(suggestName('김민수', new Set(['김민수B','김민수C']))).toBe('김민수D')
expect(isResolved(items, taken)).toBe(false)
expect(parsePaste('김민수', roster, { matchRoster: false })[0].choice).toEqual({ kind: 'new' })
```

- [ ] **Step 2: 실행해서 실패 확인** — `npm test -- names` → FAIL(모듈 없음).
- [ ] **Step 3: 구현** — 위 규칙대로 `src/lib/names.ts` 작성.
- [ ] **Step 4: 테스트 통과 확인** — `npm test -- names` PASS.
- [ ] **Step 5: Commit** — `feat: add paste parsing and duplicate-name rules`

---

### Task 4: 로컬 Supabase · 핵심 스키마 · RLS · RPC

**Files:**
- Create: `supabase/config.toml`(`npx supabase init`), `supabase/migrations/20261207000001_core.sql`, `supabase/seed.sql`, `supabase/tests/core_rls.test.sql`, `.env.local.example`

**Interfaces:**
- Produces (DB):

```
teams(id uuid pk, name text not null, default_sport text check in ('futsal','soccer'), home_venue text,
      invite_token text unique not null default encode(gen_random_bytes(12),'hex'),
      photo_public bool not null default false, created_by uuid not null, created_at timestamptz default now())
team_members(team_id fk, user_id uuid fk auth.users, role text check in ('owner','member'), player_id uuid null fk players,
      joined_at timestamptz default now(), pk(team_id,user_id))
      unique index (team_id, player_id) where player_id is not null
players(id uuid pk, team_id fk, display_name text not null, photo_path text, main_pos text, sub_pos text,
      archived_at timestamptz, created_at timestamptz default now(), unique(team_id, display_name))
player_private(player_id uuid pk fk players on delete cascade, memo text, phone text)   -- 운영자 전용 (스펙의 memo/phone 컬럼을 열 단위 권한 때문에 분리)

is_team_member(team uuid) returns bool   security definer, stable
is_team_owner(team uuid) returns bool    security definer, stable
create_team(p_name text, p_sport text, p_venue text) returns uuid          -- 팀 + owner 멤버십을 한 트랜잭션으로
join_team(p_token text) returns uuid                                         -- 토큰이 없으면 exception 'invite_invalid'. 이미 멤버면 그대로 team_id 반환
claim_player(p_team uuid, p_player uuid) returns void                        -- 다른 계정이 연결돼 있으면 exception 'player_taken'
regenerate_invite(p_team uuid) returns text                                  -- owner만
kick_member(p_team uuid, p_user uuid) returns void                           -- owner만, 자기 자신 불가
relink_member(p_team uuid, p_user uuid, p_player uuid null) returns void     -- owner만
set_member_role(p_team uuid, p_user uuid, p_role text) returns void        -- owner만. 마지막 owner를 member로 내리면 exception 'last_owner'
```

- RLS
  - `teams`: select = 멤버. update(name, default_sport, home_venue, photo_public) = owner. insert/delete 직접 불가(RPC만).
  - `team_members`: select = 같은 모임 멤버. 직접 insert/update/delete 불가(RPC만).
  - `players`: select/insert/update = 멤버. update로 `archived_at` 변경은 owner만(트리거로 검사). delete 불가.
  - `player_private`: 모든 작업 owner만.
  - storage 버킷 `player-photos`(private): 경로 `{team_id}/{player_id}.jpg`, 읽기·쓰기 = 해당 모임 멤버.
- `seed.sql`: 로컬 전용 이메일·비밀번호 사용자 `owner@rote.test`, `member@rote.test` (비밀번호 `rote-local-1`). E2E 로그인에만 쓴다.
- `config.toml`: `[auth.external.kakao] enabled = true, client_id = "env(KAKAO_CLIENT_ID)", secret = "env(KAKAO_CLIENT_SECRET)"`. `[auth.email] enable_signup = true`(로컬 전용, 운영 프로젝트에서는 끔).

- [ ] **Step 1: 로컬 DB 실행** — `npx supabase init` 후 `npm run db:start`. 출력된 `API URL`, `anon key`를 `.env.local`의 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`에 넣고, 같은 키 이름을 `.env.local.example`에 빈 값으로 남긴다.
- [ ] **Step 2: 실패하는 pgTAP 테스트 작성** — `supabase/tests/core_rls.test.sql`. 사용자 3명(owner, member, outsider)을 만들고 `set local role authenticated; set local request.jwt.claims` 로 전환해 검사:
  - owner가 `create_team('FC 수요일','futsal','상암')` → owner 멤버십 1행
  - outsider: `select count(*) from players where team_id = T` = 0
  - member가 `join_team(token)` 두 번 호출 → `team_members` 행 1개
  - `regenerate_invite` 후 옛 토큰으로 `join_team` → `throws_ok(..., 'invite_invalid')`
  - member가 `insert into players(team_id, display_name) values (T,'김민수')` 두 번 → 두 번째 `throws_ok(..., '23505')`
  - member가 `select * from player_private` → 0행, owner → 행 보임
  - member가 `update players set archived_at = now()` → 실패, owner → 성공
  - member와 owner가 같은 player를 `claim_player` → 두 번째 `throws_ok(..., 'player_taken')`
  - owner가 유일한 owner인 자신을 `set_member_role(T, owner, 'member')` → `throws_ok(..., 'last_owner')`. member를 owner로 올리면 그 member가 `player_private`을 읽을 수 있다
  - anon 역할로 `select from teams` → 0행
- [ ] **Step 3: 실행해서 실패 확인** — `npm run db:test` → 테이블/함수 없음으로 FAIL.
- [ ] **Step 4: 마이그레이션 작성** — 위 Interfaces 그대로. 모든 RPC는 `security definer set search_path = public`, 시작 부분에서 `auth.uid()` null이면 `raise exception 'not_authenticated'`.
- [ ] **Step 5: 통과 확인** — `npm run db:reset && npm run db:test` PASS.
- [ ] **Step 6: Commit** — `feat: add core schema, RLS and team RPCs`

---

### Task 5: Supabase 클라이언트 · 세션 · 카카오 로그인

**Files:**
- Create: `src/lib/supabase/server.ts`, `src/lib/supabase/browser.ts`, `middleware.ts`, `src/app/auth/callback/route.ts`, `src/app/auth/after-login/route.ts`, `src/components/auth/KakaoButton.tsx`, `src/app/page.tsx`(랜딩), `e2e/helpers/login.ts`, `e2e/landing.spec.ts`

**Interfaces:**
- Produces:
  - `createServerSupabase(): Promise<SupabaseClient>` — `@supabase/ssr`의 `createServerClient`, 쿠키 `getAll/setAll`
  - `createBrowserSupabase(): SupabaseClient`
  - `<KakaoButton next: string label?: string>` — `signInWithOAuth({ provider: 'kakao', options: { redirectTo: \`${origin}/auth/callback?next=${encodeURIComponent(next)}\`, scopes: 'profile_nickname profile_image' } })`
  - `GET /auth/callback?code&next` — `exchangeCodeForSession` 후 `next`(같은 사이트 경로만 허용, 아니면 `/auth/after-login`)로 이동
  - `GET /auth/after-login` — 내 `team_members`가 있으면 가장 최근 가입한 모임 `/t/{teamId}`, 없으면 `/teams/new`
  - `loginAs(page, 'owner' | 'member')` (E2E 전용) — 로컬 seed 사용자로 `signInWithPassword` 후 쿠키를 브라우저 컨텍스트에 넣는다

- [ ] **Step 1: E2E 실패 테스트 작성** — `e2e/landing.spec.ts`: `/`에 "오늘 라인업," 텍스트와 `카카오로 시작하기` 버튼이 보인다. `loginAs(page,'owner')` 후 `/auth/after-login`으로 가면 `/teams/new`로 이동한다.
- [ ] **Step 2: 실패 확인** — `npm run test:e2e -- landing` FAIL.
- [ ] **Step 3: 구현** — 랜딩은 프로토타입 v3의 `landing` 화면(로고, "오늘 라인업,<br>단톡방 링크 하나로.", 설명, 경기장 그림, `카카오로 시작하기`, 하단 초대 링크 안내)을 옮긴다. "로그인 없이 라인업 짜보기" 버튼은 Plan 4에서 추가한다. `middleware.ts`는 `/t/*`, `/teams/*`에서 세션이 없으면 `/`로 보낸다.
- [ ] **Step 4: 통과 확인** — `npm run test:e2e -- landing` PASS.
- [ ] **Step 5: 카카오 실제 로그인 확인 (사용자와 함께, 수동)** — 사용자가 카카오 개발자 콘솔에서 앱 생성 → 개인 개발자 비즈 앱 전환 → 동의 항목 닉네임·프로필 이미지 → Redirect URI `http://127.0.0.1:54321/auth/v1/callback` 등록 → 키를 `.env.local`의 `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`에 입력. `npm run db:start` 재시작 후 실제 로그인이 `/teams/new`로 이어지는지 확인한다. 이메일 동의 항목 때문에 실패하면 작업을 멈추고, 스펙 §5-10의 Custom OIDC 대안을 사용자와 결정한다.
- [ ] **Step 6: Commit** — `feat: add Supabase session handling and Kakao login`

---

### Task 6: 모임 만들기

**Files:**
- Create: `src/app/teams/new/page.tsx`, `src/features/teams/actions.ts`, `src/app/t/[teamId]/page.tsx`(모임 홈 최소판), `e2e/create-team.spec.ts`

**Interfaces:**
- Consumes: `create_team` RPC, `createServerSupabase`
- Produces: `createTeam(formData: FormData): Promise<void>` — 필드 `name`(1~30자 필수), `sport`(`futsal`|`soccer`), `venue`(선택). 성공 시 `/t/{teamId}/roster/add?onboarding=1`로 redirect.

- [ ] **Step 1: E2E 실패 테스트** — owner로 로그인 → `/teams/new`에서 이름 `FC 수요일`, 종목 `축구` 선택, 구장 입력 → `다음 · 팀원 등록` → URL이 `/t/<uuid>/roster/add?onboarding=1`. 이어서 `/t/<uuid>`에 `FC 수요일`과 `축구 모임 · 운영자`가 보인다.
- [ ] **Step 2: 실패 확인** — FAIL.
- [ ] **Step 3: 구현** — 화면은 프로토타입 v3 `create`(제목 "어떤 모임인가요?", 종목 세그먼트, "경기마다 바꿀 수 있어요."). 모임 홈 최소판: 헤더(종목 · 역할, 모임 이름), "아직 경기가 없어요" 빈 상태 카드, "우리 모임" 목록(멤버 관리 → `/t/{id}/roster`, 가입 멤버 → `/t/{id}/members`, 초대 링크 복사). 다음 경기 만들기 버튼은 Plan 2에서 추가한다.
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: Commit** — `feat: add team creation and minimal team home`

---

### Task 7: 팀원 등록(붙여넣기) · 동명이인 화면

**Files:**
- Create: `src/components/roster/PasteResolver.tsx`, `src/features/roster/actions.ts`(addPlayers), `src/app/t/[teamId]/roster/add/page.tsx`
- Test: `tests/unit/PasteResolver.test.tsx`, `e2e/roster-add.spec.ts`

**Interfaces:**
- Consumes: `parsePaste`, `conflictKeys`, `suggestName`, `isResolved` (Task 3)
- Produces:
  - `<PasteResolver roster: RosterEntry[] takenNames: Set<string> matchRoster: boolean submitLabel: (n:number)=>string onSubmit: (items: PasteItem[]) => Promise<void>>`
  - `addPlayers(teamId: string, names: string[]): Promise<{ ok: true } | { ok: false; duplicate: string[] }>` — 한 번에 insert. 고유 제약(23505)에 걸리면 겹친 이름 목록을 돌려준다(다른 사람이 동시에 같은 이름을 넣은 경우).

- [ ] **Step 1: 컴포넌트 실패 테스트** — 빈 roster, `matchRoster=false`, 입력 `김민수, 김민수, 이준호` → 미리보기 후 두 번째 `김민수` 카드에 "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요."와 추천 버튼 `김민수B`. 제출 버튼은 비활성화되고 문구는 "모든 이름을 확인해주세요". `김민수B`를 누르면 버튼 문구가 `3명 팀원으로 저장`이 되고 활성화된다. roster에 `김민수B`, `김민수(92)`가 있고 `matchRoster=true`, 입력 `김민수`이면 "같은 이름의 팀원이 2명 있어요. 누구인가요?"와 두 선택지, `다른 사람이에요`가 보인다.
- [ ] **Step 2: 실패 확인** — FAIL.
- [ ] **Step 3: 구현** — 프로토타입 v3 `pasteUI`의 카드 3종(확인 필요 `.pi.warn`, 팀원 연결 `.pi`, 새 이름 입력 `.pi`/`.pi.bad`)을 그대로 옮긴다. 페이지는 서버에서 roster(보관 포함)를 읽어 `takenNames`를 만들고, 온보딩(`?onboarding=1`)이면 헤더 오른쪽에 `나중에`(→ 모임 홈)를 둔다. 저장 성공 시 토스트 "N명을 팀원으로 저장했어요" 후 모임 홈으로 이동. `duplicate`가 오면 해당 카드를 충돌 상태로 바꾼다.
- [ ] **Step 4: E2E** — owner로 모임 생성 → 붙여넣기 `김민수, 김민수, 이준호` → 추천 `김민수B` 선택 → 저장 → `/t/{id}/roster`에 `김민수`, `김민수B`, `이준호` 3명.
- [ ] **Step 5: 통과 확인** — `npm test && npm run test:e2e -- roster-add` PASS.
- [ ] **Step 6: Commit** — `feat: add roster paste registration with duplicate-name handling`

---

### Task 8: 팀원 명단 관리 · 사진 · 운영자 전용 정보

**Files:**
- Create: `src/app/t/[teamId]/roster/page.tsx`, `src/components/roster/PlayerEditSheet.tsx`
- Modify: `src/features/roster/actions.ts`
- Test: `e2e/roster-manage.spec.ts`

**Interfaces:**
- Produces:
  - `updatePlayer(playerId: string, patch: { displayName?: string; mainPos?: string|null; subPos?: string|null }): Promise<{ ok: true } | { ok: false; reason: 'duplicate' }>`
  - `updatePrivate(playerId: string, patch: { memo?: string|null; phone?: string|null }): Promise<void>` — owner만(RLS)
  - `archivePlayer(playerId: string): Promise<void>` — owner만
  - `clearPersonalData(playerId: string): Promise<void>` — owner만. `photo_path` null + 스토리지 파일 삭제 + `player_private` 행 삭제. 표시 이름은 남긴다.
  - `uploadPhoto(playerId: string, file: File): Promise<void>` — 브라우저에서 `player-photos/{teamId}/{playerId}.jpg`로 업로드 후 `photo_path` 갱신. 업로드 전에 긴 변 512px JPEG로 줄인다(canvas).

- [ ] **Step 1: E2E 실패 테스트**
  - member로 로그인한 화면에서 선수 시트를 열면 `운영 메모`, `전화번호`, `삭제`, `사진·연락처 지우기`가 보이지 않는다.
  - owner 화면에서는 보이고, 메모를 저장한 뒤 새로고침해도 남아 있다.
  - 이름을 기존 선수 이름으로 바꾸면 "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요."
  - owner가 삭제하면 확인 시트에 "새 경기에서 불러올 수 없게 돼요. 지난 기록은 유지돼요"가 보이고, 확인 후 목록에서 사라진다.
- [ ] **Step 2: 실패 확인** — FAIL.
- [ ] **Step 3: 구현** — 목록은 프로토타입 `.list .it` 스타일(아바타, 이름, 주 포지션). 상단에 `+ 팀원 추가`(→ roster/add). 포지션 선택지는 모임의 `default_sport` 기준: 풋살 `GK, DF, MF, FW, 피보, 아라`, 축구 `GK, CB, LB, RB, DM, CM, AM, LW, RW, ST`. 운영자 전용 항목은 서버에서 역할을 확인해 렌더링 자체를 하지 않는다.
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: Commit** — `feat: add roster management with owner-only private fields`

---

### Task 9: 초대 합류 · 나는 누구? · 가입 멤버 관리

**Files:**
- Create: `src/app/join/[token]/page.tsx`, `src/features/join/actions.ts`, `src/app/t/[teamId]/members/page.tsx`
- Modify: `src/features/teams/actions.ts`
- Test: `e2e/join.spec.ts`

**Interfaces:**
- Consumes: `join_team`, `claim_player`, `regenerate_invite`, `kick_member`, `relink_member`, `set_member_role` RPC, `KakaoButton`
- Produces:
  - `joinTeam(token: string): Promise<{ teamId: string } | { error: 'invite_invalid' }>`
  - `claimPlayer(teamId: string, playerId: string): Promise<{ ok: true } | { error: 'player_taken' }>`
  - `createAndClaimPlayer(teamId: string, displayName: string): Promise<{ ok: true } | { error: 'duplicate' }>`
  - `regenerateInvite(teamId: string): Promise<string>`, `kickMember(teamId: string, userId: string): Promise<void>`, `relinkMember(teamId: string, userId: string, playerId: string | null): Promise<void>`, `setMemberRole(teamId: string, userId: string, role: 'owner' | 'member'): Promise<{ ok: true } | { error: 'last_owner' }>`

- [ ] **Step 1: E2E 실패 테스트**
  - 로그인하지 않은 상태로 `/join/{token}` → "FC 수요일에 초대받았어요"와 `카카오로 참여하기`.
  - member로 로그인 후 `/join/{token}` → "나는 누구인가요?" 그리드. owner가 이미 연결한 선수 버튼은 비활성화되고 "연결됨" 표시. `이준호`를 누르면 모임 홈으로 이동하고 토스트 "이준호님으로 FC 수요일에 합류했어요".
  - `명단에 없어요` → 이름 입력 시트. 기존 이름을 넣으면 "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요."
  - owner가 `/t/{id}/members`에서 `초대 링크 새로 만들기` → 옛 링크로 접속하면 "만료된 초대 링크예요".
  - owner가 member를 `내보내기` → member가 `/t/{id}`에 접속하면 `/`로 이동.
  - owner가 member를 `운영자로 지정` → 그 member 화면의 선수 시트에 `운영 메모`가 보인다.
  - member 화면의 `/t/{id}/members`에는 내보내기·연결 수정·운영자 지정·링크 재발급 버튼이 없다.
- [ ] **Step 2: 실패 확인** — FAIL.
- [ ] **Step 3: 구현** — 합류 화면은 프로토타입 v3 `join`의 두 단계(초대 안내 → 나는 누구?)를 옮긴다. 로그인 전에는 `KakaoButton next="/join/{token}"`. 로그인 후 페이지가 서버에서 `joinTeam`을 실행하고, 이미 선수와 연결된 계정이면 바로 모임 홈으로 보낸다. 동시에 같은 선수를 고르면 `player_taken`에 "이미 다른 분과 연결된 이름이에요" 토스트를 띄우고 그리드를 새로 불러온다. 멤버 목록은 계정별로 연결된 선수 이름과 역할을 보여준다.
- [ ] **Step 4: 통과 확인** — `npm run test:e2e` 전체 PASS, `npm test` PASS, `npm run db:test` PASS, `npm run build` 성공.
- [ ] **Step 5: Commit** — `feat: add invite join, player claiming and member admin`

---

## 완료 기준

- `npm run lint`, `npm run build`, `npm test`, `npm run db:test`, `npm run test:e2e`가 모두 통과한다.
- 실제 카카오 로그인으로 모임 만들기 → 팀원 붙여넣기(동명이인 포함) → 초대 링크로 다른 계정 합류 → 나는 누구? 연결까지 한 번 직접 확인한다(Task 5 Step 5의 카카오 앱 설정 필요).
