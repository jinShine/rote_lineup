import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs, publishAs } from "./helpers/game";
import { seedAttendees, seedPlayers } from "./helpers/db";

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

test("홈은 다가오는 경기를 모두(가까운 순) 보여주고, 지난 경기는 3개까지와 [더 보기]를 보여준다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "경기 목록 FC");
  // 다가오는 경기 2개: 다음 주 경기를 먼저 만들어도 이번 주 경기가 가려지지 않는다
  await createGameAs("owner", teamId, { startsAt: at(8), venue: "다음주 구장" });
  const soon = await createGameAs("owner", teamId, { startsAt: at(1), venue: "이번주 구장" });
  // 지난 경기 4개(1~4주 전)
  for (const w of [1, 2, 3, 4]) await createGameAs("owner", teamId, { startsAt: at(-7 * w), venue: `${w}주전 구장` });

  // 이번 주 경기는 추첨 → 게시해서 상태 글자를 확인한다
  await seedPlayers(teamId, ["가", "나"]);
  await seedAttendees(soon, teamId, ["가", "나"]);
  await drawGameAs("owner", soon);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);

  const upcoming = page.getByRole("region", { name: "다가오는 경기" });
  // 경기 카드만(만들기 링크 제외)
  const cards = upcoming.getByRole("link", { name: /구장/ });
  await expect(cards).toHaveCount(2);
  // 가까운 순
  await expect(cards.nth(0)).toContainText("이번주 구장");
  await expect(cards.nth(0)).toContainText("라인업 짜는 중");
  await expect(cards.nth(1)).toContainText("다음주 구장");
  await expect(cards.nth(1)).toContainText("참석자 고르는 중");
  // 추첨된 경기는 라인업으로, 아니면 참석자로 간다
  await expect(cards.nth(0)).toHaveAttribute("href", `/t/${teamId}/g/${soon}/lineup`);
  await expect(cards.nth(1)).toHaveAttribute("href", /\/attend$/);
  await expect(page.getByRole("link", { name: "＋ 라인업 짜기" })).toBeVisible();

  const past = page.getByRole("region", { name: "지난 경기" });
  await expect(past.getByRole("link", { name: /구장/ })).toHaveCount(3);
  await expect(past.getByRole("link", { name: /구장/ }).nth(0)).toContainText("1주전 구장");
  await expect(past.getByText("4주전 구장")).toHaveCount(0);

  await publishAs("owner", soon);
  await page.reload();
  await expect(cards.nth(0)).toContainText("게시됨");

  await past.getByRole("link", { name: "지난 경기 더 보기 →" }).click();
  await page.waitForURL(`**/t/${teamId}/games`);
  await expect(page.getByRole("heading", { name: "지난 경기" })).toBeVisible();
  const all = page.getByRole("main").getByRole("link", { name: /구장/ });
  await expect(all).toHaveCount(4);
  await expect(all.nth(3)).toContainText("4주전 구장");
  // 홈은 Activity로 숨겨져 DOM에 남으므로 보이는 것만 센다
  await expect(page.getByText("다음주 구장").filter({ visible: true })).toHaveCount(0);

  await page.getByRole("link", { name: "뒤로" }).click();
  await page.waitForURL(new RegExp(`/t/${teamId}$`));
});

test("다가오는 경기가 없으면 빈 안내와 [＋ 라인업 짜기]를 보여주고 지난 경기는 그대로 보인다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "지난 경기만 FC");
  await createGameAs("owner", teamId, { startsAt: at(-3), venue: "지난 구장" });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);
  await expect(page.getByText("예정된 경기가 없어요")).toBeVisible();
  await expect(page.getByRole("link", { name: "＋ 라인업 짜기" })).toBeVisible();
  await expect(page.getByRole("region", { name: "지난 경기" }).getByText("지난 구장")).toBeVisible();
  // 지난 경기가 3개 이하면 [더 보기]가 없다
  await expect(page.getByRole("link", { name: "지난 경기 더 보기 →" })).toHaveCount(0);
});

test("오늘 게시된 경기에 골 → 홈 칩 '경기 중', 누르면 득점 화면", async ({ page }) => {
  const teamId = await createTeamAs("owner", "경기 중 FC");
  const gameId = await createGameAs("owner", teamId, { startsAt: at(0), venue: "오늘 구장" });
  await seedPlayers(teamId, ["가", "나"]);
  await seedAttendees(gameId, teamId, ["가", "나"]);
  await drawGameAs("owner", gameId);
  await publishAs("owner", gameId);
  await addGoalAs("owner", gameId, { order: 0, side: "A", scorer: null });

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);
  const card = page.getByRole("region", { name: "다가오는 경기" }).getByRole("link", { name: /오늘 구장/ });
  await expect(card).toContainText("경기 중");
  await expect(card).toHaveAttribute("href", `/t/${teamId}/g/${gameId}/score`);
  await card.click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/score`);
});

test("지난 경기 결과: 칩 '결과 있음'·결과 화면, /games 한 줄 요약·기록 없음·득점 순위", async ({ page }) => {
  const teamId = await createTeamAs("owner", "결과 목록 FC");
  const played = await createGameAs("owner", teamId, { startsAt: at(-3), venue: "기록 구장" });
  await createGameAs("owner", teamId, { startsAt: at(-10), venue: "빈 구장" });
  await seedPlayers(teamId, ["가", "나"]);
  await seedAttendees(played, teamId, ["가", "나"]);
  await drawGameAs("owner", played);
  // 추첨이 무작위라 "가"가 A·B 어느 팀인지 모른다. 팀이 맞는 쪽으로 기록한다
  await addGoalAs("owner", played, { order: 0, side: "A", scorer: "가" }).catch(() =>
    addGoalAs("owner", played, { order: 0, side: "B", scorer: "가" }),
  );

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);
  const card = page.getByRole("region", { name: "지난 경기" }).getByRole("link", { name: /기록 구장/ });
  await expect(card).toContainText("결과 있음");
  await expect(card).toHaveAttribute("href", `/t/${teamId}/g/${played}/result`);
  await card.click();
  await page.waitForURL(`**/t/${teamId}/g/${played}/result`);

  await page.goto(`/t/${teamId}/games`);
  const all = page.getByRole("main").getByRole("link", { name: /구장/ });
  await expect(all.nth(0)).toContainText(/[AB]팀 1위 · 1승/);
  await expect(all.nth(1)).toContainText("기록 없음");
  const ranking = page.getByRole("region", { name: "최근 경기 득점 순위" });
  await expect(ranking).toContainText("1. 가 1골");
});
