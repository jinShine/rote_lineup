import { describe, expect, it } from "vitest";
import { parseSharedGoals } from "@/lib/game/sharedGoals";

describe("parseSharedGoals", () => {
  it("reads scores per key", () => {
    expect(
      parseSharedGoals({ matches: [{ key: "k1", home: 2, away: 1, draw_marked: false, scorers: [{ side: "A", name: "갑" }] }] }),
    ).toEqual({ k1: { home: 2, away: 1, drawMarked: false, scorers: [{ side: "A", name: "갑" }] } });
  });

  // 게시 전 경기는 점수를 내보내지 않는다: 점수 없음으로 그린다
  it("treats an unpublished game as no scores", () => {
    expect(parseSharedGoals({ unpublished: true })).toEqual({});
  });

  // 닫힘·없는 링크·모양이 틀린 값은 null(이전 점수를 둔다)
  it("returns null for closed, missing or malformed results", () => {
    expect(parseSharedGoals({ closed: true })).toBeNull();
    expect(parseSharedGoals(null)).toBeNull();
    expect(parseSharedGoals({ matches: [{ key: "k1", home: -1, away: 0, draw_marked: false, scorers: [] }] })).toBeNull();
  });
});
