import { describe, expect, it } from "vitest";
import { gameStatus } from "@/lib/game/gameStatus";

const undrawn = [{ side_id: null, excluded_at: null }];
const drawn = [{ side_id: "s1", excluded_at: null }];

describe("gameStatus", () => {
  it("추첨 전 → 참석자 고르는 중", () => {
    expect(gameStatus({ attendees: undrawn, status: "draft", draft_rev: 3, published_rev: 0 }).label).toBe("참석자 고르는 중");
    // 제외된 사람만 팀이 있으면 추첨 전이다(isDrawn 기준)
    expect(
      gameStatus({ attendees: [{ side_id: "s1", excluded_at: "2026-12-10" }], status: "draft", draft_rev: 1, published_rev: 0 }).label,
    ).toBe("참석자 고르는 중");
  });

  it("추첨됨·게시한 적 없음 → 라인업 짜는 중", () => {
    expect(gameStatus({ attendees: drawn, status: "draft", draft_rev: 5, published_rev: 0 }).label).toBe("라인업 짜는 중");
  });

  it("게시 후 바뀐 게 없으면 게시됨, 있으면 게시 후 수정됨", () => {
    const pub = gameStatus({ attendees: drawn, status: "published", draft_rev: 5, published_rev: 5 });
    expect(pub).toEqual({ label: "게시됨", tone: "lime" });
    expect(gameStatus({ attendees: drawn, status: "published", draft_rev: 6, published_rev: 5 }).label).toBe("게시 후 수정됨");
  });

  it("게시한 뒤 추첨을 되돌린 경기는 '게시 후 수정됨'(공유 링크가 살아 있어 게시 상태를 먼저 알린다)", () => {
    expect(gameStatus({ attendees: undrawn, status: "published", draft_rev: 9, published_rev: 5 }).label).toBe("게시 후 수정됨");
  });
});
