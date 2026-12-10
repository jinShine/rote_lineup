import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { addGoalAs, createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { excludeAttendees, readGoals, readPlacements, seedAttendees, seedPlayers } from "./helpers/db";

// 14명 → 5대5 두 팀(팀마다 7명), 쿼터 3개. 쿼터마다 팀별로 두 명이 벤치(돌아가며)
const NAMES = [
  "김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아",
  "임지후", "한예린", "오시우", "서하준", "신유나", "조은우", "배수아",
];

test("추첨 뒤 제외: 필드 선수를 빼면 각 쿼터 벤치 선수가 그 자리로, 쿼터를 더해도 제외자는 없다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "제외 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, periods: 3 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);

  // A팀 1Q 필드 선수 한 명을 고른다
  const before = await readPlacements(gameId);
  const benchTeam = "A";
  const target = before.find((p) => p.order === 0 && p.label === benchTeam && p.role === "field")!.name;
  const fieldQuarters = before.filter((p) => p.name === target && p.role === "field").map((p) => p.order).sort();
  const expected = fieldQuarters.map((order) => ({
    order,
    spot: before.find((p) => p.order === order && p.name === target)!,
    bench: before.filter((p) => p.order === order && p.label === benchTeam && p.role === "bench").map((p) => p.name),
    filler: "",
  }));
  expect(expected.length).toBeGreaterThan(0);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();

  await page.getByRole("button", { name: new RegExp(`^${target}, ${benchTeam}팀`) }).click();
  await page.getByRole("button", { name: /이번 경기에서 제외/ }).click();
  const sheet = page.getByRole("dialog", { name: `${target}님을 이번 경기에서 제외할까요?` });
  await expect(sheet.getByText("뛰기로 한 쿼터의 빈자리를 채울 사람을 골라주세요")).toBeVisible();
  // 쿼터마다 후보는 그 쿼터 같은 팀 벤치 선수(+ 비워두기), 기본 선택은 첫 번째 벤치 선수
  for (const e of expected) {
    const radios = sheet.getByRole("radiogroup", { name: `${e.order + 1}Q · ${e.spot.pos}` }).getByRole("radio");
    await expect(radios).toHaveCount(e.bench.length + 1);
    await expect(radios.last()).toHaveText("비워두기");
    await expect(radios.first()).toHaveAttribute("aria-checked", "true");
    e.filler = (await radios.first().innerText()).replace("✓", "").trim();
    expect(e.bench).toContain(e.filler);
  }
  await sheet.getByRole("button", { name: "제외하기" }).click();
  await expect(page.getByText(`${target}님을 제외했어요`)).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: new RegExp(`^${target},`) })).toHaveCount(0);

  // DB: 제외자의 배치는 없고, 벤치 선수가 그 자리(pos, x, d)에 필드로
  await expect.poll(async () => (await readPlacements(gameId)).filter((p) => p.name === target).length).toBe(0);
  const after = await readPlacements(gameId);
  for (const e of expected) {
    const row = after.find((p) => p.order === e.order && p.name === e.filler)!;
    expect(row).toMatchObject({ role: "field", pos: e.spot.pos, x: e.spot.x, d: e.spot.d });
  }

  // 새로고침해도 제외자는 없고, 쿼터를 더해도 들어가지 않는다
  await page.reload();
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${target},`) })).toHaveCount(0);
  await page.getByRole("button", { name: "＋ 쿼터 추가" }).click();
  await expect(page.getByText("4Q를 추가했어요")).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${target},`) })).toHaveCount(0);
  const added = (await readPlacements(gameId)).filter((p) => p.order === 3);
  expect(added).toHaveLength(NAMES.length - 1);
  expect(added.map((p) => p.name)).not.toContain(target);

  // 참석자 화면(추첨 뒤 읽기 전용): 제외자는 "제외됨"
  await page.goto(`/t/${teamId}/g/${gameId}/attend`);
  await expect(page.getByRole("listitem").filter({ hasText: target })).toContainText("제외됨");
});

test("이전 배치 복사는 제외된 참석자의 남은 행을 보내지 않는다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "제외 복사 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, periods: 3 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  // 배치 행이 남은 채 제외된 상태(제외 기능 이전 데이터·직접 수정)
  const target = (await readPlacements(gameId)).find((p) => p.order === 1 && p.label === "A")!.name;
  await excludeAttendees(gameId, [target]);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.getByRole("button", { name: /^2Q/ }).click();
  await page.getByRole("button", { name: "⧉ 이전 배치 복사" }).click();
  await expect(page.getByText("이전 배치를 복사했어요")).toBeVisible();
});

test("기록 있는 쿼터는 비워두기 기본, 토스트 꼬리말", async ({ page }) => {
  const teamId = await createTeamAs("owner", "제외 기록 FC");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5, periods: 3 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);

  // A팀 1Q 필드 선수가 1Q에 넣은 골
  const before = await readPlacements(gameId);
  const target = before.find((p) => p.order === 0 && p.label === "A" && p.role === "field")!;
  await addGoalAs("owner", gameId, { order: 0, side: "A", scorer: target.name });
  const others = before
    .filter((p) => p.name === target.name && p.role === "field" && p.order !== 0)
    .map((p) => ({ order: p.order, pos: p.pos, bench: before.some((b) => b.order === p.order && b.label === "A" && b.role === "bench") }));

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await expect(page.getByRole("heading", { name: "라인업" })).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^${target.name}, A팀`) }).click();
  await page.getByRole("button", { name: /이번 경기에서 제외/ }).click();
  const sheet = page.getByRole("dialog", { name: `${target.name}님을 이번 경기에서 제외할까요?` });

  // 1Q: 제목 뒤 "· 기록 있음", 기본은 비워두기(벤치 선수가 있어도)
  await expect(sheet.getByText(`1Q · ${target.pos} · 기록 있음`)).toBeVisible();
  const q1 = sheet.getByRole("radiogroup", { name: `1Q · ${target.pos}` }).getByRole("radio");
  await expect(q1.last()).toHaveText(/비워두기/);
  await expect(q1.last()).toHaveAttribute("aria-checked", "true");
  // 기록 없는 쿼터는 그대로 첫 번째 벤치 선수가 기본
  for (const o of others) {
    const radios = sheet.getByRole("radiogroup", { name: `${o.order + 1}Q · ${o.pos}` }).getByRole("radio");
    await expect(radios.first()).toHaveAttribute("aria-checked", "true");
    if (o.bench) await expect(radios.first()).not.toHaveText(/비워두기/);
  }
  await expect(sheet.getByText(/기록 있음/)).toHaveCount(1);

  await sheet.getByRole("button", { name: "제외하기" }).click();
  await expect(page.getByText(`${target.name}님을 제외했어요 · 득점 기록은 그대로예요`)).toBeVisible();
  // 골은 지우지 않는다(득점자 이름도 그대로)
  expect(await readGoals(gameId)).toEqual([{ order: 0, side: "A", scorer: target.name, voided: false, dup: false }]);
  // 1Q 빈자리는 비워뒀다: 1Q A팀 필드가 한 명 줄었다
  await expect
    .poll(async () => (await readPlacements(gameId)).filter((p) => p.order === 0 && p.label === "A" && p.role === "field").length)
    .toBe(before.filter((p) => p.order === 0 && p.label === "A" && p.role === "field").length - 1);
});
