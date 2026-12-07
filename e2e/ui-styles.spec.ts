import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";

// 캐스케이드 레이어 회귀 방지: 전역 button 규칙이 유틸리티를 덮어쓰면 안 된다
test("kakao Button의 유틸리티 스타일이 적용됨", async ({ page }) => {
  await page.goto("/");
  const btn = page.getByRole("button", { name: "카카오로 시작하기" });
  await expect(btn).toHaveCSS("color", "rgb(25, 25, 25)");
  await expect(btn).toHaveCSS("font-weight", "800");
  await expect(btn).toHaveCSS("font-size", "16px");
});

// iOS는 16px 미만 입력칸에 포커스하면 화면을 확대한다
test("입력칸은 16px로 렌더링된다", async ({ page }) => {
  await loginAs(page, "member");
  await page.goto("/teams/new");
  const name = page.getByLabel("모임 이름");
  await expect(name).toHaveCSS("font-size", "16px");
  await expect(page.getByLabel("평소 구장")).toHaveCSS("font-size", "16px");
  await name.fill("FC 글자크기");
  await page.getByRole("button", { name: "다음 · 팀원 등록" }).click();
  await page.waitForURL(/\/roster\/add\?onboarding=1$/);
  const paste = page.getByLabel("붙여넣기");
  await expect(paste).toHaveCSS("font-size", "16px");
  await paste.fill("김민수");
  await page.getByRole("button", { name: "미리보기" }).click();
  await expect(page.getByLabel("김민수 이름")).toHaveCSS("font-size", "16px");
});
