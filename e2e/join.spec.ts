import { expect, test, type Browser, type Page } from "@playwright/test";
import { expireAccessToken, loginAs, readRefreshToken } from "./helpers/login";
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
  // 미리보기 <title>("FC 수요일에 초대받았어요")도 같은 글이라 제목(h1)으로 찾는다
  await expect(page.getByRole("heading", { level: 1, name: /FC 수요일에\s*초대받았어요/ })).toBeVisible();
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
  // 새 링크는 복사 대신 공유 시트로 보여준다(await 뒤 복사는 iOS에서 막힌다)
  const sheet = owner.getByRole("dialog", { name: "새 초대 링크를 만들었어요" });
  await expect(sheet).toBeVisible();
  const newToken = await readInviteToken(teamId);
  expect(newToken).not.toBe(token);
  const link = sheet.getByLabel("링크 주소");
  await expect(link).toHaveValue(new URL(`/join/${newToken}`, owner.url()).toString());
  await expect(link).toHaveJSProperty("readOnly", true);
  await expect(sheet.getByRole("button", { name: "복사" })).toBeVisible();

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
  await expect(owner.getByText("멤버박님을 내보냈어요")).toBeVisible();

  await page.goto(`/t/${teamId}`);
  // /로 보낸 뒤 proxy가 after-login으로 넘기므로 이 모임만 아니면 된다
  await page.waitForURL((url) => url.pathname !== `/t/${teamId}`);
  // 도착한 화면에 내보낸 모임의 내용(링크)이 없어야 한다. 모임 이름 "FC 수요일"은 다른 테스트 모임과 겹쳐 id로 확인한다
  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator(`[href*="${teamId}"]`)).toHaveCount(0);
  // 현재 토큰으로도 다시 들어오지 못한다
  await page.goto(`/join/${token}`);
  await expect(page.getByText("만료된 초대 링크예요")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("내보낸 멤버를 되돌리면 초대 링크로 다시 합류한다", async ({ browser }) => {
  const { teamId, token, owner, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  await linkPlayer(teamId, "member@rote.test", "이준호");

  await owner.goto(`/t/${teamId}/members`);
  // 모임을 만든 사람(운영자 본인) 행에는 내보내기가 없고, 내보낸 사람이 없으면 목록도 없다
  await expect(owner.getByText(/내보낸 사람/)).toHaveCount(0);
  await owner.getByRole("listitem").filter({ hasText: "멤버박" }).getByRole("button", { name: "내보내기" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "내보내기" }).click();
  await expect(owner.getByText("멤버박님을 내보냈어요")).toBeVisible();

  const banned = owner.getByRole("listitem").filter({ hasText: "멤버박" });
  await expect(owner.getByText("내보낸 사람 1명")).toBeVisible();
  await banned.getByRole("button", { name: "되돌리기" }).click();
  await expect(owner.getByText("다시 초대 링크로 들어올 수 있어요")).toBeVisible();
  await expect(owner.getByText(/내보낸 사람/)).toHaveCount(0);

  // 내보낼 때 연결이 지워졌으므로 다시 선수를 고른다
  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await expect(page.getByRole("heading", { name: "나는 누구인가요?" })).toBeVisible();
  await page.getByRole("button", { name: "이준호" }).click();
  await page.waitForURL(`**/t/${teamId}`);
  await expect(page.getByText("이준호님으로 FC 수요일에 합류했어요")).toBeVisible();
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
  await expect(owner.getByText("멤버박님을 운영자로 지정했어요")).toBeVisible();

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
  await owner.getByRole("listitem").filter({ hasText: "멤버박" }).getByRole("button", { name: "연결 수정" }).click();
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

test("가입 멤버 화면은 카카오 이름과 연결된 선수를 함께 보여준다", async ({ browser }) => {
  const { teamId, token, owner, ownerCtx } = await setup(browser);
  // 멤버는 초대 링크로 가입한다(join_team이 user_metadata에서 이름을 채운다)
  const page = await memberPage(browser);
  await page.goto(`/join/${token}`);
  await page.getByRole("button", { name: "이준호" }).click();
  await page.waitForURL(`**/t/${teamId}`);

  await owner.goto(`/t/${teamId}/members`);
  const me = owner.getByRole("listitem").filter({ hasText: "운영킴" });
  await expect(me).toContainText("· 나");
  await expect(me).toContainText("김민수 선수와 연결됨");
  const other = owner.getByRole("listitem").filter({ hasText: "멤버박" });
  await expect(other).toContainText("이준호 선수와 연결됨");
  await page.context().close();
  await ownerCtx.close();
});

test("운영자가 가입 멤버 화면에서 자기 계정을 선수와 연결한다", async ({ browser }) => {
  const { teamId, owner, ownerCtx } = await setup(browser);
  await owner.goto(`/t/${teamId}/members`);
  const me = owner.getByRole("listitem").filter({ hasText: "· 나" });
  // 본인에게는 연결 수정만 있고 역할 변경·내보내기는 없다
  await expect(me.getByRole("button", { name: "운영자 해제" })).toHaveCount(0);
  await expect(me.getByRole("button", { name: "내보내기" })).toHaveCount(0);
  await me.getByRole("button", { name: "연결 수정" }).click();
  const sheet = owner.getByRole("dialog");
  await expect(sheet).toContainText("내 계정은 지금 김민수 선수와 연결돼 있어요.");
  await sheet.getByRole("button", { name: "박서진" }).click();
  await expect(owner.getByText("박서진님으로 연결했어요")).toBeVisible();
  await expect(me).toContainText("박서진 선수와 연결됨");
  await ownerCtx.close();
});

test("만료된 세션으로 초대 링크를 열어도 10초 뒤 선수를 고를 수 있다", async ({ browser }) => {
  test.setTimeout(60_000);
  const { teamId, token, ownerCtx } = await setup(browser);
  await addMember(teamId, "member@rote.test", "member");
  const page = await memberPage(browser);
  await expireAccessToken(page);
  const before = await readRefreshToken(page);

  await page.goto(`/join/${token}`);
  await expect(page.getByRole("heading", { name: "나는 누구인가요?" })).toBeVisible();
  // proxy가 갱신한 새 세션을 쿠키에 저장했다(옛 refresh token은 이미 사용됨)
  expect(await readRefreshToken(page)).not.toBe(before);

  // refresh_token_reuse_interval(10초)이 지나도 저장된 새 토큰으로 요청한다
  await page.waitForTimeout(11_000);
  await page.getByRole("button", { name: "이준호" }).click();
  await page.waitForURL(`**/t/${teamId}`);
  await expect(page.getByText("이준호님으로 FC 수요일에 합류했어요")).toBeVisible();
  await page.context().close();
  await ownerCtx.close();
});

test("클립보드가 막힌 브라우저에서는 홈의 초대 링크가 공유 시트를 연다", async ({ browser }) => {
  const { teamId, token, owner, ownerCtx } = await setup(browser);
  // 카카오톡 인앱처럼 clipboard API가 없는 환경
  await owner.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
  await owner.goto(`/t/${teamId}`);
  await owner.getByRole("button", { name: /초대 링크/ }).click();
  const sheet = owner.getByRole("dialog", { name: "초대 링크" });
  await expect(sheet.getByLabel("링크 주소")).toHaveValue(new URL(`/join/${token}`, owner.url()).toString());
  await expect(sheet.getByRole("button", { name: "복사" })).toBeVisible();
  await ownerCtx.close();
});
