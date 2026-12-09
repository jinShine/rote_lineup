import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createTeamAs } from "./helpers/game";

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

  // attend 화면은 Task 7에서 만든다. 이동 URL만 확인한다
  await page.waitForURL(new RegExp(`/t/${teamId}/g/[0-9a-f-]{36}/attend$`));

  await page.goto(`/t/${teamId}`);
  await expect(page.getByText("12월 19일 (토) 19:00")).toBeVisible();
  await expect(page.getByText("상암 풋살장 B구장")).toBeVisible();
  await expect(page.getByText("풋살 5대5 · 3팀 · 6쿼터 · 참석 0명")).toBeVisible();
  await expect(page.getByText("초안")).toBeVisible();
  await expect(page.getByRole("link", { name: "＋ 라인업 짜기" })).toBeVisible();
});
