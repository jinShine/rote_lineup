import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addMember, linkPlayer, readInviteToken, seedPlayers } from "./helpers/db";

// 새 모임을 만들고 팀원을 심은 뒤 { teamId, token, owner 페이지 }를 돌려준다
async function setup(browser: Browser) {
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerCtx.newPage();
  await loginAs(owner, "owner");
  await owner.goto("/teams/new");
  await owner.getByLabel("모임 이름").fill("FC 수요일");
  await owner.getByRole("button", { name: "다음 · 팀원 등록" }).click();
  await owner.waitForURL(/\/t\/[0-9a-f-]{36}\/roster\/add\?onboarding=1$/);
  const teamId = owner.url().match(/\/t\/([0-9a-f-]{36})\//)![1];
  await seedPlayers(teamId, ["김민수", "이준호", "박서진"]);
  await linkPlayer(teamId, "owner@rote.test", "김민수");
  const token = await readInviteToken(teamId);
  return { teamId, token, owner, ownerCtx };
}

async function memberPage(browser: Browser, who: "member" = "member"): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await loginAs(page, who);
  return page;
}

test("로그인 전에는 초대 안내와 카카오 버튼이 보인다", async ({ browser }) => {
  const { token, ownerCtx } = await setup(browser);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`/join/${token}`);
  await expect(page.getByText("FC 수요일에")).toBeVisible();
  await expect(page.getByText("초대받았어요")).toBeVisible();
  await expect(page.getByRole("button", { name: "카카오로 참여하기" })).toBeVisible();
  await ctx.close();
  await ownerCtx.close();
});

test("멤버가 나는 누구?에서 선수를 골라 합류한다", async ({ browser }) => {
  const { teamId, token, ownerCtx } = await setup(browser);
  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await expect(page.getByRole("heading", { name: "나는 누구인가요?" })).toBeVisible();
  // owner가 이미 연결한 선수는 비활성 + 텍스트 표시
  const taken = page.getByRole("button", { name: /김민수/ });
  await expect(taken).toBeDisabled();
  await expect(taken).toContainText("연결됨");

  // 명단에 없어요: 중복 이름 오류
  await page.getByRole("button", { name: "명단에 없어요" }).click();
  await page.getByLabel("이름").fill("박서진");
  await page.getByRole("button", { name: "이 이름으로 합류" }).click();
  await expect(page.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeVisible();
  await page.getByTestId("sheet-dim").click({ position: { x: 5, y: 5 } });

  await page.getByRole("button", { name: "이준호" }).click();
  await page.waitForURL(`**/t/${teamId}`);
  await expect(page.getByText("이준호님으로 FC 수요일에 합류했어요")).toBeVisible();

  // 이미 연결된 계정이 링크를 다시 열면 모임 홈으로 간다
  await page.goto(`/join/${token}`);
  await page.waitForURL(`**/t/${teamId}`);
  await page.context().close();
  await ownerCtx.close();
});

test("명단에 없는 사람은 새 이름으로 합류한다", async ({ browser }) => {
  const { teamId, token, ownerCtx } = await setup(browser);
  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await page.getByRole("button", { name: "명단에 없어요" }).click();
  await page.getByLabel("이름").fill("최도윤");
  await page.getByRole("button", { name: "이 이름으로 합류" }).click();
  await page.waitForURL(`**/t/${teamId}`);
  await expect(page.getByText("최도윤님으로 FC 수요일에 합류했어요")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("초대 링크를 새로 만들면 옛 링크는 만료된다", async ({ browser }) => {
  const { teamId, token, owner, ownerCtx } = await setup(browser);
  await owner.goto(`/t/${teamId}/members`);
  await owner.getByRole("button", { name: "초대 링크 새로 만들기" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "새로 만들기" }).click();
  await expect(owner.getByText("새 초대 링크를 만들었어요")).toBeVisible();

  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await expect(page.getByText("만료된 초대 링크예요")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("내보낸 멤버는 모임에 들어갈 수 없다", async ({ browser }) => {
  const { teamId, token, owner, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  await linkPlayer(teamId, "member@rote.test", "이준호");
  const page = await memberPage(browser);
  await page.goto(`/t/${teamId}`);
  await expect(page).toHaveURL(`/t/${teamId}`);

  await owner.goto(`/t/${teamId}/members`);
  await expect(owner.getByText("이준호")).toBeVisible();
  await owner.getByRole("button", { name: "내보내기" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "내보내기" }).click();
  await expect(owner.getByText("이준호님을 내보냈어요")).toBeVisible();

  await page.goto(`/t/${teamId}`);
  await page.waitForURL(/\/$/);
  // 현재 토큰으로도 다시 들어오지 못한다
  await page.goto(`/join/${token}`);
  await expect(page.getByText("만료된 초대 링크예요")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("운영자로 지정하면 선수 시트에 운영 메모가 보인다", async ({ browser }) => {
  const { teamId, owner, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  await linkPlayer(teamId, "member@rote.test", "이준호");
  const page = await memberPage(browser);
  await page.goto(`/t/${teamId}/roster`);
  await page.getByRole("button", { name: /박서진/ }).click();
  await expect(page.getByText("운영 메모")).toHaveCount(0);
  await page.getByTestId("sheet-dim").click({ position: { x: 5, y: 5 } });

  await owner.goto(`/t/${teamId}/members`);
  await owner.getByRole("button", { name: "운영자로 지정" }).click();
  await expect(owner.getByText("이준호님을 운영자로 지정했어요")).toBeVisible();

  await page.goto(`/t/${teamId}/roster`);
  await page.getByRole("button", { name: /박서진/ }).click();
  await expect(page.getByText("운영 메모")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("연결 수정으로 계정의 선수를 바꾼다", async ({ browser }) => {
  const { teamId, owner, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  await owner.goto(`/t/${teamId}/members`);
  await expect(owner.getByText("연결 안 됨")).toBeVisible();
  await owner.getByRole("button", { name: "연결 수정" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "박서진" }).click();
  await expect(owner.getByText("박서진님으로 연결했어요")).toBeVisible();
  await expect(owner.getByText("연결 안 됨")).toHaveCount(0);
  await ownerCtx.close();
});

test("멤버의 가입 멤버 화면에는 운영자 전용 버튼이 없다", async ({ browser }) => {
  const { teamId, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  await linkPlayer(teamId, "member@rote.test", "이준호");
  const page = await memberPage(browser);
  await page.goto(`/t/${teamId}/members`);
  await expect(page.getByText("김민수")).toBeVisible();
  for (const name of ["내보내기", "연결 수정", "운영자로 지정", "초대 링크 새로 만들기"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await page.context().close();
  await ownerCtx.close();
});

test("동시에 같은 선수를 고르면 늦은 쪽은 안내를 보고 목록이 갱신된다", async ({ browser }) => {
  const { teamId, token, ownerCtx } = await setup(browser);
  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await expect(page.getByRole("button", { name: "이준호" })).toBeEnabled();

  // 화면을 연 사이에 다른 계정이 먼저 이준호를 골랐다
  await linkPlayer(teamId, "owner@rote.test", "이준호");

  await page.getByRole("button", { name: "이준호" }).click();
  await expect(page.getByText("이미 다른 분과 연결된 이름이에요")).toBeVisible();
  await expect(page.getByRole("button", { name: /이준호/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: /이준호/ })).toContainText("연결됨");
  await page.context().close();
  await ownerCtx.close();
});
