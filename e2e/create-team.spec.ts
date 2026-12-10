import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";

// member 계정으로 모임을 만든다. 테스트는 사용자의 모임 수를 가정하지 않는다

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

test("읽을 수 없는 모임 홈은 /를 거쳐 내 모임으로 보낸다", async ({ page }) => {
  await loginAs(page, "member");
  await page.goto("/t/00000000-0000-0000-0000-000000000000");
  // 로그인한 채 /에 오면 proxy가 after-login(최근 모임 또는 모임 만들기)으로 보낸다
  await expect(page).toHaveURL(/\/(t\/[0-9a-f-]+|teams\/new)$/);
  await expect(page).not.toHaveURL(/\/t\/00000000-0000-0000-0000-000000000000$/);
});
