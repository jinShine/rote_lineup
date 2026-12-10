import { expect, test, type Page } from "@playwright/test";
import { createGameAs, createTeamAs, drawGameAs, publishAs } from "./helpers/game";
import { loginAs } from "./helpers/login";
import { readEvents, readInviteToken, readPlacements, readShareToken, seedAttendees, seedPlayers, setShareClosed } from "./helpers/db";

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

// 게시 즉시 반영(§9.7): 열어 둔 보기 링크가 새로고침 없이 바뀐다
test("게시 즉시 반영: 게시하면 열린 보기 링크가 배너와 새 배치로 바뀌고, 게시 안 한 편집은 보이지 않는다", async ({ page, browser }) => {
  const { teamId, gameId } = await setupPublished("실시간 FC");
  const token = await readShareToken(gameId);
  const q0 = (await readPlacements(gameId)).filter((p) => p.order === 0);
  const fieldA = q0.find((p) => p.label === "A" && p.role === "field")!;
  const benchA = q0.find((p) => p.label === "A" && p.role === "bench")!;

  // 로그인하지 않은 보기 화면을 열어 둔다
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  await view.goto(`${baseUrl()}/s/${token}`);
  const viewToken = (name: string) => view.getByTestId("pitch").getByText(new RegExp(`^${name},`));
  const viewBench = (name: string) => view.getByRole("group", { name: "벤치" }).getByText(new RegExp(`^${name},`));
  // 개발 서버 표시 등 다른 status가 있을 수 있어 문구로 찾는다
  const banner = view.getByRole("status").filter({ hasText: "방금 라인업이 바뀌었어요" });
  await expect(viewToken(fieldA.name)).toBeVisible();
  await expect(viewBench(benchA.name)).toBeVisible();

  // 멤버가 1Q 벤치 선수와 경기장 선수를 바꾼다(아직 게시 안 함)
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${benchA.name},`) }).click();
  await page.getByRole("dialog", { name: benchA.name }).getByRole("button", { name: /선수 교체/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${fieldA.name}`) }).click();
  await expect(page.getByText(/게시 안 된 변경/)).toHaveText(/게시 안 된 변경 1개/);
  await expect.poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === benchA.name)!.role).toBe("field");

  // 게시 안 한 편집은 보기 화면에 오지 않는다
  await view.waitForTimeout(1500);
  await expect(banner).toHaveCount(0);
  await expect(viewToken(fieldA.name)).toBeVisible();
  await expect(viewBench(benchA.name)).toBeVisible();

  // 게시 → 새로고침 없이 배너와 새 배치, 바뀐 쿼터 칩에 "새로"
  await page.getByRole("button", { name: "게시하기" }).click();
  await expect(banner).toContainText("방금 라인업이 바뀌었어요 · 1Q 배치 변경 (운영킴님)");
  await expect(viewToken(benchA.name)).toBeVisible();
  await expect(viewBench(fieldA.name)).toBeVisible();
  const nav = view.getByRole("navigation", { name: "쿼터 목록" });
  await expect(nav.getByRole("button", { name: /1Q/ })).toContainText("새로");
  await expect(nav.getByRole("button", { name: /2Q/ })).not.toContainText("새로");
  if (SHOT_DIR) await view.screenshot({ path: `${SHOT_DIR}/plan3-viewer-banner.png` });

  // "새로"는 잠깐(3초), 배너는 [닫기]까지
  await expect(nav.getByRole("button", { name: /1Q/ })).not.toContainText("새로", { timeout: 6000 });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "닫기" }).click();
  await expect(banner).toHaveCount(0);
  await anon.close();
});

// 실시간 점수(Plan 4-A): 골은 게시 없이 열린 보기 링크에 바로 보이고, 게시 바는 그대로다
test("보기 링크를 연 채 멤버가 골 기록 → 새로고침 없이 칩 1:0, 게시 바 변화 없음", async ({ page, browser }) => {
  const { teamId, gameId } = await setupPublished("실시간 점수 FC");
  const token = await readShareToken(gameId);

  // 로그인하지 않은 보기 화면을 열어 둔다
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  await view.goto(`${baseUrl()}/s/${token}`);
  const chip1 = view.getByRole("navigation", { name: "쿼터 목록" }).getByRole("button", { name: /^1Q/ });
  await expect(chip1).toBeVisible();
  await expect(chip1).not.toContainText(":");
  await expect(view.getByRole("region", { name: "결과 요약" })).toHaveCount(0);

  // 멤버가 득점 화면에서 A팀 골을 기록한다
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/score`);
  await page.getByRole("button", { name: /A팀 골/ }).click();
  const first = page.getByRole("dialog", { name: "A팀 골 · 누가 넣었나요?" }).getByRole("button").first();
  const scorer = (await first.textContent())!.trim();
  await first.click();
  await expect(page.getByText(`A팀 골 · ${scorer}`)).toBeVisible();

  // 보기 화면: 새로고침 없이 칩·점수 줄·요약 카드가 바뀌고, 배너는 없다
  await expect(chip1).toContainText("1:0");
  await expect(chip1).toContainText("새로");
  await expect(view.getByText(`A팀 1 : 0 B팀 · 득점 ${scorer}`)).toBeVisible();
  await expect(view.getByRole("region", { name: "결과 요약" })).toContainText(`⚽ 득점왕 ${scorer} 1골`);
  await expect(view.getByRole("status").filter({ hasText: "방금 라인업이 바뀌었어요" })).toHaveCount(0);

  // 라인업 화면 게시 바: 골은 "게시 안 된 변경"이 아니다
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  const bar = page.getByRole("region", { name: "게시" });
  await expect(bar).toContainText("✓ 최신 라인업이 게시됐어요");
  await expect(bar).not.toContainText("게시 안 된 변경");
  await anon.close();
});

test("보기 링크를 같은 날 두 번 열면 share_link_viewed는 한 건, 다른 기기(새 컨텍스트)는 한 건 더", async ({ browser }) => {
  const { gameId } = await setupPublished("열람 기록 FC");
  const token = await readShareToken(gameId);
  const viewed = async () => (await readEvents(gameId)).filter((n) => n === "share_link_viewed").length;

  const device1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await device1.newPage();
  await page.goto(`${baseUrl()}/s/${token}`);
  await expect(page.getByRole("navigation", { name: "쿼터 목록" })).toBeVisible();
  await expect.poll(viewed).toBe(1);
  // 같은 기기에서 다시 열어도 늘지 않는다
  await page.goto(`${baseUrl()}/s/${token}`);
  await expect(page.getByRole("navigation", { name: "쿼터 목록" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await viewed()).toBe(1);

  const device2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const other = await device2.newPage();
  await other.goto(`${baseUrl()}/s/${token}`);
  await expect.poll(viewed).toBe(2);
  await device1.close();
  await device2.close();
});
