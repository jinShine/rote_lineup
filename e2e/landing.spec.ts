import { expect, test } from "@playwright/test";
import { createTeamAs } from "./helpers/game";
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

// baseURL과 무관하게 경로+쿼리만 비교한다
const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

test("로그인한 사용자가 /를 열면 모임 홈으로 간다", async ({ page }) => {
  await createTeamAs("owner", `FC 랜딩 ${Date.now()}`);
  await loginAs(page, "owner");
  await page.goto("/");
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]+$/);
});

test("세션 없이 /t/abc?x=1 → /?next=%2Ft%2Fabc%3Fx%3D1", async ({ page }) => {
  await page.goto("/t/abc?x=1");
  await expect.poll(() => pathOf(page.url())).toBe("/?next=%2Ft%2Fabc%3Fx%3D1");
});

test("로그인 후 next 경로로 돌아간다", async ({ page }) => {
  const teamId = await createTeamAs("owner", `FC 넥스트 ${Date.now()}`);
  await loginAs(page, "owner");
  await page.goto(`/?next=/t/${teamId}/games`);
  await expect.poll(() => pathOf(page.url())).toBe(`/t/${teamId}/games`);
});

test("next=//evil.com은 무시한다", async ({ page }) => {
  await loginAs(page, "owner");
  const host = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000").host;
  await page.goto("/?next=//evil.com");
  await expect(page).toHaveURL(/\/(t\/[0-9a-f-]+|teams\/new)$/);
  expect(new URL(page.url()).host).toBe(host);
});

test("동의 취소 콜백 → 안내 문구", async ({ page }) => {
  await page.goto("/auth/callback?error=access_denied&next=%2Ftry%2Fpublish");
  await expect.poll(() => pathOf(page.url())).toBe("/?login=cancelled&next=%2Ftry%2Fpublish");
  await expect(page.getByRole("status").filter({ hasText: "카카오 동의가 취소됐어요" })).toHaveText(
    "⚠카카오 동의가 취소됐어요. 다시 시도하려면 아래 버튼을 눌러주세요",
  );
});

test("/?login=failed → 로그인 실패 안내", async ({ page }) => {
  await page.goto("/?login=failed");
  await expect(page.getByText("로그인하지 못했어요. 다시 시도해주세요")).toBeVisible();
});

test("after-login without user goes to /?login=failed", async ({ page }) => {
  await page.goto("/auth/after-login");
  await expect.poll(() => pathOf(page.url())).toBe("/?login=failed");
});

test("[로그인 없이 라인업 짜보기] → /try", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "로그인 없이 라인업 짜보기" });
  const box = await link.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/try");
});

test("[카카오로 시작하기]는 누르면 \"카카오로 이동 중…\"", async ({ page }) => {
  // 실제 카카오로 가지 않는다. "aborted"(ERR_ABORTED)는 오류 페이지를 띄우지 않아 랜딩이 그대로 남는다
  await page.route("**/auth/v1/authorize**", (r) => r.abort("aborted"));
  await page.goto("/");
  const authorize = page.waitForRequest("**/auth/v1/authorize**");
  await page.getByRole("button", { name: "카카오로 시작하기" }).click();
  const url = new URL((await authorize).url());
  expect(url.searchParams.get("provider")).toBe("kakao");
  expect(url.searchParams.get("redirect_to")).toMatch(/\/auth\/callback\?next=%2Fauth%2Fafter-login$/);
  await expect(page.getByRole("button", { name: "카카오로 이동 중…" })).toBeDisabled();
});
