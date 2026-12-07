import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";

test("랜딩에 헤드라인과 카카오 버튼이 보인다", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("오늘 라인업,")).toBeVisible();
  await expect(page.getByRole("button", { name: "카카오로 시작하기" })).toBeVisible();
});

test("모임이 없는 로그인 사용자는 /teams/new로 간다", async ({ page }) => {
  await loginAs(page, "fresh");
  await page.goto("/auth/after-login");
  await expect(page).toHaveURL(/\/teams\/new$/);
});

test("세션 없이 /t/* 접근 시 /로 돌아간다", async ({ page }) => {
  await page.goto("/t/abc");
  // baseURL(E2E_BASE_URL)과 무관하게 경로만 검사한다
  await expect.poll(() => new URL(page.url()).pathname).toBe("/");
});
