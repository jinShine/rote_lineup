import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { readGoals, readPlacements, seedAttendees, seedPlayers, updatePlacement } from "./helpers/db";

// 15명 → 5대5 세 팀(A·B·C), 쿼터 3개: 1Q A·B, 2Q B·C, 3Q A·C
const NAMES = [
  "김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후",
  "한예린", "오시우", "서하준", "신유나", "조은우", "배수아", "문태오",
];

const chips = (page: Page) => page.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^\d+Q/ });
// 칩의 팀 배지 글자(예: "AB")
const chipTeams = async (page: Page) =>
  Promise.all((await chips(page).all()).map(async (c) => (await c.getByRole("img").allTextContents()).join("")));

test("대진 순서: 1Q와 3Q를 바꾸면 새로고침해도 칩 순서와 각 쿼터의 배치가 유지된다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "순서 바꾸기 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 3, format: 5, periods: 3 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);

  // 3Q(A vs C)에만 있는 표시: C팀 한 명을 벤치로
  const before = await readPlacements(gameId);
  const marked = before.find((p) => p.order === 2 && p.label === "C" && p.role === "field")!;
  await updatePlacement(gameId, 2, marked.name, { role: "bench", position_label: null });
  const snapshot = async () =>
    (await readPlacements(gameId))
      .map((p) => `${p.order}|${p.name}|${p.role}|${p.pos}|${p.x}|${p.d}`)
      .sort();
  const old = await readPlacements(gameId);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  expect(await chipTeams(page)).toEqual(["AB", "BC", "AC"]);

  await page.getByRole("button", { name: "대진 순서 바꾸기" }).click();
  const sheet = page.getByRole("dialog", { name: "대진 순서 바꾸기" });
  await expect(sheet.getByText("C팀 쉬어요")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "저장" })).toBeDisabled();

  // 3Q 카드의 ≡ 손잡이를 맨 위로 끈다 → 3Q·1Q·2Q
  const items = sheet.getByRole("listitem");
  const handle = items.nth(2).getByTestId("order-handle");
  const hb = (await handle.boundingBox())!;
  const top = (await items.nth(0).boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, top.y + 4, { steps: 10 });
  await page.mouse.up();
  await expect(items.nth(0)).toContainText("원래 3Q");
  // 2Q가 된 원래 1Q를 아래로 → 3Q·2Q·1Q
  await sheet.getByRole("button", { name: "2Q 아래로" }).click();
  await expect(items.nth(2)).toContainText("원래 1Q");
  await sheet.getByRole("button", { name: "저장" }).click();

  await expect(page.getByText("대진 순서를 바꿨어요")).toBeVisible();
  await expect(sheet).toHaveCount(0);
  expect(await chipTeams(page)).toEqual(["AC", "BC", "AB"]);

  // DB: 배치는 쿼터와 함께 이동(1Q ↔ 3Q), 나머지 값은 그대로
  const moved = old.map((p) => ({ ...p, order: p.order === 0 ? 2 : p.order === 2 ? 0 : p.order }));
  await expect.poll(snapshot).toEqual(moved.map((p) => `${p.order}|${p.name}|${p.role}|${p.pos}|${p.x}|${p.d}`).sort());

  await page.reload();
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  expect(await chipTeams(page)).toEqual(["AC", "BC", "AB"]);
  // 새 1Q(원래 3Q)에는 벤치로 옮긴 그 선수가 벤치에 있다
  await expect(chips(page).first()).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${marked.name},`) })).toBeVisible();
  // 새 3Q(원래 1Q, A vs B)에는 C팀 선수가 없고 벤치도 비어 있다
  await chips(page).nth(2).click();
  await expect(page.getByTestId("pitch").getByRole("button", { name: new RegExp(`^${marked.name},`) })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "벤치" })).toHaveCount(0);
});

test("기록 있는 1Q를 옮기면 확인 시트 → [옮기기] → 골이 대진과 함께 이동", async ({ page }) => {
  const teamId = await createTeamAs("owner", "기록 순서 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 3, format: 5, periods: 3 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  // 1Q(A vs B)에 골 2개
  await addGoalAs("owner", gameId, { order: 0, side: "A", scorer: null });
  await addGoalAs("owner", gameId, { order: 0, side: "B", scorer: null });

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();

  await page.getByRole("button", { name: "대진 순서 바꾸기" }).click();
  const sheet = page.getByRole("dialog", { name: "대진 순서 바꾸기" });
  await sheet.getByRole("button", { name: "1Q 아래로" }).click();
  await sheet.getByRole("button", { name: "저장" }).click();

  // 저장 전에 확인: [취소]하면 바꾼 순서 그대로 순서 편집으로 돌아온다
  const confirm = page.getByRole("dialog", { name: "기록이 있는 경기예요" });
  await expect(confirm.getByText("득점 기록도 대진과 함께 옮겨져요. 옮길까요?")).toBeVisible();
  await confirm.getByRole("button", { name: "취소" }).click();
  await expect(sheet.getByRole("listitem").nth(1)).toContainText("원래 1Q");
  expect((await readGoals(gameId)).map((g) => g.order)).toEqual([0, 0]);

  await sheet.getByRole("button", { name: "저장" }).click();
  await confirm.getByRole("button", { name: "옮기기" }).click();
  await expect(page.getByText("대진 순서를 바꿨어요")).toBeVisible();
  expect(await chipTeams(page)).toEqual(["BC", "AB", "AC"]);
  // 골은 쿼터(대진)와 함께 2Q로
  await expect.poll(async () => (await readGoals(gameId)).map((g) => `${g.order}${g.side}`)).toEqual(["1A", "1B"]);
});
