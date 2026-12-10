import { expect, test, type Page, type Request } from "@playwright/test";

// 로그인 없이 짜보기(/try). 로그인하지 않고, 실제 카카오로 가지 않는다
test.use({ viewport: { width: 390, height: 844 } });

const TEN = "김민수\n이준호\n박지훈\n최성민\n정우진\n한도윤\n오세훈\n강태현\n윤재석\n임현우";

const currentStep = (page: Page) => page.locator('[aria-current="step"]');

// 설정 기본값 그대로 → 명단 붙여넣기 → 추첨
async function drawTen(page: Page) {
  await page.goto("/try");
  await expect(currentStep(page)).toContainText("설정");
  await page.getByRole("button", { name: "다음" }).click();
  await expect(currentStep(page)).toContainText("명단");
  await page.getByRole("textbox", { name: "붙여넣기" }).fill(TEN);
  await expect(page.getByText("10명", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "팀 추첨" }).click();
  await expect(currentStep(page)).toContainText("추첨");
}

test("설정 → 명단 → 추첨 → 배치, 새로고침해도 이어진다", async ({ page }) => {
  await drawTen(page);
  const teamA = page.getByRole("group", { name: "A팀" });
  await expect(teamA).toBeVisible();
  await expect(page.getByRole("group", { name: "B팀" })).toBeVisible();
  const namesA = await teamA.locator("li").allTextContents();
  expect(namesA).toHaveLength(5);

  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await expect(currentStep(page)).toContainText("배치");
  await expect(page.getByRole("button", { name: /^1Q/ })).toBeVisible();

  await page.reload();
  await expect(currentStep(page)).toContainText("배치");
  await expect(page.getByRole("button", { name: /^1Q/ })).toBeVisible();
  // 지난 단계(추첨)로 돌아가 같은 A팀 명단인지 본다
  await page.getByRole("button", { name: "추첨", exact: true }).click();
  await expect(page.getByRole("group", { name: "A팀" }).locator("li")).toHaveText(namesA);
});

test("짜보기는 게시 전 서버로 초안을 보내지 않는다", async ({ page }) => {
  const actions: string[] = [];
  const rest: string[] = [];
  const collect = (req: Request) => {
    if (req.headers()["next-action"]) actions.push(req.url());
    const url = new URL(req.url());
    if (url.pathname.startsWith("/rest/v1/")) rest.push(url.pathname);
  };
  page.on("request", collect);

  await drawTen(page);
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await expect(page.getByRole("button", { name: /^1Q/ })).toBeVisible();
  // 선수 교체도 기기 안에서만 한다
  await page.locator("[data-attendee]").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await expect.poll(() => rest).toEqual(["/rest/v1/rpc/log_draft_opened"]);
  expect(actions).toEqual([]);

  // 같은 기기에서 다시 열면 기록하지 않는다
  await page.goto("/try");
  await expect(currentStep(page)).toContainText("배치");
  await page.waitForLoadState("networkidle");
  expect(rest).toEqual(["/rest/v1/rpc/log_draft_opened"]);
  expect(actions).toEqual([]);
});

test("인원이 모자라면 다음으로 가지 않는다", async ({ page }) => {
  await page.goto("/try");
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByRole("textbox", { name: "붙여넣기" }).fill("김민수, 이준호, 박지훈");
  await page.getByRole("button", { name: "팀 추첨" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "⚠" })).toContainText("참석자가 4명 이상이어야 추첨할 수 있어요");
  await expect(currentStep(page)).toContainText("명단");
});

test("[게시하기] → 로그인 시트 → 카카오 시작 요청의 redirect_to에 next=/try/publish", async ({ page }) => {
  await drawTen(page);
  await page.getByRole("button", { name: "라인업 짜기" }).click();
  await page.getByRole("button", { name: "게시하기" }).click();
  const sheet = page.getByRole("dialog", { name: "게시하려면 로그인이 필요해요" });
  await expect(sheet.getByText("카카오로 로그인하면 지금 명단으로 모임을 만들고 바로 게시해요")).toBeVisible();

  // 가로채기는 페이지를 연 뒤에 건다: 먼저 걸면 캐시가 꺼져 dev 표시("Cache disabled")가 아래 버튼을 가린다.
  // "aborted"(ERR_ABORTED)는 오류 페이지를 띄우지 않아 화면이 그대로 남는다
  await page.route("**/auth/v1/authorize**", (r) => r.abort("aborted"));
  const authorize = page.waitForRequest("**/auth/v1/authorize**");
  await sheet.getByRole("button", { name: "카카오로 시작하기" }).click();
  const url = new URL((await authorize).url());
  expect(url.searchParams.get("provider")).toBe("kakao");
  expect(url.searchParams.get("redirect_to")).toMatch(/\/auth\/callback\?next=%2Ftry%2Fpublish$/);
  await expect(page.getByRole("button", { name: "카카오로 이동 중…" })).toBeDisabled();
});

test("[처음부터] → 확인 → 설정 단계, 명단 비어 있음", async ({ page }) => {
  await drawTen(page);
  await page.getByRole("button", { name: "처음부터" }).click();
  const sheet = page.getByRole("dialog", { name: "처음부터 다시 짤까요?" });
  await expect(sheet.getByText("짜 둔 명단과 배치가 지워져요")).toBeVisible();
  await sheet.getByRole("button", { name: "처음부터" }).click();
  await expect(currentStep(page)).toContainText("설정");
  await page.getByRole("button", { name: "다음" }).click();
  await expect(page.getByRole("textbox", { name: "붙여넣기" })).toHaveValue("");
  await expect(page.getByText("0명", { exact: true })).toBeVisible();
});
