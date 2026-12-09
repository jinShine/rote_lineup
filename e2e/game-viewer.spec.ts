import { expect, test, type Page } from "@playwright/test";
import { createGameAs, createTeamAs, drawGameAs, publishAs } from "./helpers/game";
import { readInviteToken, readPlacements, readShareToken, seedAttendees, seedPlayers, setShareClosed } from "./helpers/db";

// 12명 → 5대5 두 팀, 팀마다 6명(쿼터마다 1명 벤치)
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우", "서하준", "신유나"];
// 서울 기준 12/11 (금) 20:00
const STARTS_AT = "2026-12-11T11:00:00Z";
const SHOT_DIR = process.env.SHOT_DIR;

async function setupPublished(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, venue: "상암 B구장", startsAt: STARTS_AT });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  await publishAs("owner", gameId);
  return { teamId, gameId };
}

const baseUrl = () => test.info().project.use.baseURL ?? "http://localhost:3000";
const currentChip = (page: Page) => page.getByRole("navigation", { name: "쿼터 목록" }).locator("button[aria-current=\"true\"]");

test("보기 링크: 나는 누구? → 내 첫 출전 쿼터로 이동, '나' 배지, 새로고침해도 유지", async ({ browser }) => {
  const { gameId } = await setupPublished("보기 나 FC");
  const placements = await readPlacements(gameId);
  // 1Q 벤치인 사람: 고르면 1Q가 아닌 첫 출전 쿼터로 옮겨 가는지 본다
  const me = placements.find((p) => p.order === 0 && p.role === "bench")!.name;
  const mine = placements.filter((p) => p.name === me && p.role === "field").map((p) => p.order).sort((a, b) => a - b);
  expect(mine.length).toBeGreaterThan(0);
  const token = await readShareToken(gameId);

  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  await view.goto(`${baseUrl()}/s/${token}`);
  await expect(view).toHaveTitle("보기 나 FC · 12/11 (금)");
  await expect(currentChip(view)).toHaveText(/1Q/);

  await view.getByRole("button", { name: "나는 누구?" }).click();
  const sheet = view.getByRole("dialog", { name: "나는 누구예요?" });
  await expect(sheet.getByRole("button")).toHaveCount(NAMES.length);
  if (SHOT_DIR) await view.screenshot({ path: `${SHOT_DIR}/plan3-whoami-sheet.png` });
  await sheet.getByRole("button", { name: new RegExp(me) }).click();

  const check = async () => {
    await expect(currentChip(view)).toHaveText(new RegExp(`${mine[0] + 1}Q`));
    const card = view.getByRole("region", { name: "내 출전" });
    await expect(card.getByText(`내 출전 ${mine.length}쿼터`)).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(mine.length + 1);
    await expect(view.getByTestId("pitch").getByText(new RegExp(`^${me}\\(나\\), `))).toBeAttached();
    await expect(view.getByTestId("pitch").getByText("나", { exact: true })).toBeVisible();
  };
  await check();
  // key가 아니라 이름을 저장한다
  expect(await view.evaluate((k) => localStorage.getItem(k), `rote:me:${token}`)).toBe(me);
  if (SHOT_DIR) await view.screenshot({ path: `${SHOT_DIR}/plan3-viewer-me.png`, fullPage: true });

  await view.reload();
  await check();

  // 출전 쿼터 칩을 누르면 그 쿼터로
  const last = mine[mine.length - 1];
  await view.getByRole("region", { name: "내 출전" }).getByRole("button", { name: new RegExp(`${last + 1}Q`) }).click();
  await expect(currentChip(view)).toHaveText(new RegExp(`${last + 1}Q`));

  // [바꾸기]로 다른 사람
  const other = NAMES.find((n) => n !== me)!;
  await view.getByRole("button", { name: "바꾸기" }).click();
  await view.getByRole("dialog", { name: "나는 누구예요?" }).getByRole("button", { name: new RegExp(other) }).click();
  await expect(view.getByRole("region", { name: "내 출전" }).getByText(other, { exact: true })).toBeVisible();
  await anon.close();
});

// 카카오톡 수집기는 JS를 실행하지 않고 <head>만 읽는다. 그 UA로 받은 HTML의 <head>에 메타가 있어야 한다
async function headOf(page: Page, path: string): Promise<string> {
  const res = await page.request.get(`${baseUrl()}${path}`, { headers: { "user-agent": "kakaotalk-scrap/1.0" } });
  const html = await res.text();
  return html.slice(0, html.indexOf("</head>"));
}

test("링크 미리보기: 보기·초대 링크 제목과 설명이 <head>에 있다", async ({ page }) => {
  const { teamId, gameId } = await setupPublished("미리보기 FC");
  const token = await readShareToken(gameId);

  const head = await headOf(page, `/s/${token}`);
  expect(head).toContain("<title>미리보기 FC · 12/11 (금)</title>");
  expect(head).toContain('<meta name="description" content="상암 B구장 · 풋살 5대5 라인업"/>');
  expect(head).toContain('<meta property="og:title" content="미리보기 FC · 12/11 (금)"/>');
  expect(head).toMatch(/<meta name="robots" content="noindex, nofollow"\/>/);

  // 닫힌 링크·없는 링크는 경기 정보 없이 일반 제목
  await setShareClosed(gameId, true);
  const closed = await headOf(page, `/s/${token}`);
  expect(closed).toContain("<title>로테 라인업</title>");
  expect(closed).not.toContain("상암 B구장");
  expect(await headOf(page, `/s/${"0".repeat(32)}`)).toContain("<title>로테 라인업</title>");

  // 초대 링크
  const invite = await readInviteToken(teamId);
  expect(await headOf(page, `/join/${invite}`)).toContain("<title>미리보기 FC에 초대받았어요</title>");
  expect(await headOf(page, `/join/${"0".repeat(32)}`)).toContain("<title>로테</title>");
});
