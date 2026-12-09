import { expect, test } from "@playwright/test";
import { createGameAs, createTeamAs } from "./helpers/game";
import { readGame } from "./helpers/db";

test("테스트 헬퍼: 모임과 3팀 경기를 만들면 sides와 대진이 생긴다", async () => {
  const teamId = await createTeamAs("owner", "FC 헬퍼");
  const gameId = await createGameAs("owner", teamId, { teamCount: 3 });

  const game = await readGame(gameId);
  expect(game).toMatchObject({ team_id: teamId, sport: "futsal", format: 5, team_count: 3, status: "draft" });
  expect(game.sides).toEqual(["A", "B", "C"]);
  // 풋살 15분 · 대관 120 · 휴식 15 → 3팀 6쿼터
  expect(game.pairs).toEqual([
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
  ]);
});
