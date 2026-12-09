import { describe, expect, it } from "vitest";
import { buildDrawPayload, drawTeams, swapAcross } from "@/lib/game/draw";
import { PRESETS } from "@/lib/game/formats";
import { defaultSlots } from "@/lib/game/placements";

// 시드 고정 LCG
function lcg(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe("drawTeams", () => {
  it("17명 3팀은 6/6/5로 나누고 모두 한 번씩 배정한다", () => {
    const ids = Array.from({ length: 17 }, (_, i) => `p${i}`);
    const t = drawTeams(ids, 3, lcg(7));
    expect([t.A.length, t.B.length, t.C.length]).toEqual([6, 6, 5]);
    expect([...t.A, ...t.B, ...t.C].sort()).toEqual([...ids].sort());
  });
  it("2명 2팀은 1/1", () => {
    const t = drawTeams(["a", "b"], 2, lcg(1));
    expect([t.A.length, t.B.length, t.C.length]).toEqual([1, 1, 0]);
  });
  it("입력 배열을 바꾸지 않는다", () => {
    const ids = ["a", "b", "c", "d"];
    drawTeams(ids, 2, lcg(3));
    expect(ids).toEqual(["a", "b", "c", "d"]);
  });
});

describe("swapAcross", () => {
  it("두 사람의 팀과 순서를 맞바꾼다", () => {
    const t = swapAcross({ A: ["a1", "a2"], B: ["b1", "b2"], C: [] }, "a2", "b1");
    expect(t).toEqual({ A: ["a1", "b1"], B: ["a2", "b2"], C: [] });
  });
});

describe("buildDrawPayload", () => {
  const preset = PRESETS.futsal[5];
  const teams = { A: ["a1", "a2", "a3", "a4", "a5", "a6"], B: ["b1", "b2"], C: ["c1", "c2"] };
  const matches = [
    { id: "m0", home: "A", away: "B" },
    { id: "m1", home: "B", away: "C" },
    { id: "m2", home: "A", away: "C" },
  ] as const;

  it("assign은 팀별 순서대로 모든 선수를 한 번씩 담는다", () => {
    const { assign } = buildDrawPayload(teams, [...matches], preset);
    expect(assign).toHaveLength(10);
    expect(assign.filter((a) => a.label === "A").map((a) => [a.attendee_id, a.order])).toEqual(
      teams.A.map((id, i) => [id, i]),
    );
  });

  it("쿼터마다 두 팀 선수 전원의 슬롯을 만들고, 팀의 출전 회차로 벤치를 돌린다", () => {
    const { slots } = buildDrawPayload(teams, [...matches], preset);
    expect(slots.filter((s) => s.match_id === "m0")).toHaveLength(8);
    expect(slots.filter((s) => s.match_id === "m1")).toHaveLength(4);
    // A팀의 첫 출전(m0)과 두 번째 출전(m2)은 defaultSlots의 appearance 0, 1과 같다
    const benchOf = (mid: string) =>
      slots.filter((s) => s.match_id === mid && s.role === "bench").map((s) => s.attendee_id);
    const want = (appearance: number) =>
      defaultSlots(teams.A, preset, appearance)
        .filter((s) => s.role === "bench")
        .map((s) => s.attendeeId);
    expect(benchOf("m0")).toEqual(want(0));
    expect(benchOf("m2")).toEqual(want(1));
    expect(benchOf("m0")).not.toEqual(benchOf("m2"));
  });

  it("슬롯은 DB 형식(pos·x·d)으로 바꾼다", () => {
    const { slots } = buildDrawPayload({ A: ["a"], B: ["b"], C: [] }, [{ id: "m", home: "A", away: "B" }], preset);
    expect(slots[0]).toEqual({ match_id: "m", attendee_id: "a", role: "field", pos: "GK", x: 50, d: 0.03 });
  });
});

describe("drawTeams with bundles", () => {
  const cases = [
    { n: 7, t: 2 as const, groups: [[0, 1, 2], [3, 4]] },
    { n: 9, t: 3 as const, groups: [[0, 1, 2], [3, 4, 5], [6, 7]] },
    { n: 10, t: 3 as const, groups: [[0, 1, 2, 3], [4, 5]] },
    { n: 8, t: 2 as const, groups: [[0, 1, 2, 3]] },
  ];
  it("시드 50개 모두 인원 차 1 이하, 같은 묶음은 한 팀에 연속으로 배치한다", () => {
    for (const c of cases) {
      const ids = Array.from({ length: c.n }, (_, i) => `p${i}`);
      const bundles = new Map<string, number>();
      c.groups.forEach((g, b) => g.forEach((i) => bundles.set(`p${i}`, b + 1)));
      for (let seed = 1; seed <= 50; seed++) {
        const t = drawTeams(ids, c.t, lcg(seed), bundles);
        const arrs = [t.A, t.B, t.C].slice(0, c.t);
        const lens = arrs.map((a) => a.length);
        expect(Math.max(...lens) - Math.min(...lens)).toBeLessThanOrEqual(1);
        expect([...t.A, ...t.B, ...t.C].sort()).toEqual([...ids].sort());
        for (const g of c.groups) {
          const gids = g.map((i) => `p${i}`);
          const arr = arrs.find((a) => a.includes(gids[0]))!;
          const idx = gids.map((id) => arr.indexOf(id));
          expect(idx.every((i) => i >= 0)).toBe(true);
          expect(Math.max(...idx) - Math.min(...idx)).toBe(gids.length - 1);
        }
      }
    }
  });
});

describe("drawTeams bundle edge cases", () => {
  const contiguous = (arr: string[], gids: string[]) => {
    const idx = gids.map((id) => arr.indexOf(id));
    return idx.every((i) => i >= 0) && Math.max(...idx) - Math.min(...idx) === gids.length - 1;
  };
  it("인원이 팀 수의 2배 미만이면 던지지 않고 묶음을 무시한다", () => {
    const bundles = new Map([["a", 1], ["b", 1], ["c", 1]]);
    const t = drawTeams(["a", "b", "c"], 2, lcg(1), bundles);
    expect([...t.A, ...t.B, ...t.C].sort()).toEqual(["a", "b", "c"]);
  });
  it("현재 참석자 한 명뿐인 묶음 번호는 혼자인 사람과 같다", () => {
    const ids = Array.from({ length: 6 }, (_, i) => `p${i}`);
    for (let seed = 1; seed <= 20; seed++) {
      const t = drawTeams(ids, 2, lcg(seed), new Map([["p0", 1]]));
      expect([t.A.length, t.B.length]).toEqual([3, 3]);
    }
  });
  it("30명 3팀에서 여러 묶음과 혼자인 사람이 고르게 나뉘고 연속이다", () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const groups = [[0, 1, 2, 3], [4, 5, 6], [7, 8], [9, 10, 11, 12, 13]];
    const bundles = new Map<string, number>();
    groups.forEach((g, b) => g.forEach((i) => bundles.set(`p${i}`, b + 1)));
    for (let seed = 1; seed <= 50; seed++) {
      const t = drawTeams(ids, 3, lcg(seed), bundles);
      expect([t.A.length, t.B.length, t.C.length]).toEqual([10, 10, 10]);
      for (const g of groups) {
        const gids = g.map((i) => `p${i}`);
        const arr = [t.A, t.B, t.C].find((a) => a.includes(gids[0]))!;
        expect(contiguous(arr, gids)).toBe(true);
      }
    }
  });
  it("시드가 다르면 배치도 달라진다", () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const bundles = new Map([["p0", 1], ["p1", 1]]);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 10; seed++) seen.add(JSON.stringify(drawTeams(ids, 2, lcg(seed), bundles)));
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("drawTeams 묶음을 고르게 나눌 수 없을 때", () => {
  it("throw하지 않고 묶음 없는 추첨과 같은 결과를 낸다", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    // 2팀 6명에 4명 묶음 → 한 팀 최대 3명이라 불가
    const bundles = new Map([["a", 1], ["b", 1], ["c", 1], ["d", 1]]);
    const got = drawTeams(ids, 2, lcg(5), bundles);
    expect(got).toEqual(drawTeams(ids, 2, lcg(5)));
  });
});
