import { devices, expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { addMember, readGoals, seedAttendees, seedPlayers } from "./helpers/db";

// 득점 기록 화면(설계 §5.2): 10명 → 5대5 두 팀(벤치 없음), 추첨까지 끝낸 경기
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우"];
const STASHED = "연결이 끊겨 기기에 보관했어요. 연결되면 다시 보내요";

test.use({ viewport: { width: 390, height: 844 } });

async function setupScore(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  return { teamId, gameId, href: `/t/${teamId}/g/${gameId}/score` };
}

const score = (page: Page) => page.getByTestId("score");
const firstChip = (page: Page) => page.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^1Q/ });

// [＋ A 골] → 시트의 첫 선수(그 쿼터 필드 선수)를 고른다. 고른 이름을 돌려준다
async function scoreA(page: Page): Promise<string> {
  await page.getByRole("button", { name: /A팀 골/ }).click();
  const sheet = page.getByRole("dialog", { name: "A팀 골 · 누가 넣었나요?" });
  const first = sheet.getByRole("button").first();
  const name = (await first.textContent())!.trim();
  await first.click();
  return name;
}

test("라인업 [득점 기록 →] → A 골 기록 → 토스트·점수·칩·DB 한 건", async ({ page }) => {
  const { teamId, gameId } = await setupScore("득점 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.getByRole("link", { name: "득점 기록 →" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/score`);
  await expect(page.getByRole("heading", { name: "득점 기록" })).toBeVisible();
  await expect(score(page)).toHaveText("0 : 0");
  await expect(page.getByText("아직 기록이 없어요")).toBeVisible();

  const name = await scoreA(page);
  await expect(page.getByText(`A팀 골 · ${name}`)).toBeVisible();
  await expect(score(page)).toHaveText("1 : 0");
  await expect(firstChip(page)).toContainText("1:0");
  await expect.poll(async () => (await readGoals(gameId)).length).toBe(1);
  expect((await readGoals(gameId))[0]).toEqual({ order: 0, side: "A", scorer: name, voided: false, dup: false });
  // 새로고침해도 그대로(서버 값)
  await page.reload();
  await expect(score(page)).toHaveText("1 : 0");
  await expect(page.getByText(/님 기록 · 방금/)).toBeVisible();
});

test("[무효] → 점수 0 : 0, \"무효\"; [복구] → 1 : 0", async ({ page }) => {
  const { gameId, href } = await setupScore("무효 FC");
  await addGoalAs("owner", gameId, { order: 0, side: "A", scorer: null, agoSeconds: 120 });
  await loginAs(page, "owner");
  await page.goto(href);
  await expect(score(page)).toHaveText("1 : 0");
  await expect(page.getByText("득점자 모름")).toBeVisible();
  await expect(page.getByText(/님 기록 · 2분 전/)).toBeVisible();

  await page.getByRole("button", { name: "무효", exact: true }).click();
  await expect(score(page)).toHaveText("0 : 0");
  await expect(page.getByText("무효", { exact: true })).toBeVisible();
  await expect.poll(async () => (await readGoals(gameId))[0].voided).toBe(true);

  await page.getByRole("button", { name: "복구" }).click();
  await expect(score(page)).toHaveText("1 : 0");
  await expect(page.getByRole("button", { name: "무효", exact: true })).toBeVisible();
  await expect.poll(async () => (await readGoals(gameId))[0].voided).toBe(false);
});

test("끊긴 동안 골 → \"전송 대기\", 다시 연결 → DB에 한 번", async ({ page, context }) => {
  const { gameId, href } = await setupScore("끊김 득점 FC");
  await loginAs(page, "owner");
  await page.goto(href);
  await expect(page.getByText("저장됨")).toBeVisible();

  await context.setOffline(true);
  await scoreA(page);
  await expect(page.getByText(STASHED)).toBeVisible();
  await expect(page.getByText("전송 대기")).toBeVisible();
  await expect(page.getByText("오프라인 · 1건 대기")).toBeVisible();
  // 대기 골도 점수에 들어간다
  await expect(score(page)).toHaveText("1 : 0");
  expect(await readGoals(gameId)).toHaveLength(0);

  await context.setOffline(false);
  await expect(page.getByText("보관해 둔 1건을 저장했어요")).toBeVisible();
  await expect(page.getByText("전송 대기")).toHaveCount(0);
  await expect(page.getByText("저장됨")).toBeVisible();
  await expect.poll(async () => (await readGoals(gameId)).length).toBe(1);
  // 재전송·새로고침 뒤에도 한 건
  await page.reload();
  await expect(score(page)).toHaveText("1 : 0");
  expect(await readGoals(gameId)).toHaveLength(1);
});

test("두 멤버가 30초 안에 A 골 → 늦은 기록에 \"중복일 수 있어요\"", async ({ page, browser }) => {
  const { teamId, gameId, href } = await setupScore("중복 FC");
  await addMember(teamId, "member@rote.test", "member");
  await loginAs(page, "owner");
  await page.goto(href);
  await expect(page.getByText("저장됨")).toBeVisible();

  const other = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 } });
  const memberPage = await other.newPage();
  try {
    await loginAs(memberPage, "member");
    await memberPage.goto(href);
    await expect(memberPage.getByText("저장됨")).toBeVisible();

    await scoreA(page);
    await expect.poll(async () => (await readGoals(gameId)).length).toBe(1);
    // 먼저 기록한 골이 다른 멤버 화면에도 바로 보인다(scored 신호)
    await expect(score(memberPage)).toHaveText("1 : 0");

    await scoreA(memberPage);
    await expect.poll(async () => (await readGoals(gameId)).map((g) => g.dup)).toEqual([false, true]);
    await expect(memberPage.getByText("중복일 수 있어요")).toHaveCount(1);
    await expect(page.getByText("중복일 수 있어요")).toHaveCount(1);
    await expect(score(page)).toHaveText("2 : 0");
  } finally {
    await other.close();
  }
});

test("[0:0 무승부로 기록] → \"0:0 무승부로 기록됨\" → [취소]", async ({ page }) => {
  const { href } = await setupScore("무승부 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  await page.getByRole("button", { name: "0:0 무승부로 기록" }).click();
  await expect(page.getByText("0:0 무승부로 기록됨")).toBeVisible();
  await expect(firstChip(page)).toContainText("0:0");
  // 새로고침해도 표시가 남는다(서버 값)
  await page.reload();
  await expect(page.getByText("0:0 무승부로 기록됨")).toBeVisible();

  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("button", { name: "0:0 무승부로 기록" })).toBeVisible();
  await expect(page.getByText("0:0 무승부로 기록됨")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "0:0 무승부로 기록" })).toBeVisible();
});
