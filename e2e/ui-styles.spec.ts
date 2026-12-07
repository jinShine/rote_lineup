import { expect, test } from "@playwright/test";

// 캐스케이드 레이어 회귀 방지: 전역 button 규칙이 유틸리티를 덮어쓰면 안 된다
test("primary Button의 유틸리티 스타일이 적용됨", async ({ page }) => {
  await page.goto("/");
  const btn = page.getByRole("button", { name: "시작하기" });
  await expect(btn).toHaveCSS("color", "rgb(11, 15, 20)");
  await expect(btn).toHaveCSS("font-weight", "800");
  await expect(btn).toHaveCSS("font-size", "16px");
});
