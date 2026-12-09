import { describe, expect, it } from "vitest";
import { drawTeams, swapAcross } from "@/lib/game/draw";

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
