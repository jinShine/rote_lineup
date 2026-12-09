import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs } from "./helpers/game";
import { listAttendeeNames, markDrawn, seedAttendees, seedPlayers } from "./helpers/db";

test("팀원 3명을 체크하고 게스트를 붙여넣으면 4명이 되고 새로고침해도 유지된다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "참석 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진", "최유리"]);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await expect(page.getByRole("heading", { name: "참석자" })).toBeVisible();
  await expect(page.getByRole("button", { name: "팀 추첨하기" })).toBeDisabled();

  for (const name of ["김민수", "이준호", "박서진"]) {
    const box = page.getByRole("checkbox", { name: new RegExp(name) });
    await box.click();
    await expect(box).toHaveAttribute("aria-checked", "true");
  }
  await expect(page.getByTestId("attend-summary")).toHaveText("3명 · 2팀이면 팀당 1~2명 · ⚠ 5대5에 4명 부족");

  await page.getByRole("button", { name: "투표 명단 붙여넣기" }).click();
  await page.getByLabel("붙여넣기", { exact: true }).fill("용병1");
  await page.getByRole("button", { name: "이름 확인" }).click();
  await page.getByRole("button", { name: "1명 참석 처리" }).click();
  await expect(page.getByText("1명을 참석자로 추가했어요")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 아래 게스트 구역에 보인다
  await expect(page.getByRole("region", { name: /^게스트/ }).getByText("게스트", { exact: true })).toBeVisible();
  await expect(page.getByTestId("attend-summary")).toHaveText("4명 · 2팀이면 팀당 2명 · ⚠ 5대5에 3명 부족");
  await expect(page.getByRole("link", { name: "팀 추첨하기" })).toHaveAttribute("href", `/t/${teamId}/g/${gameId}/draw`);

  await page.reload();
  await expect(page.getByTestId("attend-summary")).toHaveText("4명 · 2팀이면 팀당 2명 · ⚠ 5대5에 3명 부족");
  for (const name of ["김민수", "이준호", "박서진"]) {
    await expect(page.getByRole("checkbox", { name: new RegExp(name) })).toHaveAttribute("aria-checked", "true");
  }
  await expect(page.getByRole("checkbox", { name: /최유리/ })).toHaveAttribute("aria-checked", "false");
  expect(await listAttendeeNames(gameId)).toEqual(["김민수", "박서진", "용병1", "이준호"]);
});

test("게스트 추가 시트로 한 명을 넣고, 이름 수정은 팀원 이름과 겹치면 막고, [빼기]로 뺄 수 있다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "게스트 FC");
  await seedPlayers(teamId, ["김민수"]);
  const gameId = await createGameAs("owner", teamId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "게스트 추가" }).click();
  const sheet = page.getByRole("dialog", { name: "게스트 추가" });
  await expect(sheet.getByText("이번 경기에만 오는 게스트예요")).toBeVisible();
  const guestName = sheet.getByLabel("이름", { exact: true });
  await expect(guestName).toBeFocused();
  // 팀원 이름과 겹치면 막는다
  await guestName.fill("김민수");
  await expect(sheet.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "추가" })).toBeDisabled();
  // Enter로 추가
  await guestName.fill("용병1");
  await guestName.press("Enter");
  await expect(page.getByText("용병1님을 게스트로 추가했어요")).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["용병1"]);

  await page.getByRole("button", { name: "용병1 이름 수정" }).click();
  const input = page.getByLabel("이름", { exact: true });
  await input.fill("김민수");
  await expect(page.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeVisible();
  await expect(page.getByRole("button", { name: "저장" })).toBeDisabled();
  await input.fill("용병A");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("button", { name: "용병A 빼기" })).toBeVisible();

  await page.getByRole("button", { name: "용병A 빼기" }).click();
  await expect(page.getByTestId("attend-summary")).toHaveText("0명");
  await page.reload();
  await expect(page.getByTestId("attend-summary")).toHaveText("0명");
  expect(await listAttendeeNames(gameId)).toEqual([]);
});

test("[지난 참석자로]는 직전 경기 참석자를 고르고, 추첨 뒤에는 읽기 전용이다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "지난주 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진"]);
  const prevGame = await createGameAs("owner", teamId, { startsAt: "2026-12-05T10:00:00Z" });
  const gameId = await createGameAs("owner", teamId, { startsAt: "2026-12-12T10:00:00Z" });
  await seedAttendees(prevGame, teamId, ["김민수", "박서진"]);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await expect(page.getByText("12/12 (토)")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /김민수/ })).toContainText("지난 경기 참석");
  await expect(page.getByRole("checkbox", { name: /이준호/ })).not.toContainText("지난 경기 참석");
  await page.getByRole("button", { name: "지난 참석자로" }).click();
  await expect(page.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("checkbox", { name: /박서진/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("checkbox", { name: /이준호/ })).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["김민수", "박서진"]);

  await markDrawn(gameId);
  await page.reload();
  await expect(page.getByText("추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "투표 명단 붙여넣기" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "게스트 추가" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "전체 선택" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "전체 해제" })).toBeDisabled();
});

test("[전체 선택]은 팀원 전부, [전체 해제]는 팀원만 빼고 게스트는 남긴다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "전체 선택 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진", "최유리"]);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  // 붙여넣기 칸은 펼쳐 두지 않고, 두 버튼이 명단 위에 나란히 있다. 처음에는 아무도 고르지 않는다
  await expect(page.getByLabel("붙여넣기", { exact: true })).toHaveCount(0);
  const pasteBtn = page.getByRole("button", { name: "투표 명단 붙여넣기" });
  const guestBtn = page.getByRole("button", { name: "게스트 추가" });
  const firstBox = page.getByRole("checkbox").first();
  const pb = (await pasteBtn.boundingBox())!;
  const gb = (await guestBtn.boundingBox())!;
  expect(pb.y).toBeLessThan((await firstBox.boundingBox())!.y);
  expect(Math.abs(pb.y - gb.y)).toBeLessThan(1);
  expect(pb.x).toBeLessThan(gb.x);
  for (const b of [pb, gb]) expect(b.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);

  const counts = page.getByTestId("attend-counts");
  const roster = await page.getByRole("checkbox").count();
  await expect(counts).toHaveText(`참석 0명 / 팀원 ${roster}명`);
  const selectAll = page.getByRole("button", { name: "전체 선택" });
  const clearAll = page.getByRole("button", { name: "전체 해제" });
  for (const b of [selectAll, clearAll]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(clearAll).toBeDisabled();

  await selectAll.click();
  await expect(counts).toHaveText(`참석 ${roster}명 / 팀원 ${roster}명`);
  await expect(page.getByRole("checkbox", { checked: false })).toHaveCount(0);
  await expect(selectAll).toBeDisabled();
  await expect.poll(async () => (await listAttendeeNames(gameId)).length).toBe(roster);

  // 게스트 한 명을 붙여넣는다
  await pasteBtn.click();
  await page.getByLabel("붙여넣기", { exact: true }).fill("용병1");
  await page.getByRole("button", { name: "이름 확인" }).click();
  await page.getByRole("button", { name: "1명 참석 처리" }).click();
  await expect(page.getByText("1명을 참석자로 추가했어요")).toBeVisible();
  // 다시 열면 빈 칸이다
  await pasteBtn.click();
  await expect(page.getByLabel("붙여넣기", { exact: true })).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(counts).toHaveText(`참석 ${roster + 1}명 / 팀원 ${roster}명`);

  await clearAll.click();
  await expect(counts).toHaveText(`참석 1명 / 팀원 ${roster}명`);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(page.getByText("용병1")).toBeVisible();
  await expect(clearAll).toBeDisabled();
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["용병1"]);

  await page.reload();
  await expect(counts).toHaveText(`참석 1명 / 팀원 ${roster}명`);
});

test("투표 명단 붙여넣기 시트: 팀원은 확인해 체크하고, 팀원에 없는 이름은 게스트로 넣거나 팀원과 연결한다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "붙여넣기 시트 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진"]);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "투표 명단 붙여넣기" }).click();
  const sheet = page.getByRole("dialog", { name: "투표 명단 붙여넣기" });
  await expect(sheet.getByText("카톡·밴드 투표 명단을 그대로 붙여넣으세요")).toBeVisible();
  const box = sheet.getByLabel("붙여넣기", { exact: true });
  await expect(box).toHaveAttribute("placeholder", "예) 김민수, 이준호");
  await box.fill("김민수, 이준호, 준호형, 용병1");
  await sheet.getByRole("button", { name: "이름 확인" }).click();

  // 정확히 같은 이름은 미리 팀원으로 골라 둔다('맞아요'를 누르지 않는다)
  await expect(sheet.getByRole("group", { name: "체크될 팀원 2명" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "맞아요" })).toHaveCount(0);
  const unknown = sheet.getByRole("group", { name: "팀원에 없는 이름 2명" });
  // 팀원에 없는 이름은 기본이 '게스트로 추가'
  await expect(unknown.getByRole("button", { name: "게스트로 추가" })).toHaveCount(2);
  for (const b of await unknown.getByRole("button", { name: "게스트로 추가" }).all()) await expect(b).toHaveAttribute("aria-pressed", "true");
  // '준호형'은 박서진에게 연결한다(이름이 달라도 팀원을 직접 고를 수 있다)
  await unknown.getByRole("button", { name: "팀원과 연결" }).first().click();
  await sheet.getByLabel("준호형 → 연결할 팀원").selectOption({ label: "박서진" });
  await expect(sheet.getByRole("group", { name: "체크될 팀원 3명" })).toBeVisible();
  await expect(sheet.getByRole("group", { name: "팀원에 없는 이름 1명" })).toBeVisible();

  await sheet.getByRole("button", { name: "4명 참석 처리" }).click();
  await expect(page.getByText("4명을 참석자로 추가했어요")).toBeVisible();
  await expect(sheet).toHaveCount(0);
  for (const name of ["김민수", "이준호", "박서진"]) {
    await expect(page.getByRole("checkbox", { name: new RegExp(name) })).toHaveAttribute("aria-checked", "true");
  }
  await expect(page.getByRole("region", { name: /^게스트/ }).getByText("용병1")).toBeVisible();
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["김민수", "박서진", "용병1", "이준호"]);
});

test("이름이 많아도 [N명 참석 처리]는 시트 아래에 고정돼 늘 보이고, 44px 이상이다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "고정 버튼 FC");
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "투표 명단 붙여넣기" }).click();
  const sheet = page.getByRole("dialog", { name: "투표 명단 붙여넣기" });
  const names = Array.from({ length: 12 }, (_, i) => `손님${i + 1}`);
  await sheet.getByLabel("붙여넣기", { exact: true }).fill(names.join(", "));
  await sheet.getByRole("button", { name: "이름 확인" }).click();

  const submit = sheet.getByRole("button", { name: "12명 참석 처리" });
  await expect(submit).toBeInViewport({ ratio: 1 });
  const viewport = page.viewportSize()!;
  const box = (await submit.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  // 목록 맨 끝 카드는 처음엔 화면 밖(목록이 버튼 위로 스크롤된다)
  await expect(sheet.getByLabel("손님12 이름")).not.toBeInViewport();
  await sheet.getByLabel("손님12 이름").scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ ratio: 1 });

  await submit.click();
  await expect(page.getByText("12명을 참석자로 추가했어요")).toBeVisible();
  await expect.poll(async () => (await listAttendeeNames(gameId)).length).toBe(12);
});

test("붙여넣기: '김민수, 이준호, 홍길동'은 더 누르지 않고 제출하면 팀원 2명 체크 + 게스트 1명", async ({ page }) => {
  const teamId = await createTeamAs("owner", "자동 확인 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진"]);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByRole("button", { name: "투표 명단 붙여넣기" }).click();
  const sheet = page.getByRole("dialog", { name: "투표 명단 붙여넣기" });
  await sheet.getByLabel("붙여넣기", { exact: true }).fill("김민수, 이준호, 홍길동");
  await sheet.getByRole("button", { name: "이름 확인" }).click();
  await sheet.getByRole("button", { name: "3명 참석 처리" }).click();

  await expect(page.getByText("3명을 참석자로 추가했어요")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("checkbox", { name: /이준호/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("checkbox", { name: /박서진/ })).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("region", { name: /^게스트/ }).getByText("홍길동")).toBeVisible();
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["김민수", "이준호", "홍길동"]);
});
