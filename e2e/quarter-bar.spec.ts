import { expect, test, type Locator } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { seedAttendees, seedPlayers } from "./helpers/db";

const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우"];

test.use({ viewport: { width: 360, height: 740 } });

// 고른 칩이 쿼터 바 안에 다 보이는지
async function selectedChipInView(nav: Locator) {
  return nav.evaluate((n) => {
    const chip = n.querySelector('[aria-current="true"]')!;
    const nr = n.getBoundingClientRect();
    const cr = chip.getBoundingClientRect();
    return cr.left >= nr.left && cr.right <= nr.right;
  });
}

async function setup(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, periods: 6 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  return { teamId, gameId };
}

test("1Q를 고른 채 [추가]를 눌렀다 끊긴 뒤, 1Q는 두고 순서를 바꾸면 1Q 칩이 다시 보인다", async ({ page, context }) => {
  const { teamId, gameId } = await setup("쿼터 바 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  const nav = page.getByRole("navigation", { name: "쿼터 목록" });
  await expect(nav.getByRole("button", { name: /^1Q/ })).toHaveAttribute("aria-current", "true");

  // 오른쪽 끝의 [추가]까지 바를 밀어 누른다. 끊겨 있어 추가되지 않는다
  await context.setOffline(true);
  await nav.getByRole("button", { name: "＋ 쿼터 추가" }).click();
  await context.setOffline(false);
  expect(await selectedChipInView(nav)).toBe(false);

  // 2Q·3Q만 바꾼다(1Q는 그대로 첫 번째)
  await page.getByRole("button", { name: "대진 순서 바꾸기" }).click();
  const sheet = page.getByRole("dialog", { name: "대진 순서 바꾸기" });
  await sheet.getByRole("button", { name: "2Q 아래로" }).click();
  await sheet.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText("대진 순서를 바꿨어요")).toBeVisible();
  await expect(nav.getByRole("button", { name: /^1Q/ })).toHaveAttribute("aria-current", "true");
  await expect.poll(() => selectedChipInView(nav)).toBe(true);
});

test("넓은 화면에서 6Q를 고른 뒤 좁아지면(회전) 6Q 칩이 계속 보인다", async ({ page }) => {
  const { teamId, gameId } = await setup("쿼터 바 회전 FC");
  await page.setViewportSize({ width: 800, height: 740 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  const nav = page.getByRole("navigation", { name: "쿼터 목록" });
  await nav.getByRole("button", { name: /^6Q/ }).click();
  await expect(nav.getByRole("button", { name: /^6Q/ })).toHaveAttribute("aria-current", "true");

  await page.setViewportSize({ width: 360, height: 740 });
  await expect.poll(() => selectedChipInView(nav)).toBe(true);
  // 페이지는 세로로 움직이지 않는다
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
