import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createTeamAs } from "./helpers/game";
import { readGame } from "./helpers/db";

test("경기를 만들면 참석자 화면으로 이동하고 홈에 경기 카드가 보인다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "라인업 짜기 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);

  await expect(page.getByText("아직 경기가 없어요")).toBeVisible();
  await page.getByRole("link", { name: "＋ 라인업 짜기" }).click();
  await expect(page.getByRole("heading", { name: "라인업 짜기" })).toBeVisible();

  await page.getByLabel("날짜", { exact: true }).fill("2026-12-19");
  await page.getByLabel("시간", { exact: true }).fill("19:00");
  await page.getByLabel("장소", { exact: true }).fill("상암 풋살장 B구장");
  await page.getByRole("button", { name: /^3팀/ }).click();
  await expect(page.getByText("6쿼터 · 15분씩")).toBeVisible();
  await page.getByRole("button", { name: "참석자 고르기" }).click();

  // 새 경기에서 온 참석자 화면은 from=new를 단다(뒤로 가기가 방금 만든 경기 설정으로 간다)
  await page.waitForURL(new RegExp(`/t/${teamId}/g/[0-9a-f-]{36}/attend\\?from=new$`));

  await page.goto(`/t/${teamId}`);
  await expect(page.getByText("12월 19일 (토) 19:00")).toBeVisible();
  await expect(page.getByText("상암 풋살장 B구장")).toBeVisible();
  await expect(page.getByText("풋살 5대5 · 3팀 · 6쿼터 · 참석 0명")).toBeVisible();
  await expect(page.getByText("참석자 고르는 중")).toBeVisible();
  await expect(page.getByRole("link", { name: "＋ 라인업 짜기" })).toBeVisible();
});

test("경기를 만든 뒤 홈으로 돌아가 다시 [＋ 라인업 짜기]를 누르면 버튼이 활성이고 입력이 기본값이다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "다시 만들기 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);

  await page.getByRole("link", { name: "＋ 라인업 짜기" }).click();
  await expect(page.getByRole("heading", { name: "라인업 짜기" })).toBeVisible();
  const date = page.getByLabel("날짜", { exact: true });
  const venue = page.getByLabel("장소", { exact: true });
  const defaultDate = await date.inputValue();
  const defaultVenue = await venue.inputValue();
  await date.fill("2026-12-26");
  await venue.fill("처음 만든 구장");
  await page.getByRole("button", { name: /^3팀/ }).click();
  await page.getByRole("button", { name: "참석자 고르기" }).click();
  await page.waitForURL(new RegExp(`/t/${teamId}/g/[0-9a-f-]{36}/attend\\?from=new$`));

  // 새로 읽지 않고 브라우저 뒤로 가기로 돌아간다(새로 읽으면 Activity로 보존된 화면을 확인할 수 없다).
  // 화면의 [뒤로]는 방금 만든 경기 설정으로 가므로 브라우저 기록을 쓴다
  await page.goBack();
  await page.waitForURL(`**/t/${teamId}/games/new`);
  await expect(page.getByRole("heading", { name: "라인업 짜기" })).toBeVisible();

  await expect(page.getByRole("button", { name: "참석자 고르기" })).toBeEnabled();
  await expect(date).toHaveValue(defaultDate);
  await expect(venue).toHaveValue(defaultVenue);
  await expect(page.getByRole("button", { name: "2팀" })).toHaveAttribute("aria-pressed", "true");
});

test("새 경기 참석자 화면의 [뒤로]는 방금 만든 경기 설정으로 가고, 설정 저장은 참석자로, 설정 [뒤로]는 모임 홈으로 간다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "뒤로 설정 FC");
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);
  // 화면 안 링크로 들어가 하이드레이션이 끝난 폼에 입력한다
  await page.getByRole("link", { name: "＋ 라인업 짜기" }).click();
  await expect(page.getByRole("heading", { name: "라인업 짜기" })).toBeVisible();

  await page.getByLabel("날짜", { exact: true }).fill("2026-12-27");
  await page.getByLabel("시간", { exact: true }).fill("20:00");
  await page.getByLabel("장소", { exact: true }).fill("뒤로 구장");
  await page.getByRole("button", { name: /^3팀/ }).click();
  await page.getByRole("button", { name: "참석자 고르기" }).click();
  await page.waitForURL(new RegExp(`/t/${teamId}/g/[0-9a-f-]{36}/attend\\?from=new$`));
  const gameId = page.url().match(/\/g\/([0-9a-f-]{36})\//)![1];

  // [뒤로] → 같은 경기의 설정(값이 채워져 있다). 브라우저 기록으로 만들기 화면에 돌아가지 않는다
  await page.getByRole("link", { name: "뒤로" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings?from=new`);
  await expect(page.getByRole("heading", { name: "경기 설정" })).toBeVisible();
  // 만들기 화면이 Activity로 숨겨져 DOM에 남으므로 보이는 입력만 고른다
  const field = (name: string) => page.getByLabel(name, { exact: true }).filter({ visible: true });
  await expect(field("날짜")).toHaveValue("2026-12-27");
  await expect(field("시간")).toHaveValue("20:00");
  await expect(field("장소")).toHaveValue("뒤로 구장");
  await expect(page.getByRole("button", { name: /^3팀/ })).toHaveAttribute("aria-pressed", "true");

  // 저장 → 참석자 화면(from=new 유지)
  await field("장소").fill("바뀐 구장");
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/attend?from=new`);
  await expect(page.getByText("설정을 저장했어요")).toBeVisible();
  expect((await readGame(gameId)).venue).toBe("바뀐 구장");

  // 다시 설정으로 가서 [뒤로] → 모임 홈(참석자 ↔ 설정을 오가는 고리가 없다)
  await page.getByRole("link", { name: "뒤로" }).click();
  await page.waitForURL(`**/t/${teamId}/g/${gameId}/settings?from=new`);
  await page.getByRole("link", { name: "뒤로" }).filter({ visible: true }).click();
  await page.waitForURL(new RegExp(`/t/${teamId}$`));
  await expect(page.getByText("바뀐 구장")).toBeVisible();
});
