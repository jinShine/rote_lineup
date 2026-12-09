import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { readDraw, seedAttendees, seedPlayers } from "./helpers/db";

const NAMES = ["김민수", "이준호", "박서진", "최유리"];

async function setupGame(name: string, attendees = NAMES) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  if (attendees.length > 0) await seedAttendees(gameId, teamId, attendees);
  return { teamId, gameId };
}

// 화면의 팀 카드에서 팀별 이름 목록을 읽는다
async function screenTeams(page: Page) {
  // evaluateAll은 기다리지 않으므로 팀 카드가 보일 때까지 먼저 기다린다
  await expect(page.getByRole("group", { name: "A팀" }).getByRole("button").first()).toBeVisible();
  const read = async (label: string) =>
    page
      .getByRole("group", { name: `${label}팀` })
      .getByRole("button")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));
  return { A: await read("A"), B: await read("B") };
}

test("4명 2팀 추첨 → 이름 교환 → [라인업 짜기]로 팀 배정과 모든 쿼터 배치가 저장된다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("추첨 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);

  await expect(page.getByRole("heading", { name: "팀 추첨" })).toBeVisible();
  await expect(page.getByText("이름을 눌러 다른 팀 선수와 바꿀 수 있어요")).toBeVisible();
  await expect(page.getByRole("group", { name: "A팀" }).getByText("2명")).toBeVisible();
  await expect(page.getByRole("group", { name: "B팀" }).getByText("2명")).toBeVisible();
  await expect(page.getByText("이름 두 개를 차례로 누르면 서로 바꿀 수 있어요")).toBeVisible();

  // A팀 첫 사람과 B팀 첫 사람을 바꾼다
  const before = await screenTeams(page);
  await page.getByRole("button", { name: new RegExp(`^${before.A[0]}`) }).click();
  await expect(page.getByText("선택됨")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^${before.B[0]}`) }).click();
  const after = await screenTeams(page);
  expect(after.A).toEqual([before.B[0], before.A[1]]);
  expect(after.B).toEqual([before.A[0], before.B[1]]);

  // 저장 전에는 DB에 아무것도 없다
  expect((await readDraw(gameId)).placementCount).toBe(0);

  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup?from=draw`);

  const db = await readDraw(gameId);
  expect(Object.entries(db.teamOf).filter(([, t]) => t === "A").map(([n]) => n).sort()).toEqual([...after.A].sort());
  expect(Object.entries(db.teamOf).filter(([, t]) => t === "B").map(([n]) => n).sort()).toEqual([...after.B].sort());
  expect(db.matchCount).toBeGreaterThan(0);
  expect(db.placementCount).toBe(db.matchCount * 4);
});

test("확정된 추첨은 그대로 보이고, [다시 추첨]·이름 교환을 취소하면 아무것도 바뀌지 않는다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("재추첨 FC");
  await drawGameAs("owner", gameId);
  const saved = await readDraw(gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);

  const shown = await screenTeams(page);
  expect([...shown.A].sort()).toEqual(Object.keys(saved.teamOf).filter((n) => saved.teamOf[n] === "A").sort());
  // 확정된 추첨은 애니메이션 없이 보여준다
  await expect(page.locator(".drop-in, .ladder-line")).toHaveCount(0);

  const confirmText = `다시 추첨하면 모든 쿼터(${saved.matchCount}개)의 배치가 처음으로 돌아가요.`;
  await page.getByRole("button", { name: "↻ 다시 추첨" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(confirmText)).toBeVisible();
  await sheet.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await screenTeams(page)).toEqual(shown);

  await page.getByRole("button", { name: new RegExp(`^${shown.A[0]}`) }).click();
  await expect(page.getByRole("dialog").getByText(confirmText)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "취소" }).click();
  await expect(page.getByText("선택됨")).toHaveCount(0);

  await page.reload();
  expect(await screenTeams(page)).toEqual(shown);
  expect(await readDraw(gameId)).toEqual(saved);
});

test("참석자 화면에서 추첨을 되돌리면 참석자를 다시 고를 수 있다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("되돌리기 FC");
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await expect(page.getByText("추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요")).toBeVisible();
  await page.getByRole("button", { name: "추첨 되돌리고 참석자 바꾸기" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/다시 추첨하면 모든 쿼터\(\d+개\)의 배치가 처음으로 돌아가요\./)).toBeVisible();
  await sheet.getByRole("button", { name: "추첨 되돌리기" }).click();

  await expect(page).toHaveURL(new RegExp(`/t/${teamId}/g/${gameId}/attend$`));
  await expect(page.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true");
  const db = await readDraw(gameId);
  expect(Object.values(db.teamOf).every((t) => t === null)).toBe(true);
  expect(db.placementCount).toBe(0);
});

test("참석자가 팀 수 × 2명보다 적으면 추첨하지 않고 참석자 화면으로 안내한다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("부족 FC", ["김민수", "이준호", "박서진"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);

  await expect(page.getByText("2팀으로 나누려면 참석자가 4명 이상 필요해요. 지금 3명이에요.")).toBeVisible();
  await expect(page.getByRole("button", { name: "라인업 짜기" })).toHaveCount(0);
  await page.getByRole("link", { name: "참석자 고르기로" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend`);
});
