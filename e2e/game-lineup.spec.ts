import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { readGame, readPlacements, readShareToken, seedAttendees, seedPlayers, updatePlacement } from "./helpers/db";

// 12명 → 5대5 두 팀, 팀마다 6명(쿼터마다 1명 벤치)
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우", "서하준", "신유나"];

async function setupLineup(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  return { teamId, gameId, href: `/t/${teamId}/g/${gameId}/lineup` };
}

const pitchToken = (page: Page, name: string) => page.getByTestId("pitch").getByRole("button", { name: new RegExp(`^${name},`) });
const quarterChips = (page: Page) => page.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^\d+Q/ });

async function center(page: Page, name: string) {
  const box = await pitchToken(page, name).boundingBox();
  if (!box) throw new Error(`token not visible: ${name}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("추첨 전이면 팀 추첨으로 보낸다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "라인업 전 FC");
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
});

test("선수를 끌어 놓으면 저장되고 새로고침해도 위치가 유지된다. 끌기 안내는 첫 끌기 뒤 다시 보이지 않는다", async ({ page }) => {
  const { gameId, href } = await setupLineup("드래그 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  await expect(quarterChips(page).first()).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("라인업을 다 짰으면 게시하세요")).toBeVisible();
  // 벤치 줄: 팀마다 1명
  await expect(page.getByRole("group", { name: "벤치" }).getByRole("button")).toHaveCount(2);

  const hint = page.getByText("선수를 끌어서 위치를 옮기고, 눌러서 교체·포지션을 바꿔요");
  await expect(hint).toBeVisible();

  const before = await readPlacements(gameId);
  // 홈(A)은 위쪽 진영. 수비수를 오른쪽 아래로 옮긴다(하프라인 안쪽)
  const target = before.find((p) => p.order === 0 && p.label === "A" && p.role === "field" && p.pos === "DF")!;
  const from = await center(page, target.name);
  const to = { x: from.x + 40, y: from.y + 50 };
  // 안내가 사라지면 경기장이 위로 올라가므로 위치는 경기장 기준으로 비교한다
  const pitchBefore = (await page.getByTestId("pitch").boundingBox())!;

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();

  // 탭이 아니므로 시트가 열리지 않는다
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!.x)
    .not.toBe(target.x);
  await expect(page.getByText("저장됨")).toBeVisible();
  const saved = (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!;
  expect(saved.role).toBe("field");
  expect(saved.pos).toBe(target.pos);
  expect(saved.d).not.toBe(target.d);

  await expect(hint).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  await expect(hint).toHaveCount(0);
  const after = await center(page, target.name);
  const pitchAfter = (await page.getByTestId("pitch").boundingBox())!;
  expect(Math.abs(after.x - pitchAfter.x - (to.x - pitchBefore.x))).toBeLessThan(3);
  expect(Math.abs(after.y - pitchAfter.y - (to.y - pitchBefore.y))).toBeLessThan(3);
});

test("선수 교체: 같은 팀 선수와 자리를 바꾸고, 이 쿼터 포지션만 바꾼다", async ({ page }) => {
  const { gameId, href } = await setupLineup("교체 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  const q0 = (await readPlacements(gameId)).filter((p) => p.order === 0);
  const [a, b] = q0.filter((p) => p.label === "A" && p.role === "field");
  const benchA = q0.find((p) => p.label === "A" && p.role === "bench")!;

  await pitchToken(page, a.name).click();
  const sheet = page.getByRole("dialog", { name: a.name });
  await expect(sheet.getByText("A팀 · 1Q")).toBeVisible();
  await expect(sheet.getByText("이 쿼터 포지션 변경")).toBeVisible();
  await expect(sheet.getByText("프로필의 주 포지션은 그대로예요")).toBeVisible();
  await sheet.getByRole("button", { name: /선수 교체/ }).click();

  const swap = page.getByRole("dialog", { name: `${a.name} ↔ 누구와 바꿀까요?` });
  await expect(swap.getByText("1Q 자리만 바뀌어요")).toBeVisible();
  // 같은 팀 5명, 벤치 선수에는 "벤치" 표시
  await expect(swap.getByRole("button")).toHaveCount(5);
  await expect(swap.getByRole("button", { name: new RegExp(benchA.name) })).toContainText("벤치");
  await swap.getByRole("button", { name: new RegExp(`^${b.name}`) }).click();
  await expect(page.getByText(`${a.name} ↔ ${b.name}`)).toBeVisible();

  await expect
    .poll(async () => {
      const rows = (await readPlacements(gameId)).filter((p) => p.order === 0);
      const na = rows.find((p) => p.name === a.name)!;
      const nb = rows.find((p) => p.name === b.name)!;
      return [na.x, na.d, na.pos, nb.x, nb.d, nb.pos];
    })
    .toEqual([b.x, b.d, b.pos, a.x, a.d, a.pos]);

  // 벤치 선수와 교체: 벤치 칩을 눌러 경기장 선수와 바꾼다
  await page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${benchA.name},`) }).click();
  await page.getByRole("dialog", { name: benchA.name }).getByRole("button", { name: /선수 교체/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${a.name}`) }).click();
  await expect(pitchToken(page, benchA.name)).toBeVisible();
  await expect(page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${a.name},`) })).toBeVisible();
  await expect
    .poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === a.name)!.role)
    .toBe("bench");

  // 포지션 변경
  await pitchToken(page, b.name).click();
  await page.getByRole("dialog", { name: b.name }).getByRole("button", { name: /이 쿼터 포지션 변경/ }).click();
  await page.getByRole("dialog", { name: `${b.name} · 1Q 포지션` }).getByRole("button", { name: "MF" }).click();
  await expect(page.getByText(`${b.name} · 이번만 MF`)).toBeVisible();
  await expect(pitchToken(page, b.name)).toContainText("MF");
  await expect
    .poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === b.name)!.pos)
    .toBe("MF");
});

test("쿼터를 추가하면 칩이 늘고 새 쿼터가 선택된다", async ({ page }) => {
  const { gameId, href } = await setupLineup("추가 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  // count()는 기다리지 않으므로 칩이 보일 때까지 먼저 기다린다
  await expect(quarterChips(page).first()).toBeVisible();
  const n = await quarterChips(page).count();
  expect(n).toBeGreaterThan(0);
  await page.getByRole("button", { name: "＋ 쿼터 추가" }).click();
  await expect(page.getByText(`${n + 1}Q를 추가했어요`)).toBeVisible();
  await expect(quarterChips(page)).toHaveCount(n + 1);
  await expect(quarterChips(page).nth(n)).toHaveAttribute("aria-current", "true");
  await expect(page.getByText(`${n + 1}Q · 15분`)).toBeVisible();

  // 새 쿼터에는 두 팀 12명의 배치가 저장된다(벤치 2명)
  const rows = (await readPlacements(gameId)).filter((p) => p.order === n);
  expect(rows).toHaveLength(12);
  expect(rows.filter((p) => p.role === "bench")).toHaveLength(2);

  await page.reload();
  await expect(quarterChips(page)).toHaveCount(n + 1);
});

test("2Q에서 이전 배치 복사, 1Q에는 복사할 배치가 없다", async ({ page }) => {
  const { gameId, href } = await setupLineup("복사 FC");
  const q0 = (await readPlacements(gameId)).filter((p) => p.order === 0);
  const mover = q0.find((p) => p.label === "B" && p.role === "field" && p.pos !== "GK")!;
  await updatePlacement(gameId, 0, mover.name, { x: 11, d: 0.55, position_label: "FW" });

  await loginAs(page, "owner");
  await page.goto(href);

  await page.getByRole("button", { name: "⧉ 이전 배치 복사" }).click();
  await expect(page.getByText("복사할 이전 배치가 없어요")).toBeVisible();

  await quarterChips(page).nth(1).click();
  await expect(quarterChips(page).nth(1)).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: "⧉ 이전 배치 복사" }).click();
  await expect(page.getByText("이전 배치를 복사했어요")).toBeVisible();

  const rows = await readPlacements(gameId);
  const key = (p: { name: string }) => p.name;
  const first = rows.filter((p) => p.order === 0).sort((x, y) => key(x).localeCompare(key(y)));
  const second = rows.filter((p) => p.order === 1).sort((x, y) => key(x).localeCompare(key(y)));
  expect(second.map((p) => [p.name, p.role, p.pos, p.x, p.d])).toEqual(first.map((p) => [p.name, p.role, p.pos, p.x, p.d]));
  await expect(pitchToken(page, mover.name)).toContainText("FW");
});

test("쿼터 삭제: 경기장 아래 [🗑 3Q 삭제] → 확인하면 쿼터가 당겨지고, 게시본은 다시 게시할 때까지 그대로다", async ({ page, browser }) => {
  const { gameId, href } = await setupLineup("쿼터 삭제 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  // 먼저 게시해 둔다(보기 링크는 6쿼터)
  await page.getByRole("button", { name: "게시하기" }).click();
  await page.waitForURL("**/share");
  await page.goto(href);
  const bar = page.getByRole("region", { name: "게시" });
  await expect(bar).toContainText("✓ 최신 라인업이 게시됐어요");
  const n = (await readGame(gameId)).pairs.length;
  expect(n).toBe(6);

  await quarterChips(page).nth(2).click();
  // 경기장 아래 [⧉ 이전 배치 복사] 옆의 [🗑 3Q 삭제]
  const delBtn = page.getByRole("button", { name: "3Q 삭제" });
  const copyBtn = page.getByRole("button", { name: /이전 배치 복사/ });
  const db = (await delBtn.boundingBox())!;
  const cb = (await copyBtn.boundingBox())!;
  expect(db.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(db.y - cb.y)).toBeLessThan(1);
  expect(cb.width).toBeGreaterThan(db.width);
  await expect(page.getByRole("button", { name: "쿼터 메뉴" })).toHaveCount(0);
  await delBtn.click();
  const confirm = page.getByRole("dialog", { name: "3Q를 삭제할까요?" });
  await expect(confirm.getByText("이 쿼터 배치도 함께 지워져요")).toBeVisible();
  await confirm.getByRole("button", { name: "삭제" }).click();

  await expect(page.getByText("3Q를 삭제했어요")).toBeVisible();
  await expect(quarterChips(page)).toHaveCount(n - 1);
  await expect(quarterChips(page).nth(1)).toHaveAttribute("aria-current", "true");
  await expect(bar).toContainText("게시 안 된 변경 1개");
  await expect.poll(async () => (await readGame(gameId)).pairs.length).toBe(n - 1);
  const orders = [...new Set((await readPlacements(gameId)).map((p) => p.order))].sort((a, b) => a - b);
  expect(orders).toEqual([0, 1, 2, 3, 4]);

  // 새로고침해도 5쿼터
  await page.reload();
  await expect(quarterChips(page)).toHaveCount(n - 1);

  // 보기 링크는 다시 게시하기 전까지 옛 게시본(6쿼터)
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  const base = test.info().project.use.baseURL ?? "http://localhost:3000";
  await view.goto(`${base}/s/${await readShareToken(gameId)}`);
  await expect(quarterChips(view)).toHaveCount(n);
  await anon.close();
});

test("홈에서 연 라인업의 뒤로가기는 홈으로, 추첨에서 온 라인업은 추첨으로 간다", async ({ page }) => {
  const { teamId, gameId, href } = await setupLineup("뒤로가기 FC");
  await loginAs(page, "owner");

  // 홈 카드 → 라인업 → 뒤로 = 팀 홈
  await page.goto(`/t/${teamId}`);
  await page.locator(`a[href="${href}"]`).first().click();
  await page.waitForURL(`**${href}`);
  await page.getByRole("link", { name: "뒤로" }).click();
  await page.waitForURL(`**/t/${teamId}`);

  // 추첨 화면에서 들어온 라인업 → 뒤로 = 추첨
  await page.goto(`${href}?from=draw`);
  await page.getByRole("link", { name: "뒤로" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/draw`);
});
