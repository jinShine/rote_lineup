import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { listPlayerNames } from "./helpers/db";

test("붙여넣은 동명이인에 구분 이름을 붙이고 저장하면 팀원 3명이 생긴다", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/teams/new");
  await page.getByLabel("모임 이름").fill("FC 목요일");
  await page.getByRole("button", { name: "다음 · 팀원 등록" }).click();
  await page.waitForURL(/\/t\/[0-9a-f-]{36}\/roster\/add\?onboarding=1$/);
  const teamId = page.url().match(/\/t\/([0-9a-f-]{36})\//)![1];

  await page.getByLabel("붙여넣기").fill("김민수, 김민수, 이준호");
  await page.getByRole("button", { name: "미리보기" }).click();
  await expect(page.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeVisible();
  await expect(page.getByRole("button", { name: "모든 이름을 확인해주세요" })).toBeDisabled();

  await page.getByRole("button", { name: "김민수B" }).click();
  await page.getByRole("button", { name: "3명 팀원으로 저장" }).click();

  await expect(page.getByText("3명을 팀원으로 저장했어요")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/t/${teamId}$`));
  expect(await listPlayerNames(teamId)).toEqual(["김민수", "김민수B", "이준호"].sort());
});
