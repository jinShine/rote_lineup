import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs } from "./helpers/game";
import {
  archivePlayers,
  excludeAttendees,
  listAttendeeNames,
  readShareToken,
  seedAttendees,
  seedGuests,
  seedPlayers,
} from "./helpers/db";
import { seoulDatePlus, toSeoulIso } from "../src/lib/game/datetime";

test("다음 경기 만들기: 지난 경기 설정과 참석자를 미리 골라 두고 한 번에 확정한다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "다음 경기 FC");
  // 지난 경기: 내일 19:30(서울) · 6대6 · 3팀 · 쿼터 12분 · 대관 120분
  const lastId = await createGameAs("owner", teamId, {
    startsAt: toSeoulIso(seoulDatePlus(1), "19:30"),
    venue: "다음주도 상암",
    format: 6,
    teamCount: 3,
    qmin: 12,
    rental: 120,
  });
  const members = ["강하늘", "나봄", "도윤", "류진", "문별", "배솔"];
  await seedPlayers(teamId, [...members, "새얼굴"]);
  await seedAttendees(lastId, teamId, members);
  await seedGuests(lastId, teamId, ["용병손님"]);
  // 참석했던 한 명은 보관, 한 명은 추첨 뒤 제외 → 미리 고름은 4명
  await archivePlayers(teamId, ["문별"]);
  await excludeAttendees(lastId, ["배솔"]);

  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}`);
  await page.getByRole("link", { name: "＋ 다음 경기 만들기" }).click();
  await page.waitForURL(`**/t/${teamId}/games/new?from=${lastId}`);

  await expect(page.getByText("지난 경기 설정을 그대로 가져왔어요")).toBeVisible();
  // 날짜 = 지난 경기 +7일, 같은 시각
  await expect(page.getByLabel("날짜", { exact: true })).toHaveValue(seoulDatePlus(8));
  await expect(page.getByLabel("시간", { exact: true })).toHaveValue("19:30");
  await expect(page.getByLabel("장소", { exact: true })).toHaveValue("다음주도 상암");
  await expect(page.getByRole("button", { name: "6대6" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^3팀/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("12분", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "참석자 고르기" }).click();
  await page.waitForURL(new RegExp(`/attend\\?from=new&prev=${lastId}$`));
  const newId = page.url().match(/\/g\/([0-9a-f-]{36})\/attend/)![1];
  expect(newId).not.toBe(lastId);

  await expect(page.getByText("지난 경기 참석자를 미리 골라 뒀어요 · 확인해 주세요")).toBeVisible();

  await test.step("prefill skips guest, archived, excluded", async () => {
    const checked = page.getByRole("checkbox", { checked: true });
    await expect(checked).toHaveCount(4);
    await expect(page.getByText("미리 고름")).toHaveCount(4);
    for (const name of ["강하늘", "나봄", "도윤", "류진"]) {
      await expect(page.getByRole("checkbox", { name: new RegExp(name) })).toHaveAttribute("aria-checked", "true");
    }
    await expect(page.getByRole("checkbox", { name: /배솔/ })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByRole("checkbox", { name: /새얼굴/ })).toHaveAttribute("aria-checked", "false");
    // 보관된 팀원과 게스트는 명단에 없다
    await expect(page.getByRole("checkbox", { name: /문별/ })).toHaveCount(0);
    await expect(page.getByText("용병손님")).toHaveCount(0);
    // 아직 저장하지 않았다
    expect(await listAttendeeNames(newId)).toEqual([]);
  });

  await page.getByRole("button", { name: "4명 참석 확정" }).click();
  await expect(page.getByText("미리 고름")).toHaveCount(0);
  await expect(page.getByTestId("attend-summary")).toContainText("4명");
  await expect.poll(() => listAttendeeNames(newId)).toEqual(["강하늘", "나봄", "도윤", "류진"]);

  // 새 경기는 자기 보기 링크를 가진다
  expect(await readShareToken(newId)).not.toBe(await readShareToken(lastId));
});
