import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { readDraw, readEvents, readShareToken, seedAttendees, seedPlayers, setShareClosed } from "./helpers/db";

// 결과 화면(설계 §5.3): 5대5 두 팀, 1Q는 서동현 2골 + 상대 1골, 2Q는 기록 없음
const NAMES = ["서동현", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우"];

test.use({ viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });

async function setupResult(name: string) {
  const teamId = await createTeamAs("owner", name);
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  // 추첨은 무작위라 서동현이 어느 팀인지 읽는다. 1Q는 A:B 맞대결이다
  const { teamOf } = await readDraw(gameId);
  const mine = teamOf["서동현"] as "A" | "B";
  const other = mine === "A" ? "B" : "A";
  const otherName = NAMES.find((n) => teamOf[n] === other)!;
  await addGoalAs("owner", gameId, { order: 0, side: mine, scorer: "서동현" });
  await addGoalAs("owner", gameId, { order: 0, side: mine, scorer: "서동현" });
  await addGoalAs("owner", gameId, { order: 0, side: other, scorer: otherName });
  return { teamId, gameId, mine, href: `/t/${teamId}/g/${gameId}/result` };
}

test("결과 화면: 점수·기록 없음·요약 복사·링크 닫으면 자세히 보기 없음·다음 경기", async ({ page }) => {
  const { teamId, gameId, mine, href } = await setupResult("결과 FC");
  await loginAs(page, "owner");
  await page.goto(href);
  await expect(page.getByRole("heading", { name: "오늘 결과" })).toBeVisible();
  const line = mine === "A" ? "1Q A팀 2 : 1 B팀" : "1Q A팀 1 : 2 B팀";
  await expect(page.getByRole("list").filter({ hasText: "기록 없음" }).getByText(line)).toBeVisible();
  await expect(page.getByText("2Q A팀 vs B팀 · 기록 없음").first()).toBeVisible();
  await expect(page.getByRole("img", { name: "1위" })).toHaveCount(1);

  await page.getByRole("button", { name: "텍스트 복사" }).click();
  await expect(page.getByText("요약을 복사했어요")).toBeVisible();
  const token = await readShareToken(gameId);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("⚽ 득점 서동현 2");
  expect(copied).toContain(line);
  expect(copied).toContain("자세히 보기 ");
  expect(copied).toContain(`/s/${token}`);

  await setShareClosed(gameId, true);
  await page.reload();
  await page.getByRole("button", { name: "텍스트 복사" }).click();
  // 클립보드 쓰기가 끝난 뒤(토스트) 읽는다. 바로 읽으면 앞서 복사한 글이 남아 있을 수 있다
  await expect(page.getByText("요약을 복사했어요")).toBeVisible();
  const closed = await page.evaluate(() => navigator.clipboard.readText());
  expect(closed).not.toContain("자세히 보기");
  await expect(page.getByTestId("summary")).not.toContainText("자세히 보기");

  await page.getByRole("link", { name: /다음 경기 만들기/ }).click();
  await page.waitForURL(`**/t/${teamId}/games/new?from=${gameId}`);
  await setShareClosed(gameId, false);
});

test("[텍스트 복사] 뒤 result_shared 한 건", async ({ page }) => {
  const { gameId, href } = await setupResult("결과 기록 FC");
  await loginAs(page, "owner");
  await page.goto(href);
  expect(await readEvents(gameId)).not.toContain("result_shared");
  await page.getByRole("button", { name: "텍스트 복사" }).click();
  await expect(page.getByText("요약을 복사했어요")).toBeVisible();
  await expect.poll(async () => (await readEvents(gameId)).filter((n) => n === "result_shared").length).toBe(1);
});
