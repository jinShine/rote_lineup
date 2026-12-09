import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { seedAttendees, seedPlayers } from "./helpers/db";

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
