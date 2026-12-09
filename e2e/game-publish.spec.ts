import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { markPublished, readPlacements, readShareToken, seedAttendees, seedPlayers, setShareClosed } from "./helpers/db";

// 12명 → 5대5 두 팀, 팀마다 6명(쿼터마다 1명 벤치)
const NAMES = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우", "서하준", "신유나"];

async function setupLineup(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, venue: "상암 B구장" });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  return { teamId, gameId, href: `/t/${teamId}/g/${gameId}/lineup` };
}

const pitchToken = (page: Page, name: string) => page.getByTestId("pitch").getByRole("button", { name: new RegExp(`^${name},`) });
const benchChip = (page: Page, name: string) => page.getByRole("group", { name: "벤치" }).getByRole("button", { name: new RegExp(`^${name},`) });
// 보기 링크는 읽기 전용이라 선수가 버튼이 아니다. 화면 읽기용 글("이름, A팀, 포지션")로 찾는다
const viewToken = (page: Page, name: string) => page.getByTestId("pitch").getByText(new RegExp(`^${name},`));
const viewBench = (page: Page, name: string) => page.getByRole("group", { name: "벤치" }).getByText(new RegExp(`^${name},`));

test("게시 → 공유 화면 → 로그인 없는 보기 링크. 게시 뒤 편집은 다시 게시할 때까지 보이지 않는다", async ({ page, browser }) => {
  const { teamId, gameId, href } = await setupLineup("게시 FC");
  await loginAs(page, "owner");
  await page.goto(href);

  await expect(page.getByText("라인업을 다 짰으면 게시하세요")).toBeVisible();
  await page.getByRole("button", { name: "게시하기" }).click();
  await expect(page.getByText("게시했어요 · 같은 링크에 바로 반영돼요")).toBeVisible();
  await expect(page.getByText("✓ 최신 라인업이 게시됐어요")).toBeVisible();

  // 공유 화면
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/share`);
  await expect(page.getByRole("heading", { name: "라인업을 게시했어요" })).toBeVisible();
  await expect(page.getByText("다시 고치고 게시해도 링크는 그대로예요.")).toBeVisible();
  await expect(page.getByText("보기 링크 · 단톡방에 올리기")).toBeVisible();
  await expect(page.getByText("누구나 · 로그인 없음")).toBeVisible();
  await expect(page.getByText("초대 링크 · 수정 권한 주기")).toBeVisible();
  const viewer = page.getByRole("link", { name: "참석자 화면으로 보기 →" });
  await expect(viewer).toHaveAttribute("target", "_blank");
  const path = await viewer.getAttribute("href");
  expect(path).toMatch(/^\/s\/[0-9a-f]{32}$/);
  const viewUrl = new URL(path!, page.url()).toString();

  // [링크 복사]는 전체 주소가 담긴 공유 시트를 연다
  await page.getByRole("button", { name: "링크 복사" }).click();
  await expect(page.getByRole("dialog", { name: "보기 링크" }).getByLabel("링크 주소")).toHaveValue(viewUrl);
  await page.keyboard.press("Escape");

  // 로그인하지 않은 새 브라우저 컨텍스트로 연다
  const q0 = (await readPlacements(gameId)).filter((p) => p.order === 0);
  const fieldA = q0.find((p) => p.label === "A" && p.role === "field")!;
  const benchA = q0.find((p) => p.label === "A" && p.role === "bench")!;
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  await view.goto(viewUrl);
  await expect(view.getByText("게시 FC", { exact: true })).toBeVisible();
  await expect(view.getByText("상암 B구장 · 풋살 5대5 · 2팀")).toBeVisible();
  await expect(viewToken(view, fieldA.name)).toBeVisible();
  await expect(viewBench(view, benchA.name)).toBeVisible();
  await expect(view.getByText("광고 없음")).toBeVisible();
  // 편집 UI가 없다
  await expect(view.getByRole("button", { name: /추가/ })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "게시하기" })).toHaveCount(0);

  // 게시 뒤 편집: 벤치 선수와 경기장 선수를 바꾼다
  await page.goto(href);
  await expect(page.getByText("✓ 최신 라인업이 게시됐어요")).toBeVisible();
  await benchChip(page, benchA.name).click();
  await page.getByRole("dialog", { name: benchA.name }).getByRole("button", { name: /선수 교체/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${fieldA.name}`) }).click();
  await expect(pitchToken(page, benchA.name)).toBeVisible();
  await expect(page.getByText(/게시 안 된 변경/)).toHaveText(/게시 안 된 변경 1개/);
  await expect(page.getByText("참석자에게는 아직 이전 라인업이 보여요")).toBeVisible();
  await expect.poll(async () => (await readPlacements(gameId)).find((p) => p.order === 0 && p.name === benchA.name)!.role).toBe("field");

  // 보기 화면은 게시 전 배치 그대로
  await view.reload();
  await expect(viewToken(view, fieldA.name)).toBeVisible();
  await expect(viewBench(view, benchA.name)).toBeVisible();

  // 다시 게시하면 같은 링크에 반영된다
  await page.getByRole("button", { name: "게시하기" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/share`);
  await expect(page.getByRole("link", { name: "참석자 화면으로 보기 →" })).toHaveAttribute("href", path!);
  await view.reload();
  await expect(viewToken(view, benchA.name)).toBeVisible();
  await expect(viewBench(view, fieldA.name)).toBeVisible();

  await anon.close();
});

test("보기 링크: 없는 토큰·게시 전·닫힌 링크는 안내 문구", async ({ browser }) => {
  const { gameId } = await setupLineup("게시 전 FC");
  const token = await readShareToken(gameId);
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const view = await anon.newPage();
  const base = test.info().project.use.baseURL ?? "http://localhost:3000";

  await view.goto(`${base}/s/${"0".repeat(32)}`);
  await expect(view.getByRole("heading", { name: "링크를 찾을 수 없어요" })).toBeVisible();

  await view.goto(`${base}/s/${token}`);
  await expect(view.getByRole("heading", { name: "아직 게시된 라인업이 없어요" })).toBeVisible();

  await setShareClosed(gameId, true);
  await view.reload();
  await expect(view.getByRole("heading", { name: "운영자가 공유를 종료했어요" })).toBeVisible();
  await anon.close();
});

test("공유 화면 아래: [팀 홈으로]와 [참석자 화면으로 보기 →]가 나란히 있고, [팀 홈으로]는 모임 홈으로 간다", async ({ page }) => {
  const { teamId, gameId } = await setupLineup("공유 홈 FC");
  await markPublished(gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/share`);

  const home = page.getByRole("link", { name: "팀 홈으로" });
  const viewer = page.getByRole("link", { name: "참석자 화면으로 보기 →" });
  await expect(home).toHaveAttribute("href", `/t/${teamId}`);
  await expect(viewer).toHaveAttribute("target", "_blank");
  const hb = (await home.boundingBox())!;
  const vb = (await viewer.boundingBox())!;
  for (const b of [hb, vb]) expect(b.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(hb.y - vb.y)).toBeLessThan(1);
  expect(hb.x).toBeLessThan(vb.x);
  expect(vb.width).toBeGreaterThan(hb.width);
  // 머리글 [뒤로]는 그대로 라인업
  await expect(page.getByRole("link", { name: "뒤로" })).toHaveAttribute("href", `/t/${teamId}/g/${gameId}/lineup`);

  await home.click();
  await page.waitForURL(new RegExp(`/t/${teamId}$`));
  await expect(page.getByText("공유 홈 FC")).toBeVisible();
});
