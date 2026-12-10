import { describe, expect, it } from "vitest";
import {
  ago,
  chipScore,
  matchScore,
  nextGameStart,
  resultOneLiner,
  scoreLine,
  scorerList,
  standings,
  summaryText,
  topScorers,
  type ScoredMatch,
} from "@/lib/game/score";

const g = (side: "A" | "B" | "C", scorerName: string | null = null, voided = false) => ({ side, scorerName, voided });
const m = (home: "A" | "B" | "C", away: "A" | "B" | "C", goals: ReturnType<typeof g>[] = [], drawMarked = false): ScoredMatch => ({
  home,
  away,
  drawMarked,
  goals,
});

describe("matchScore", () => {
  it("returns null when no goals and not draw-marked", () => {
    expect(matchScore(m("A", "B"))).toBeNull();
  });
  it("returns null when all goals voided", () => {
    expect(matchScore(m("A", "B", [g("A", "x", true)]))).toBeNull();
  });
  it("0:0 when draw-marked", () => {
    expect(matchScore(m("A", "B", [], true))).toEqual({ home: 0, away: 0 });
  });
  it("counts valid goals per side", () => {
    expect(matchScore(m("A", "B", [g("A"), g("A"), g("B"), g("B", null, true)]))).toEqual({ home: 2, away: 1 });
  });
});

describe("standings", () => {
  it("orders by points then goal difference", () => {
    // A: 2승 1패 gd +1(3-0,1-0,0-3 → gf4 ga3), B: 2승 1패 gd +3
    const rows = standings(
      ["A", "B", "C"],
      [
        m("A", "C", [g("A")]),
        m("A", "C", [g("A")]),
        m("C", "A", [g("C"), g("C")]),
        m("B", "C", [g("B"), g("B"), g("B")]),
        m("B", "C", [g("B"), g("B")]),
        m("C", "B", [g("C")]),
      ],
    );
    expect(rows.map((r) => r.team)).toEqual(["B", "A", "C"]);
    expect(rows[0]).toMatchObject({ w: 2, l: 1, gf: 5, ga: 1 + 0 + 0, pts: 6 });
    expect(rows[0].gd).toBe(rows[0].gf - rows[0].ga);
  });
  it("breaks ties by goals for then team letter", () => {
    // B 2무(승점 2), C·A 승점·득실 동률이면 다득점 C 먼저
    const rows = standings(
      ["A", "B", "C"],
      [m("A", "B", [g("A"), g("B")]), m("C", "B", [g("C"), g("C"), g("C"), g("B"), g("B"), g("B")])],
    );
    expect(rows.map((r) => r.team)).toEqual(["B", "C", "A"]);
  });
  it("ignores unrecorded quarters", () => {
    const rows = standings(["A", "B"], [m("A", "B")]);
    expect(rows.every((r) => r.w === 0 && r.d === 0 && r.l === 0 && r.gd === 0)).toBe(true);
    expect(rows).toHaveLength(2);
  });
  it("counts a draw as 1 point each", () => {
    const rows = standings(["A", "B"], [m("A", "B", [], true)]);
    expect(rows.map((r) => [r.d, r.pts])).toEqual([[1, 1], [1, 1]]);
  });
});

describe("topScorers", () => {
  it("skips voided and unnamed, sorts by goals then name", () => {
    expect(
      topScorers([g("A", "서동현"), g("A", "김민수"), g("B", "서동현"), g("A", null), g("A", "박", true)], 5),
    ).toEqual([
      { name: "서동현", goals: 2 },
      { name: "김민수", goals: 1 },
    ]);
  });
  it("applies limit", () => {
    expect(topScorers([g("A", "가"), g("A", "나")], 1)).toHaveLength(1);
  });
});

describe("scoreLine / chipScore", () => {
  it("formats recorded and unrecorded", () => {
    expect(scoreLine("1Q", m("A", "B", [g("A"), g("A"), g("B")]))).toBe("1Q A팀 2 : 1 B팀");
    expect(scoreLine("1Q", m("A", "B"))).toBe("1Q A팀 vs B팀 · 기록 없음");
    expect(scoreLine("전반", m("A", "B", [g("A")]))).toBe("전반 A팀 1 : 0 B팀");
    expect(scoreLine("후반", m("A", "B"))).toBe("후반 A팀 vs B팀 · 기록 없음");
  });
  it("chipScore", () => {
    expect(chipScore(m("A", "B", [g("A"), g("A"), g("B")]))).toBe("2:1");
    expect(chipScore(m("A", "B"))).toBeNull();
  });
});

describe("resultOneLiner", () => {
  it("shows leader with non-zero counts", () => {
    const matches = [m("A", "B", [g("A")]), m("A", "C", [g("A")]), m("B", "C", [], true)];
    expect(resultOneLiner(["A", "B", "C"], matches)).toBe("A팀 1위 · 2승");
    expect(resultOneLiner(["A", "B"], [m("A", "B", [g("A")]), m("A", "B", [], true), m("A", "B", [g("A")])])).toBe("A팀 1위 · 2승 1무");
  });
  it("is 기록 없음 when nothing recorded", () => {
    expect(resultOneLiner(["A", "B"], [m("A", "B")])).toBe("기록 없음");
  });
});

describe("summaryText", () => {
  const base = {
    teamName: "FC 수요일",
    startsAt: "2026-12-12T19:00:00+09:00",
    periodMode: "quarter" as const,
    teams: ["A", "B"] as ("A" | "B")[],
    shareUrl: "https://rote.app/s/tok",
  };
  const matches = [
    m("A", "B", [g("A", "서동현"), g("A", "서동현"), g("B", "김민수")]),
    m("A", "B", [g("B", "김민수"), g("B", "이")]),
    m("A", "B"),
  ];
  it("matches prototype format", () => {
    const lines = summaryText({ ...base, matches }).split("\n");
    expect(lines[0]).toBe("⚽ FC 수요일 · 12/12 (토)");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("1Q A팀 2 : 1 B팀");
    expect(lines[3]).toBe("2Q A팀 0 : 2 B팀");
    expect(lines[4]).toBe("3Q A팀 vs B팀 · 기록 없음");
    expect(lines[5]).toBe("");
    expect(lines[6]).toBe("🏆 1위 B팀 1승 0무 1패 / 2위 A팀 1승 0무 1패");
    expect(lines[7]).toBe("⚽ 득점 김민수 2, 서동현 2, 이 1");
    expect(lines[8]).toBe("");
    expect(lines[9]).toBe("자세히 보기 https://rote.app/s/tok");
    expect(lines).toHaveLength(10);
  });
  it("omits link line when shareUrl null", () => {
    const text = summaryText({ ...base, matches, shareUrl: null });
    expect(text).not.toContain("자세히 보기");
    expect(text.endsWith("\n")).toBe(false);
  });
  it("omits trophy line when nothing recorded", () => {
    const text = summaryText({ ...base, matches: [m("A", "B")] });
    expect(text).not.toContain("🏆");
    expect(text).not.toContain("득점");
    // 기록·득점자가 없고 링크만 있어도 빈 줄이 두 번 이어지지 않는다
    expect(text).not.toContain("\n\n\n");
    expect(text.split("\n")).toEqual(["⚽ FC 수요일 · 12/12 (토)", "", "1Q A팀 vs B팀 · 기록 없음", "", "자세히 보기 https://rote.app/s/tok"]);
  });
  it("uses half labels", () => {
    const text = summaryText({ ...base, periodMode: "half", matches: [m("A", "B", [g("A")]), m("A", "B")], shareUrl: null });
    expect(text).toContain("전반 A팀 1 : 0 B팀");
    expect(text).toContain("후반 A팀 vs B팀 · 기록 없음");
  });
});

describe("scorerList", () => {
  // 처음 넣은 순서대로 묶고, 2골 이상일 때만 골 수를 붙인다
  it("groups names in first-scored order with counts over one", () => {
    expect(scorerList(["서동현", "김민수", "서동현"])).toBe("서동현 2, 김민수");
    expect(scorerList(["김민수"])).toBe("김민수");
    expect(scorerList([])).toBe("");
  });
});

describe("ago", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  it("formats relative time", () => {
    expect(ago("2026-12-10T09:59:30Z", now)).toBe("방금");
    expect(ago("2026-12-10T09:55:00Z", now)).toBe("5분 전");
    expect(ago("2026-12-10T07:00:00Z", now)).toBe("3시간 전");
  });
});

describe("nextGameStart", () => {
  it("adds 7 days keeping time", () => {
    expect(nextGameStart("2026-12-05T19:30:00+09:00", new Date("2026-12-06T03:00:00Z"))).toEqual({ date: "2026-12-12", time: "19:30" });
  });
  it("rolls forward past dates", () => {
    // 2026-11-21(토) 경기, 오늘 2026-12-10(서울) → 12-12(토)
    expect(nextGameStart("2026-11-21T19:00:00+09:00", new Date("2026-12-10T03:00:00Z"))).toEqual({ date: "2026-12-12", time: "19:00" });
  });
});
