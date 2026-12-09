import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { addMember, readPlacements, readSaveLog, seedAttendees, seedPlayers } from "./helpers/db";

// 저장 큐(스펙 §9.10): 연결이 끊긴 동안 옮긴 선수는 화면에 남고 "오프라인 · 1건 대기",
// 다시 연결되면 한 번만 보내 "저장됨"이 되고 DB에 한 번 반영된다

const SHOT_DIR = process.env.SHOT_DIR;
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우"];

test.use({ viewport: { width: 390, height: 844 } });

const pitchToken = (page: Page, name: string) => page.getByTestId("pitch").getByRole("button", { name: new RegExp(`^${name},`) });

async function drag(page: Page, name: string, dx: number, dy: number) {
  const box = (await pitchToken(page, name).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

test("끊긴 동안 선수를 옮기면 '오프라인 · 1건 대기', 다시 연결되면 '저장됨'이 되고 DB에 한 번 반영된다", async ({ page, context }) => {
  const teamId = await createTeamAs("owner", "오프라인 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);

  const before = await readPlacements(gameId);
  const target = before.find((p) => p.order === 0 && p.label === "A" && p.role === "field" && p.pos === "DF")!;
  await expect(pitchToken(page, target.name)).toBeVisible();
  await expect(page.getByText("저장됨")).toBeVisible();
  const log0 = await readSaveLog(gameId);

  await context.setOffline(true);
  await drag(page, target.name, 40, 50);
  await expect(page.getByText("오프라인 · 1건 대기")).toBeVisible();

  // 끊긴 동안 다른 작업(쿼터 추가)은 하지 않고 안내한다
  await page.getByRole("button", { name: /추가/ }).click();
  await expect(page.getByText("연결이 끊겼어요. 다시 연결되면 해주세요")).toBeVisible();
  if (SHOT_DIR) {
    // 안내 토스트가 사라진 뒤 배지만 찍는다
    await expect(page.getByText("연결이 끊겼어요. 다시 연결되면 해주세요")).toHaveCount(0);
    await page.screenshot({ path: `${SHOT_DIR}/plan3-offline-badge.png` });
  }
  // 아직 서버에는 그대로다
  const offline = (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!;
  expect([offline.x, offline.d]).toEqual([target.x, target.d]);

  await context.setOffline(false);
  await expect(page.getByText("저장됨")).toBeVisible();
  await expect
    .poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!.x)
    .not.toBe(target.x);
  // 한 번만 반영: 1쿼터 version + 1, client_ops 한 행
  const log1 = await readSaveLog(gameId);
  expect(log1.versions[0]).toBe(log0.versions[0] + 1);
  expect(log1.versions.slice(1)).toEqual(log0.versions.slice(1));
  expect(log1.clientOps).toBe(log0.clientOps + 1);
  await expect(page.getByText(/오프라인|재시도/)).toHaveCount(0);
});

test("끊긴 동안 두 쿼터를 고쳤는데 그사이 다시 추첨됐으면 토스트 하나 '· 2개 쿼터'로 알리고, 옛 배치는 새 추첨에 섞이지 않는다", async ({ page, context }) => {
  const teamId = await createTeamAs("owner", "다시추첨 FC");
  await addMember(teamId, "member@rote.test", "member");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);

  const before = await readPlacements(gameId);
  const pick = (order: number) => before.find((p) => p.order === order && p.label === "A" && p.role === "field" && p.pos === "DF")!;
  await expect(pitchToken(page, pick(0).name)).toBeVisible();
  await expect(page.getByText("저장됨")).toBeVisible();

  // 끊긴 동안 1Q·2Q를 하나씩 고친다
  await context.setOffline(true);
  await drag(page, pick(0).name, 40, 50);
  await page.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^2Q/ }).click();
  await expect(pitchToken(page, pick(1).name)).toBeVisible();
  await drag(page, pick(1).name, -40, 50);
  await expect(page.getByText("오프라인 · 2건 대기")).toBeVisible();

  // 그사이 다른 멤버가 다시 추첨했다
  await drawGameAs("member", gameId);
  const redrawn = await readPlacements(gameId);

  await context.setOffline(false);
  const toast = page.locator("div[role=status][aria-live=polite]");
  await expect(toast).toContainText(/방금 .+님이 바꿨어요 · 2개 쿼터/);
  await expect(toast.getByRole("button", { name: "다시 적용" })).toHaveCount(1);
  // 옛 version 저장은 받지 않았다: 새 추첨 그대로
  expect(await readPlacements(gameId)).toEqual(redrawn);
  await expect(page.getByText("저장됨")).toBeVisible();
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/plan3-multi-conflict.png` });

  // [다시 적용]: 지금 같은 팀인 선수의 행만 다시 보낸다. 어느 쪽이든 한 팀 필드는 5명을 넘지 않는다
  await toast.getByRole("button", { name: "다시 적용" }).click();
  await expect(page.getByText("저장됨")).toBeVisible();
  await expect(toast).not.toContainText("바꿨어요");
  const after = await readPlacements(gameId);
  for (const order of [0, 1]) {
    for (const label of ["A", "B"]) {
      expect(after.filter((p) => p.order === order && p.label === label && p.role === "field").length).toBeLessThanOrEqual(5);
    }
  }
});
