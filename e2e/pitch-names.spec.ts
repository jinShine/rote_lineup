import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/login";
import { createGameAs, createTeamAs, drawGameAs } from "./helpers/game";
import { seedAttendees, seedPlayers } from "./helpers/db";

// 11대11 두 팀(22명). 긴 이름(한글 5~6자, 영문)을 섞는다
const NAMES = [
  "김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후", "한예린", "오시우", "서하준",
  "남궁민수", "제갈공명이", "황보세종대왕", "선우용녀", "독고영재", "Kevin", "Alexander", "조은우", "배수아", "문태오", "신유나",
];

test.use({ viewport: { width: 360, height: 800 } });

test("11대11 전체 보기(360px): 긴 이름은 4글자 + '…'로 줄고, 이름 글자가 다른 선수 원·이름과 겹치지 않는다", async ({ page }) => {
  const teamId = await createTeamAs("owner", "11인 이름 FC", "soccer");
  await seedPlayers(teamId, NAMES);
  const gameId = await createGameAs("owner", teamId, { sport: "soccer", format: 11, teamCount: 2, periodMode: "quarter", periods: 4 });
  await seedAttendees(gameId, teamId, NAMES);
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  await page.getByRole("button", { name: "전체" }).click();

  const pitch = page.getByTestId("pitch");
  // 접근 이름은 전체 이름, 보이는 글자는 줄인 이름
  const longOne = pitch.getByRole("button", { name: /^황보세종대왕,/ });
  // 보이는 글자만(innerText). 전체 이름 span은 컨테이너 쿼리로 숨겨져 DOM에 남는다
  const shown = (name: RegExp) => pitch.getByRole("button", { name }).evaluate((e) => (e as HTMLElement).innerText);
  expect(await shown(/^황보세종대왕,/)).toContain("황보세종…");
  expect(await shown(/^황보세종대왕,/)).not.toContain("황보세종대왕");
  expect(await shown(/^Alexander,/)).toContain("Alex…");

  const overlaps = await pitch.evaluate((el) => {
    type R = { l: number; r: number; t: number; b: number; who: string };
    const rect = (e: Element, who: string): R => {
      const b = e.getBoundingClientRect();
      return { l: b.left, r: b.right, t: b.top, b: b.bottom, who };
    };
    const tokens = [...el.querySelectorAll("[data-attendee]")];
    const circles = tokens.map((t) => rect(t.children[0], `원:${t.getAttribute("aria-label")}`));
    const labels = tokens.map((t) => rect(t.children[t.children.length - 1], `이름:${t.getAttribute("aria-label")}`));
    const hit = (a: R, b: R) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const out: string[] = [];
    labels.forEach((lab, i) => {
      [...circles, ...labels].forEach((o, j) => {
        if (j % tokens.length === i) return;
        if (hit(lab, o)) out.push(`${lab.who} ↔ ${o.who}`);
      });
    });
    return out;
  });
  expect(overlaps).toEqual([]);
});

test("5대5는 390px 휴대폰(경기장 354px)에서 긴 이름도 그대로, 360px에서는 4글자 + '…'", async ({ page }) => {
  const five = ["제갈공명이", "황보세종대왕", "김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤", "윤서아", "임지후"];
  const teamId = await createTeamAs("owner", "5인 이름 FC");
  await seedPlayers(teamId, five);
  const gameId = await createGameAs("owner", teamId, { teamCount: 2, format: 5 });
  await seedAttendees(gameId, teamId, five);
  await drawGameAs("owner", gameId);
  await loginAs(page, "owner");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/t/${teamId}/g/${gameId}/lineup`);
  const token = page.getByTestId("pitch").getByRole("button", { name: /^제갈공명이,/ });
  const shown = () => token.evaluate((e) => (e as HTMLElement).innerText);
  await expect.poll(shown).toContain("제갈공명이");
  await page.setViewportSize({ width: 360, height: 800 });
  await expect.poll(shown).toContain("제갈공명…");
});
