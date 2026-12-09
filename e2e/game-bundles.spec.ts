import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { bundleAs, createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { excludeAttendees, readBundles, seedAttendees, seedPlayers } from "./helpers/db";

const SIX = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤"];
const EIGHT = [...SIX, "윤서아", "한지민"];

async function setupGame(name: string, attendees: string[]) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, EIGHT);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, attendees);
  return { teamId, gameId };
}

// 추첨 화면에서 그 이름이 들어 있는 팀 라벨
async function teamOf(page: Page, name: string) {
  for (const label of ["A", "B", "C"]) {
    const group = page.getByRole("group", { name: `${label}팀` });
    if ((await group.count()) === 0) continue;
    if ((await group.locator(`[data-name="${name}"]`).count()) > 0) return label;
  }
  return null;
}

test("게스트를 '같이 온 사람'과 함께 추가하면 둘 다 🔗1이고, 추첨하면 같은 팀이다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 게스트 FC", ["김민수", "이준호", "박서진"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "게스트 추가" }).click();
  const sheet = page.getByRole("dialog", { name: "게스트 추가" });
  await expect(sheet.getByLabel("같이 온 사람 (선택)")).toHaveValue("");
  await sheet.getByLabel("이름").fill("홍길동");
  await sheet.getByLabel("같이 온 사람 (선택)").selectOption({ label: "김민수" });
  await sheet.getByRole("button", { name: "추가" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(page.getByRole("checkbox", { name: /김민수/ })).toContainText("🔗1");
  await expect(page.getByRole("region", { name: /^게스트/ }).getByText("🔗1")).toBeVisible();
  await expect(page.getByText("묶음 1 · 김민수, 홍길동")).toBeVisible();
  expect(await readBundles(gameId)).toMatchObject({ 김민수: 1, 홍길동: 1, 이준호: null });

  await page.getByRole("link", { name: "팀 추첨하기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
  await expect(page.locator('[data-name="홍길동"]')).toContainText("🔗1");
  expect(await teamOf(page, "김민수")).toBe(await teamOf(page, "홍길동"));
});

test("팀원 3명을 시트로 묶으면 다시 추첨해도 늘 같은 팀이다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 셋 FC", SIX);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "🔗 같은 팀으로 묶기" }).click();
  const sheet = page.getByRole("dialog", { name: "같은 팀으로 묶기" });
  for (const name of ["김민수", "이준호", "박서진"]) await sheet.getByRole("checkbox", { name: new RegExp(name) }).click();
  await sheet.getByRole("button", { name: "3명 묶기" }).click();
  await expect(page.getByText("3명을 같은 팀으로 묶었어요")).toBeVisible();
  await expect(page.getByText("묶음 1 · 김민수, 박서진, 이준호")).toBeVisible();

  await page.getByRole("link", { name: "팀 추첨하기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
  for (let i = 0; i < 3; i++) {
    await expect(page.getByRole("group", { name: "A팀" }).getByText("3명")).toBeVisible();
    const t = await teamOf(page, "김민수");
    expect(await teamOf(page, "이준호")).toBe(t);
    expect(await teamOf(page, "박서진")).toBe(t);
    await page.getByRole("button", { name: "↻ 다시 추첨" }).click();
  }
});

test("2팀 6명에서 2+2+2로 묶으려 하면 안내하고 저장하지 않는다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 쏠림 FC", SIX);
  await bundleAs("owner", gameId, ["김민수", "이준호"]);
  await bundleAs("owner", gameId, ["박서진", "최유리"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "🔗 같은 팀으로 묶기" }).click();
  const sheet = page.getByRole("dialog", { name: "같은 팀으로 묶기" });
  await sheet.getByRole("checkbox", { name: /정하늘/ }).click();
  await sheet.getByRole("checkbox", { name: /강도윤/ }).click();
  await expect(sheet.getByText("이렇게 묶으면 2팀을 고르게 나눌 수 없어요")).toBeVisible();
  await expect(sheet.getByText("묶음 크기 때문에 인원이 한쪽으로 쏠려요")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "2명 묶기" })).toBeDisabled();

  const db = await readBundles(gameId);
  expect(db.정하늘).toBeNull();
  expect(db.강도윤).toBeNull();
});

test("묶음의 한 사람을 참석에서 빼면 남은 사람의 배지도 사라진다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 해제 FC", ["김민수", "이준호", "박서진", "최유리"]);
  await bundleAs("owner", gameId, ["김민수", "이준호"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  const lee = page.getByRole("checkbox", { name: /이준호/ });
  await expect(lee).toContainText("🔗1");
  await page.getByRole("checkbox", { name: /김민수/ }).click();
  await expect(lee).not.toContainText("🔗");
  await expect.poll(async () => (await readBundles(gameId)).이준호).toBeNull();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /이준호/ })).not.toContainText("🔗");
});

test("설정에서 3팀으로 바꿔 묶음이 너무 커지면 참석자 화면이 경고하고 추첨을 막는다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 팀수 FC", SIX);
  await bundleAs("owner", gameId, ["김민수", "이준호", "박서진"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);
  await expect(page.getByRole("link", { name: "팀 추첨하기" })).toBeVisible();

  await page.getByRole("link", { name: "설정" }).click();
  await page.getByRole("button", { name: /^3팀/ }).click();
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend`);

  await expect(page.getByText("묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요")).toBeVisible();
  await expect(page.getByRole("button", { name: "팀 추첨하기" })).toBeDisabled();

  // 추첨 화면에 바로 들어와도 같은 판정으로 막는다
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);
  await expect(page.getByText("묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요")).toBeVisible();
  await expect(page.getByRole("group", { name: "A팀" })).toHaveCount(0);
  await page.getByRole("link", { name: "참석자 화면으로" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend`);

  // [풀기]로 풀면 다시 추첨할 수 있다
  await page.getByRole("button", { name: "묶음 1 풀기" }).click();
  await expect(page.getByText("묶음 1을 풀었어요")).toBeVisible();
  await expect(page.getByRole("link", { name: "팀 추첨하기" })).toBeVisible();
});

test("추첨 뒤 참석자가 제외돼 묶음이 고르지 않게 돼도 확정된 팀은 그대로 보이고 다시 추첨·저장할 수 있다", async ({ page }) => {
  const { teamId, gameId } = await setupGame("묶음 확정 FC", EIGHT);
  // 2팀 8명에 4명 묶음은 가능(한 팀 최대 4명)
  await bundleAs("owner", gameId, ["김민수", "이준호", "박서진", "최유리"]);
  await drawGameAs("owner", gameId);
  // 묶이지 않은 2명을 제외 → 6명, 한 팀 최대 3명이라 묶음 4명은 고르게 나눌 수 없다
  await excludeAttendees(gameId, ["윤서아", "한지민"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/draw`);

  await expect(page.getByRole("group", { name: "A팀" })).toBeVisible();
  await expect(page.getByText("묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요")).toHaveCount(0);

  // [다시 추첨]이 막다른 길이 되지 않는다(묶음 없이 뽑는다)
  await page.getByRole("button", { name: "↻ 다시 추첨" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "다시 추첨" }).click();
  await expect(page.getByRole("group", { name: "A팀" }).getByText("3명")).toBeVisible();
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/lineup?from=draw`);
});
