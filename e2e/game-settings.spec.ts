import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { listAttendeeNames, markPublished, readGame, readPlacements, seedAttendees, seedPlayers } from "./helpers/db";

// 14명 → 7대7 두 팀, 팀마다 7명(벤치 없음)
const NAMES = [
  "김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아",
  "임지후", "한예린", "오시우", "서하준", "신유나", "장도현", "배수아",
];

test("7대7 라인업에서 5대5로 바꾸면 쿼터·팀마다 필드 5 + 벤치 2, 참석자 수는 그대로", async ({ page }) => {
  const teamId = await createTeamAs("owner", "설정 인원 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 7 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  const before = await readGame(gameId);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.getByRole("link", { name: "설정" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);

  await expect(page.getByRole("heading", { name: "경기 설정" })).toBeVisible();
  await expect(page.getByRole("button", { name: "축구" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^3팀/ })).toBeDisabled();
  await expect(page.getByText("종목과 팀 수는 다시 추첨하면 바꿀 수 있어요")).toBeVisible();
  await expect(page.getByRole("button", { name: "7대7" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "5대5" }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup`);
  await expect(page.getByText("설정을 저장했어요")).toBeVisible();
  // 벤치 줄: 팀마다 2명
  await expect(page.getByRole("group", { name: "벤치" }).getByRole("button")).toHaveCount(4);

  const after = await readGame(gameId);
  expect(after.format).toBe(5);
  expect(after.pairs).toEqual(before.pairs);
  const rows = await readPlacements(gameId);
  for (let order = 0; order < after.pairs.length; order++) {
    for (const label of ["A", "B"]) {
      const team = rows.filter((r) => r.order === order && r.label === label);
      expect(team.filter((r) => r.role === "field")).toHaveLength(5);
      expect(team.filter((r) => r.role === "bench")).toHaveLength(2);
    }
  }
  expect(await listAttendeeNames(gameId)).toHaveLength(NAMES.length);
});

test("시간을 줄여도 쿼터를 지우지 않고, 저장하면 참석자 화면으로 돌아간다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "설정 시간 FC");
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  const before = await readGame(gameId);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);
  await page.getByRole("link", { name: "설정" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);

  const n = before.pairs.length;
  await expect(page.getByText(`지금 ${n}쿼터 · 추천 ${n}쿼터`)).toBeVisible();
  // 추첨 전에는 종목·팀 수를 바꿀 수 있다
  await expect(page.getByRole("button", { name: "축구" })).toBeEnabled();
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "대관 시간 줄이기" }).click();
  await expect(page.getByText(`지금 ${n}쿼터 · 추천 3쿼터`)).toBeVisible();

  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend`);
  await expect(page.getByText("설정을 저장했어요")).toBeVisible();
  expect((await readGame(gameId)).pairs).toHaveLength(n);
});

test("추첨 전 팀 수를 3팀으로 바꾸면 세 팀 대진으로 쿼터를 다시 만든다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "설정 팀수 FC");
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/settings`);
  await page.getByRole("button", { name: /^3팀/ }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend`);

  const game = await readGame(gameId);
  expect(game.team_count).toBe(3);
  expect(game.sides).toEqual(["A", "B", "C"]);
  expect(game.pairs).toEqual([["A", "B"], ["B", "C"], ["A", "C"], ["A", "B"], ["B", "C"], ["A", "C"]]);
});

test("게시된 라인업에서 시간만 바꿔도 돌아온 라인업에 '게시 안 된 변경'이 보인다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "설정 게시 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 7 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  await markPublished(gameId);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  const bar = page.getByRole("region", { name: "게시" });
  await expect(bar).toContainText("✓ 최신 라인업이 게시됐어요");

  // 2Q를 고른 채로 설정에 다녀온다(라인업 화면은 Activity로 보존된다)
  await page.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^2Q/ }).click();
  await page.getByRole("link", { name: "설정" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);
  await page.getByRole("button", { name: "쿼터당 늘리기" }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup`);

  await expect(bar).toContainText("게시 안 된 변경 1개");
  await expect(page.getByText("2Q · 16분")).toBeVisible();
});

test("설정을 저장하고 다시 들어와 한 번 더 저장할 수 있다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "설정 두 번 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 7 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);

  // 첫 저장: 7대7 → 6대6
  await page.getByRole("link", { name: "설정" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);
  await page.getByRole("button", { name: "6대6" }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup`);
  await expect.poll(async () => (await readGame(gameId)).format).toBe(6);

  // 다시 들어오면(Activity로 보존된 설정 화면) 저장된 값이 보이고 [저장]이 활성이다
  await page.getByRole("link", { name: "설정" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings`);
  await expect(page.getByRole("button", { name: "6대6" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "저장" })).toBeEnabled();
  await page.getByRole("button", { name: "5대5" }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup`);
  await expect.poll(async () => (await readGame(gameId)).format).toBe(5);
});
