import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs, publishAs } from "./helpers/game";
import { excludeAttendees, readGoals, readShareToken, seedAttendees, seedPlayers } from "./helpers/db";

const FOUR = ["김민수", "이준호", "박서진", "최유리"];

async function setup(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, FOUR);
  const gameId = await createGameAs("owner", teamId);
  await seedAttendees(gameId, teamId, FOUR);
  return { teamId, gameId };
}

test("추첨된 경기 설정의 [🎲 팀 다시 추첨]은 추첨 화면으로 가고, 추첨 화면 [뒤로]는 설정으로 돌아온다", async ({ page }) => {
  const { teamId, gameId } = await setup("다시 추첨 입구 FC");
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/settings`);

  await expect(page.getByText("지금 참석자로 팀을 다시 나눠요. 라인업 배치는 새로 만들어져요")).toBeVisible();
  await page.getByRole("link", { name: "🎲 팀 다시 추첨" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw?from=settings`);
  // 확정된 팀이 그대로 보이고 [다시 추첨]으로 새로 뽑을 수 있다
  await expect(page.getByRole("group", { name: "A팀" })).toBeVisible();
  await expect(page.getByRole("button", { name: "↻ 다시 추첨" })).toBeVisible();

  await page.getByRole("link", { name: "뒤로" }).filter({ visible: true }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);
  await expect(page.getByRole("heading", { name: "경기 설정" })).toBeVisible();

  // 다시 들어가 새로 뽑고 [라인업 짜기] → 라인업(from=draw)
  await page.getByRole("link", { name: "🎲 팀 다시 추첨" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw?from=settings`);
  await page.getByRole("button", { name: "↻ 다시 추첨" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "다시 추첨" }).click();
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup?from=draw`);
});

test("추첨 전 경기 설정에는 [🎲 팀 다시 추첨]이 없고, 그냥 들어온 추첨 화면 [뒤로]는 참석자로 간다", async ({ page }) => {
  const { teamId, gameId } = await setup("추첨 전 설정 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/settings`);
  await expect(page.getByRole("heading", { name: "경기 설정" })).toBeVisible();
  await expect(page.getByRole("link", { name: "🎲 팀 다시 추첨" })).toHaveCount(0);

  await page.goto(`/t/${teamId}/g/${gameId}/draw`);
  await expect(page.getByRole("link", { name: "뒤로" })).toHaveAttribute("href", `/t/${teamId}/g/${gameId}/attend`);
});

test("추첨된 경기의 참석자 화면 하단 버튼은 [추첨 결과 보기 →]이고 확정된 팀을 보여준다", async ({ page }) => {
  const { teamId, gameId } = await setup("결과 보기 FC");
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await expect(page.getByRole("link", { name: "팀 추첨하기" })).toHaveCount(0);
  await page.getByRole("link", { name: "추첨 결과 보기 →" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
  await expect(page.getByRole("group", { name: "A팀" })).toBeVisible();
  await expect(page.getByRole("button", { name: "↻ 다시 추첨" })).toBeVisible();
});

test("추첨 뒤 제외로 참석자가 최소 인원보다 적어져도 추첨 화면은 확정된 팀을 보여주고 [라인업 짜기]로 갈 수 있다", async ({ page }) => {
  const { teamId, gameId } = await setup("제외 뒤 결과 FC");
  await drawGameAs("owner", gameId);
  // 2팀 4명 중 1명 제외 → 3명(최소 4명보다 적다)
  await excludeAttendees(gameId, ["최유리"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("link", { name: "추첨 결과 보기 →" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
  // 참석자 화면으로 되돌려 보내는 안내가 아니라 확정된 팀
  await expect(page.getByText("2팀으로 나누려면 참석자가 4명 이상 필요해요", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "A팀" })).toBeVisible();
  await expect(page.getByRole("group", { name: "B팀" })).toBeVisible();
  await expect(page.getByRole("button", { name: "최유리" })).toHaveCount(0);
  // 다시 추첨은 막고 이유를 글로 알린다
  await expect(page.getByRole("button", { name: "↻ 다시 추첨" })).toBeDisabled();
  await expect(page.getByText("참석자가 4명 이상이어야 다시 추첨할 수 있어요")).toBeVisible();
  // 라인업으로는 간다
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup?from=draw`);

  // 설정의 [🎲 팀 다시 추첨]도 같은 화면으로 간다(참석자 화면으로 되돌아가는 고리가 없다)
  await page.goto(`/t/${teamId}/g/${gameId}/settings`);
  await page.getByRole("link", { name: "🎲 팀 다시 추첨" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw?from=settings`);
  await expect(page.getByRole("group", { name: "A팀" })).toBeVisible();
});

test("골이 있는 경기 다시 추첨 → \"기록된 득점 2개가 지워져요\" → 진행 후 readGoals 비어 있고 열린 보기 링크 점수도 사라진다", async ({ page, browser }) => {
  const { teamId, gameId } = await setup("다시 추첨 골 FC");
  await drawGameAs("owner", gameId);
  await publishAs("owner", gameId);
  await addGoalAs("owner", gameId, { order: 0, side: "A", scorer: null });
  await addGoalAs("owner", gameId, { order: 0, side: "B", scorer: null });
  expect(await readGoals(gameId)).toHaveLength(2);

  // 로그인하지 않은 보기 화면을 열어 둔다: 1Q 칩에 1:1
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  const base = test.info().project.use.baseURL ?? "http://localhost:3000";
  await view.goto(`${base}/s/${await readShareToken(gameId)}`);
  const chip1 = view.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^1Q/ });
  await expect(chip1).toContainText("1:1");

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);
  await page.getByRole("button", { name: "↻ 다시 추첨" }).click();
  const sheet = page.getByRole("dialog", { name: "다시 추첨할까요?" });
  await expect(sheet.getByText("기록된 득점 2개가 지워져요")).toBeVisible();
  await sheet.getByRole("button", { name: "다시 추첨" }).click();
  await expect(sheet).toHaveCount(0);
  // 확인한 새 추첨은 [라인업 짜기]에서 저장된다(같은 팀이 나와도 저장한다)
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup?from=draw`);
  await expect.poll(() => readGoals(gameId)).toEqual([]);
  // 다시 추첨이 "점수 바뀜" 신호를 보낸다: 보기 화면이 새로고침 없이 지워진 골을 뺀다
  await expect(chip1).not.toContainText(":");
  await anon.close();
});
