import { expect, test } from "@playwright/test";

test("홈 접속 시 200 응답", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
});
