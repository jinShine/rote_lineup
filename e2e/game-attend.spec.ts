import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs } from "./helpers/game";
import { listAttendeeNames, markDrawn, seedAttendees, seedPlayers } from "./helpers/db";

test("팀원 3명을 체크하고 임시 선수를 붙여넣으면 4명이 되고 새로고침해도 유지된다", async ({ page }) => {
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

  await page.getByLabel("붙여넣기", { exact: true }).fill("용병1");
  await page.getByRole("button", { name: "미리보기" }).click();
  await page.getByRole("button", { name: "1명 참석자로 추가" }).click();
  await expect(page.getByText("1명을 참석자로 추가했어요")).toBeVisible();

  // 아래 명단에 임시 선수가 보인다
  await expect(page.getByText("임시", { exact: true })).toBeVisible();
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

test("임시 선수 이름 수정은 팀원 이름과 겹치면 막고, [빼기]로 뺄 수 있다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "임시 FC");
  await seedPlayers(teamId, ["김민수"]);
  const gameId = await createGameAs("owner", teamId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  await page.getByLabel("붙여넣기", { exact: true }).fill("용병1");
  await page.getByRole("button", { name: "미리보기" }).click();
  await page.getByRole("button", { name: "1명 참석자로 추가" }).click();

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
  await expect(page.getByLabel("붙여넣기", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "전체 선택" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "전체 해제" })).toBeDisabled();
});

test("[전체 선택]은 팀원 전부, [전체 해제]는 팀원만 빼고 임시 선수는 남긴다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "전체 선택 FC");
  await seedPlayers(teamId, ["김민수", "이준호", "박서진", "최유리"]);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);

  // 투표 결과 붙여넣기가 명단 위에 있고, 처음에는 아무도 고르지 않는다
  const paste = page.getByLabel("붙여넣기", { exact: true });
  await expect(page.getByRole("heading", { name: "투표 결과 붙여넣기" })).toBeVisible();
  await expect(page.getByText("카톡·밴드 투표 명단을 붙여넣으면 자동으로 체크돼요")).toBeVisible();
  const firstBox = page.getByRole("checkbox").first();
  expect((await paste.boundingBox())!.y).toBeLessThan((await firstBox.boundingBox())!.y);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);

  const counts = page.getByTestId("attend-counts");
  const roster = await page.getByRole("checkbox").count();
  await expect(counts).toHaveText(`참석자 0명 / 팀원 ${roster}명`);
  const selectAll = page.getByRole("button", { name: "전체 선택" });
  const clearAll = page.getByRole("button", { name: "전체 해제" });
  for (const b of [selectAll, clearAll]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(clearAll).toBeDisabled();

  await selectAll.click();
  await expect(counts).toHaveText(`참석자 ${roster}명 / 팀원 ${roster}명`);
  await expect(page.getByRole("checkbox", { checked: false })).toHaveCount(0);
  await expect(selectAll).toBeDisabled();
  await expect.poll(async () => (await listAttendeeNames(gameId)).length).toBe(roster);

  // 임시 선수 한 명을 붙여넣는다
  await paste.fill("용병1");
  await page.getByRole("button", { name: "미리보기" }).click();
  await page.getByRole("button", { name: "1명 참석자로 추가" }).click();
  await expect(page.getByText("1명을 참석자로 추가했어요")).toBeVisible();
  await expect(paste).toHaveValue("");
  await expect(counts).toHaveText(`참석자 ${roster + 1}명 / 팀원 ${roster}명`);

  await clearAll.click();
  await expect(counts).toHaveText(`참석자 1명 / 팀원 ${roster}명`);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(page.getByText("용병1")).toBeVisible();
  await expect(clearAll).toBeDisabled();
  await expect.poll(() => listAttendeeNames(gameId)).toEqual(["용병1"]);

  await page.reload();
  await expect(counts).toHaveText(`참석자 1명 / 팀원 ${roster}명`);
});
