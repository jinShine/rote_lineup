import { describe, expect, it } from "vitest";
import { gameStatus } from "@/lib/game/gameStatus";

const undrawn = [{ side_id: null, excluded_at: null }];
const drawn = [{ side_id: "s1", excluded_at: null }];
// 기록이 없는 미래 경기 기본값. 서울 기준 2026-12-10 정오를 "지금"으로 쓴다
const NOW = new Date("2026-12-10T03:00:00Z");
const base = { starts_at: "2026-12-20T10:00:00Z", recorded: false, goals: 0 };

describe("gameStatus", () => {
  it("추첨 전 → 참석자 고르는 중", () => {
    expect(gameStatus({ ...base, attendees: undrawn, status: "draft", draft_rev: 3, published_rev: 0 }).label).toBe("참석자 고르는 중");
    // 제외된 사람만 팀이 있으면 추첨 전이다(isDrawn 기준)
    expect(
      gameStatus({ ...base, attendees: [{ side_id: "s1", excluded_at: "2026-12-10" }], status: "draft", draft_rev: 1, published_rev: 0 }).label,
    ).toBe("참석자 고르는 중");
  });

  it("추첨됨·게시한 적 없음 → 라인업 짜는 중", () => {
    expect(gameStatus({ ...base, attendees: drawn, status: "draft", draft_rev: 5, published_rev: 0 }).label).toBe("라인업 짜는 중");
  });

  it("게시 후 바뀐 게 없으면 게시됨, 있으면 게시 후 수정됨", () => {
    const pub = gameStatus({ ...base, attendees: drawn, status: "published", draft_rev: 5, published_rev: 5 });
    expect(pub).toEqual({ label: "게시됨", tone: "lime", target: null });
    expect(gameStatus({ ...base, attendees: drawn, status: "published", draft_rev: 6, published_rev: 5 }).label).toBe("게시 후 수정됨");
  });

  it("게시한 뒤 추첨을 되돌린 경기는 '게시 후 수정됨'(공유 링크가 살아 있어 게시 상태를 먼저 알린다)", () => {
    expect(gameStatus({ ...base, attendees: undrawn, status: "published", draft_rev: 9, published_rev: 5 }).label).toBe("게시 후 수정됨");
  });

  it("지난 날짜에 골이 있으면 결과 있음 → result", () => {
    const g = { ...base, starts_at: "2026-12-05T10:00:00Z", recorded: true, goals: 2, attendees: drawn, status: "published", draft_rev: 1, published_rev: 1 };
    expect(gameStatus(g, NOW)).toEqual({ label: "결과 있음", tone: "lime", target: "result" });
  });

  it("지난 날짜에 무승부 표시만 있어도 결과 있음", () => {
    const g = { ...base, starts_at: "2026-12-05T10:00:00Z", recorded: true, goals: 0, attendees: drawn, status: "draft", draft_rev: 1, published_rev: 0 };
    expect(gameStatus(g, NOW).label).toBe("결과 있음");
  });

  it("오늘 게시된 경기에 골이 있으면 경기 중 → score", () => {
    const g = { ...base, starts_at: "2026-12-10T10:00:00Z", recorded: true, goals: 1, attendees: drawn, status: "published", draft_rev: 1, published_rev: 1 };
    expect(gameStatus(g, NOW)).toEqual({ label: "경기 중", tone: "lime", target: "score" });
  });

  it("오늘이어도 게시 전이면 예전 라벨을 유지한다", () => {
    const g = { ...base, starts_at: "2026-12-10T10:00:00Z", recorded: true, goals: 1, attendees: drawn, status: "draft", draft_rev: 1, published_rev: 0 };
    expect(gameStatus(g, NOW)).toEqual({ label: "라인업 짜는 중", tone: "default", target: null });
  });

  it("미래 경기는 영향받지 않는다", () => {
    const g = { ...base, recorded: true, goals: 3, attendees: drawn, status: "published", draft_rev: 1, published_rev: 1 };
    expect(gameStatus(g, NOW)).toEqual({ label: "게시됨", tone: "lime", target: null });
  });

  it("지난 경기라도 기록이 없으면 예전 규칙", () => {
    const g = { ...base, starts_at: "2026-12-05T10:00:00Z", attendees: drawn, status: "published", draft_rev: 1, published_rev: 1 };
    expect(gameStatus(g, NOW).target).toBeNull();
  });
});
