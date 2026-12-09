import { devices, expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { addMember, readPlacements, seedAttendees, seedPlayers } from "./helpers/db";

// 낙관적 잠금(스펙 §9.10): 두 멤버가 같은 쿼터를 고치면 늦은 쪽은 덮어쓰지 않고
// 서버의 최신 배치를 다시 받고 "방금 운영킴님이 바꿨어요" + [다시 적용]을 본다

const SHOT_DIR = process.env.SHOT_DIR;
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우"];

const pitchToken = (page: Page, name: string) => page.getByTestId("pitch").getByRole("button", { name: new RegExp(`^${name},`) });

// 경기장 기준 선수 원 중심(끌기 안내가 사라지면 경기장이 움직이므로)
async function relCenter(page: Page, name: string) {
  const box = await pitchToken(page, name).boundingBox();
  const pitch = await page.getByTestId("pitch").boundingBox();
  if (!box || !pitch) throw new Error(`token not visible: ${name}`);
  return { x: box.x + box.width / 2 - pitch.x, y: box.y + box.height / 2 - pitch.y };
}

async function drag(page: Page, name: string, dx: number, dy: number) {
  const box = (await pitchToken(page, name).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

test("같은 쿼터를 두 멤버가 옮기면 늦은 쪽은 토스트와 최신 배치를 보고, [다시 적용]으로 자기 변경을 다시 보낸다", async ({ page, browser }) => {
  const teamId = await createTeamAs("owner", "충돌 FC");
  await addMember(teamId, "member@rote.test", "member");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  const href = `/t/${teamId}/g/${gameId}/lineup`;

  // 두 화면이 같은 배치를 연다(멤버박은 390×844)
  const other = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 } });
  const late = await other.newPage();
  await loginAs(late, "member");
  await loginAs(page, "owner");
  await page.goto(href);
  await late.goto(href);

  const before = await readPlacements(gameId);
  const target = before.find((p) => p.order === 0 && p.label === "A" && p.role === "field" && p.pos === "DF")!;
  await expect(pitchToken(page, target.name)).toBeVisible();
  await expect(pitchToken(late, target.name)).toBeVisible();

  // 운영킴이 먼저 옮기고 저장된다
  await drag(page, target.name, 40, 50);
  await expect
    .poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!.x)
    .not.toBe(target.x);
  await expect(page.getByText("저장됨")).toBeVisible();
  const first = (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!;
  const ownerPos = await relCenter(page, target.name);

  // 멤버박은 옛 화면에서 같은 선수를 다른 곳으로 옮긴다 → 덮어쓰지 않고 충돌을 알린다
  await drag(late, target.name, -40, 30);
  // 토스트 영역(저장 상태 배지도 role=status라 aria-live 영역으로 고른다)
  const toast = late.locator("div[role=status][aria-live=polite]");
  await expect(toast).toContainText("방금 운영킴님이 바꿨어요");
  const reapply = toast.getByRole("button", { name: "다시 적용" });
  await expect(reapply).toBeVisible();
  // 서버의 최신 배치(운영킴이 옮긴 자리)를 다시 받는다
  await expect
    .poll(async () => {
      const p = await relCenter(late, target.name);
      return Math.abs(p.x - ownerPos.x) < 3 && Math.abs(p.y - ownerPos.y) < 3;
    })
    .toBe(true);
  // DB는 운영킴의 값 그대로다
  const kept = (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === target.name)!;
  expect([kept.x, kept.d]).toEqual([first.x, first.d]);
  await expect(late.getByText("저장 실패 · 다시 시도")).toHaveCount(0);
  if (SHOT_DIR) await late.screenshot({ path: `${SHOT_DIR}/plan3-conflict-toast.png` });

  // [다시 적용]: 멤버박의 변경을 새 version으로 한 번 다시 보낸다
  await reapply.click();
  await expect
    .poll(async () => {
      const p = (await readPlacements(gameId)).find((r) => r.order === 0 && r.name === target.name)!;
      return p.x !== first.x || p.d !== first.d;
    })
    .toBe(true);
  await expect(late.getByText("저장됨")).toBeVisible();
  await expect(toast).not.toContainText("방금 운영킴님이 바꿨어요");

  await other.close();
});
