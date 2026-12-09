import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addMember, hasPrivateRow, listPhotoFiles, readPlayer, seedPlayers } from "./helpers/db";

// 새 모임을 만들고 팀원을 심은 뒤 멤버 관리 화면으로 간다
async function setup(page: Page, names: string[]) {
  await loginAs(page, "owner");
  await page.goto("/teams/new");
  await page.getByLabel("모임 이름").fill("FC 관리");
  await page.getByRole("button", { name: "다음 · 팀원 등록" }).click();
  await page.waitForURL(/\/t\/[0-9a-f-]{36}\/roster\/add\?onboarding=1$/);
  const teamId = page.url().match(/\/t\/([0-9a-f-]{36})\//)![1];
  await seedPlayers(teamId, names);
  await addMember(teamId, "member@rote.test", "member");
  await page.goto(`/t/${teamId}/roster`);
  return teamId;
}

test("멤버에게는 운영자 전용 항목이 렌더링되지 않는다", async ({ page }) => {
  const teamId = await setup(page, ["김민수", "이준호"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  await page.getByLabel("운영 메모").fill("비밀 메모");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect((await readPlayer(teamId, "김민수")).memo).toBe("비밀 메모");

  await page.context().clearCookies();
  await loginAs(page, "member");
  await page.goto(`/t/${teamId}/roster`);
  await page.getByRole("button", { name: /김민수/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("운영 메모")).toHaveCount(0);
  await expect(page.getByText("전화번호")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "삭제", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "사진·연락처 지우기" })).toHaveCount(0);
  expect(await page.content()).not.toContain("비밀 메모");
});

test("운영자는 메모를 저장하고 새로고침해도 남아 있다", async ({ page }) => {
  await setup(page, ["김민수"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  await expect(page.getByLabel("운영 메모")).toBeVisible();
  await expect(page.getByLabel("전화번호")).toBeVisible();
  await expect(page.getByRole("button", { name: "삭제", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "사진·연락처 지우기" })).toBeVisible();
  await page.getByLabel("운영 메모").fill("왼발잡이");
  await page.getByLabel("전화번호").fill("010-1234-5678");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.reload();
  await page.getByRole("button", { name: /김민수/ }).click();
  await expect(page.getByLabel("운영 메모")).toHaveValue("왼발잡이");
  await expect(page.getByLabel("전화번호")).toHaveValue("010-1234-5678");
});

test("이름을 기존 이름으로 바꾸면 구분 이름을 요구한다", async ({ page }) => {
  await setup(page, ["김민수", "이준호"]);
  await page.getByRole("button", { name: /이준호/ }).click();
  await page.getByLabel("표시 이름").fill("김민수");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeVisible();
});

test("이름과 포지션을 바꿀 수 있다", async ({ page }) => {
  const teamId = await setup(page, ["이준호"]);
  await page.getByRole("button", { name: /이준호/ }).click();
  await page.getByLabel("표시 이름").fill("이준호B");
  await page.getByRole("button", { name: "GK" }).first().click();
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("button", { name: /이준호B/ })).toBeVisible();
  expect((await readPlayer(teamId, "이준호B")).main_pos).toBe("GK");
});

test("운영자가 삭제하면 확인 후 목록에서 사라지고 보관된다", async ({ page }) => {
  const teamId = await setup(page, ["김민수", "이준호"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByText("새 경기에서 불러올 수 없게 돼요. 지난 기록은 유지돼요")).toBeVisible();
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByRole("button", { name: /김민수/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /이준호/ })).toBeVisible();
  expect((await readPlayer(teamId, "김민수")).archived_at).not.toBeNull();
});

test("사진·연락처 지우기는 메모와 전화번호를 지우고 이름은 남긴다", async ({ page }) => {
  const teamId = await setup(page, ["김민수"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  await page.getByLabel("전화번호").fill("010-0000-0000");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: /김민수/ }).click();
  await page.getByRole("button", { name: "사진·연락처 지우기" }).click();
  await page.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const p = await readPlayer(teamId, "김민수");
  expect(p.phone).toBeNull();
  expect(p.photo_path).toBeNull();
});

test("멤버도 이름을 바꿀 수 있다", async ({ page }) => {
  const teamId = await setup(page, ["이준호"]);
  await page.context().clearCookies();
  await loginAs(page, "member");
  await page.goto(`/t/${teamId}/roster`);
  await page.getByRole("button", { name: /이준호/ }).click();
  await page.getByLabel("표시 이름").fill("이준호C");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("button", { name: /이준호C/ })).toBeVisible();
});

test("사진을 올리면 photo_path가 저장되고 서명 URL로 표시된다", async ({ page }) => {
  const teamId = await setup(page, ["김민수"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  // 1x1 PNG
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.getByLabel("사진 파일").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("사진을 바꿨어요")).toBeVisible();
  await expect.poll(async () => (await readPlayer(teamId, "김민수")).photo_path).toMatch(/\.jpg$/);
  await page.reload();
  await expect(page.getByRole("img", { name: "김민수 사진" })).toHaveAttribute("src", /token=/);
});

test("사진·연락처 지우기는 저장소 파일과 player_private 행까지 지운다", async ({ page }) => {
  const teamId = await setup(page, ["김민수"]);
  await page.getByRole("button", { name: /김민수/ }).click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.getByLabel("사진 파일").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("사진을 바꿨어요")).toBeVisible();
  await page.getByLabel("전화번호").fill("010-1111-2222");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const before = await readPlayer(teamId, "김민수");
  expect(await listPhotoFiles(teamId)).toHaveLength(1);
  expect(await hasPrivateRow(before.id)).toBe(true);

  await page.getByRole("button", { name: /김민수/ }).click();
  await page.getByRole("button", { name: "사진·연락처 지우기" }).click();
  await page.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await listPhotoFiles(teamId)).toEqual([]);
  expect(await hasPrivateRow(before.id)).toBe(false);
  expect((await readPlayer(teamId, "김민수")).photo_path).toBeNull();
});
