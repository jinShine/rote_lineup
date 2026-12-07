import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";

// owner는 landing.spec의 "모임 없는 사용자" 시나리오에 쓰이므로 모임을 만들지 않고 member 계정을 쓴다

test("모임을 만들면 팀원 등록으로 이동하고 모임 홈이 보인다", async ({ page }) => {
  await loginAs(page, "member");
  await page.goto("/teams/new");

  await page.getByLabel("모임 이름").fill("FC 수요일");
  await page.getByRole("button", { name: "축구" }).click();
  await page.getByLabel("평소 구장").fill("난지 천연잔디 축구장");
  await page.getByRole("button", { name: "다음 · 팀원 등록" }).click();

  // 이전 테스트가 만든 모임과 무관하게 새 모임의 id로 검증한다
  await page.waitForURL(/\/t\/[0-9a-f-]{36}\/roster\/add\?onboarding=1$/);
  const teamId = page.url().match(/\/t\/([0-9a-f-]{36})\//)![1];

  await page.goto(`/t/${teamId}`);
  await expect(page.getByRole("heading", { name: "FC 수요일" })).toBeVisible();
  await expect(page.getByText("축구 모임 · 운영자")).toBeVisible();
  await expect(page.getByText("아직 경기가 없어요")).toBeVisible();
});

test("모임 이름이 비어 있으면 인라인 오류를 보여준다", async ({ page }) => {
  await loginAs(page, "member");
  await page.goto("/teams/new");
  await page.getByRole("button", { name: "다음 · 팀원 등록" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "모임 이름" })).toHaveText("모임 이름을 입력해주세요.");
  await expect(page).toHaveURL(/\/teams\/new$/);
});

test("읽을 수 없는 모임 홈은 /로 보낸다", async ({ page }) => {
  await loginAs(page, "member");
  await page.goto("/t/00000000-0000-0000-0000-000000000000");
  await expect(page).toHaveURL(/\/$/);
});
