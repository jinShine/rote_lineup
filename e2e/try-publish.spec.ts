import { expect, test, type Page } from "@playwright/test";
import { listPlayerNames, readEvents, readGame, readPlacements, readTeamName } from "./helpers/db";
import { loginAs } from "./helpers/login";

// 짜보기 초안 → 로그인 → /try/publish에서 모임 만들고 게시. 실제 카카오로 가지 않는다(로그인은 loginAs)
test.use({ viewport: { width: 390, height: 844 } });

const NAMES = ["김민수", "이준호", "박지훈", "최성민", "정우진", "한도윤", "오세훈", "강태현", "윤재석", "임현우"];
const DRAFT_KEY = "rote:draft:v1";
const LINEUP_URL = /\/t\/([0-9a-f-]{36})\/g\/([0-9a-f-]{36})\/lineup$/;

type StoredDraft = {
  players: { key: string; name: string }[];
  teams: Record<string, string[]>;
  matches: { slots: { attendeeId: string; role: string }[] }[];
};
const readDraft = (page: Page) =>
  page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "null"), DRAFT_KEY) as Promise<StoredDraft>;

// 4대4(팀마다 벤치 1명)로 10명 초안을 배치 단계까지 짠다
async function draftLineup(page: Page) {
  await page.goto("/try");
  await page.getByRole("button", { name: "4대4" }).click();
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByRole("textbox", { name: "붙여넣기" }).fill(NAMES.join("\n"));
  await page.getByRole("button", { name: "팀 추첨" }).click();
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await expect(page.getByRole("button", { name: /^1Q/ })).toBeVisible();
}

// 짜보기 → 게시 → 보기 링크 시트까지. 팀·경기 id를 돌려준다
async function publishTried(page: Page, teamName: string) {
  await draftLineup(page);
  await loginAs(page, "owner");
  await page.goto("/try/publish");
  await page.getByLabel("모임 이름").fill(teamName);
  await page.getByRole("button", { name: "모임 만들고 게시하기" }).click();
  await expect(page).toHaveURL(LINEUP_URL);
  const [, teamId, gameId] = page.url().match(LINEUP_URL)!;
  return { teamId, gameId };
}

test("짜보기 → [게시하기] 시트 → 로그인 → /try/publish → 모임 만들고 게시 → 라인업·공유 시트·DB", async ({ page }) => {
  await draftLineup(page);

  // 1Q A팀 첫 필드 선수와 벤치 선수를 바꾼다
  const before = await readDraft(page);
  const nameOf = new Map(before.players.map((p) => [p.key, p.name]));
  const teamA = new Set(before.teams.A);
  const q0 = before.matches[0].slots.filter((s) => teamA.has(s.attendeeId));
  const field = nameOf.get(q0.find((s) => s.role === "field")!.attendeeId)!;
  const bench = nameOf.get(q0.find((s) => s.role === "bench")!.attendeeId)!;
  await page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${bench},`) }).click();
  await page.getByRole("dialog", { name: bench }).getByRole("button", { name: /선수 교체/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${field}`) }).click();
  await expect(page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${field},`) })).toBeVisible();
  const after = await readDraft(page);
  const roleIn = (d: StoredDraft, name: string) => {
    const key = d.players.find((p) => p.name === name)!.key;
    return d.matches[0].slots.find((s) => s.attendeeId === key)!.role;
  };
  expect([roleIn(after, field), roleIn(after, bench)]).toEqual(["bench", "field"]);

  // 비로그인 [게시하기] → 로그인 시트
  await page.getByRole("button", { name: "게시하기" }).click();
  await expect(page.getByRole("dialog", { name: "게시하려면 로그인이 필요해요" })).toBeVisible();

  // 카카오 왕복 대신: 쿠키로 로그인하고 전체 페이지 이동
  await loginAs(page, "owner");
  await page.goto("/try/publish");
  await expect(page.getByRole("heading", { name: "모임 만들기" })).toBeVisible();
  await expect(page.getByText(/^10명 · 2팀 · /)).toBeVisible();
  const teamName = `짜보기 ${Date.now()}`;
  await page.getByLabel("모임 이름").fill(teamName);
  await page.getByRole("button", { name: "모임 만들고 게시하기" }).click();

  await expect(page).toHaveURL(LINEUP_URL);
  const [, teamId, gameId] = page.url().match(LINEUP_URL)!;
  await expect(page.getByText("모임을 만들고 게시했어요")).toBeVisible();
  const sheet = page.getByRole("dialog", { name: "보기 링크" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("링크 주소")).toHaveValue(/\/s\/[0-9a-f]{32}$/);

  expect(await readTeamName(teamId)).toBe(teamName);
  expect(await listPlayerNames(teamId)).toEqual([...NAMES].sort());
  expect((await readGame(gameId)).status).toBe("published");
  const q0rows = (await readPlacements(gameId)).filter((p) => p.order === 0);
  expect(q0rows.find((p) => p.name === field)!.role).toBe("bench");
  expect(q0rows.find((p) => p.name === bench)!.role).toBe("field");
  expect(await readEvents(gameId)).toEqual(["game_published"]);
  expect(await page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY)).toBeNull();
});

test("비로그인으로 /try/publish → /?next=%2Ftry%2Fpublish", async ({ page }) => {
  await page.goto("/try/publish");
  await expect(page).toHaveURL(/\/\?next=%2Ftry%2Fpublish$/);
});

test('초안 없이 /try/publish → "짜 둔 라인업이 없어요" → [새로 짜보기] → /try', async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/try/publish");
  await expect(page.getByText("짜 둔 라인업이 없어요")).toBeVisible();
  await page.getByRole("link", { name: "새로 짜보기" }).click();
  await expect(page).toHaveURL(/\/try$/);
  await expect(page.locator('[aria-current="step"]')).toContainText("설정");
});

test("게시 뒤 새로고침하면 공유 시트가 다시 열리지 않는다", async ({ page }) => {
  await publishTried(page, `새로고침 ${Date.now()}`);
  await expect(page.getByRole("dialog", { name: "보기 링크" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^1Q A팀/ })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "보기 링크" })).toHaveCount(0);
  // 뒤로가기는 팀 홈
  await expect(page.getByRole("link", { name: "뒤로" })).toHaveAttribute("href", /^\/t\/[0-9a-f-]{36}$/);
});
