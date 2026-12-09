import { describe, expect, it } from "vitest";
import {
  pairingAt,
  periodCount,
  periodLabel,
  playCounts,
  recommendPeriods,
  TIME_DEFAULTS,
  TIME_RANGE,
  TIME_STEP,
} from "@/lib/game/periods";

const base = { periodMode: "quarter" as const, rental: 120, brk: 15 };

describe("recommendPeriods", () => {
  it("2팀", () => {
    expect(recommendPeriods({ ...base, teamCount: 2, qmin: 15 })).toEqual({
      n: 6,
      avail: 105,
      uneven: false,
    });
    expect(recommendPeriods({ ...base, teamCount: 2, qmin: 25 }).n).toBe(4);
    expect(recommendPeriods({ ...base, teamCount: 2, qmin: 40 }).n).toBe(2);
  });

  it("3팀", () => {
    expect(recommendPeriods({ ...base, teamCount: 3, qmin: 15 }).n).toBe(6);
    expect(recommendPeriods({ ...base, teamCount: 3, qmin: 25 }).n).toBe(3);
    expect(
      recommendPeriods({ ...base, teamCount: 3, qmin: 40, rental: 100, brk: 0 }),
    ).toEqual({ n: 2, avail: 100, uneven: true });
  });

  it("전후반은 최대 2, 최소 1", () => {
    expect(
      recommendPeriods({ ...base, teamCount: 2, qmin: 40, periodMode: "half" }).n,
    ).toBe(2);
    expect(
      recommendPeriods({ ...base, teamCount: 2, qmin: 15, periodMode: "half" }).n,
    ).toBe(2);
    expect(
      recommendPeriods({ ...base, teamCount: 2, qmin: 90, periodMode: "half" }).n,
    ).toBe(1);
  });

  it("가용 시간이 쿼터보다 짧아도 최소 1쿼터", () => {
    expect(recommendPeriods({ ...base, teamCount: 2, qmin: 120 }).n).toBe(1);
  });
});

describe("pairing / label / counts", () => {
  it("대진 순서", () => {
    expect(pairingAt(2, 5)).toEqual(["A", "B"]);
    expect(pairingAt(3, 0)).toEqual(["A", "B"]);
    expect(pairingAt(3, 4)).toEqual(["B", "C"]);
    expect(pairingAt(3, 5)).toEqual(["A", "C"]);
  });

  it("쿼터 라벨", () => {
    expect(periodLabel("quarter", 0, 6)).toBe("1Q");
    expect(periodLabel("half", 0, 2)).toBe("전반");
    expect(periodLabel("half", 1, 2)).toBe("후반");
    expect(periodLabel("half", 3, 4)).toBe("2경기 후반");
    expect(periodLabel("half", 2, 4)).toBe("2경기 전반");
  });

  it("경기 수 표시: 쿼터는 N쿼터, 하프 2개는 전후반, 그 외는 N하프", () => {
    expect(periodCount("quarter", 6)).toBe("6쿼터");
    expect(periodCount("half", 2)).toBe("전후반");
    expect(periodCount("half", 4)).toBe("4하프");
  });

  it("팀별 출전 횟수", () => {
    const pairs = [0, 1, 2].map((i) => pairingAt(3, i));
    expect(playCounts(pairs)).toEqual({ A: 2, B: 2, C: 2 });
  });

  it("시간 기본값", () => {
    expect(TIME_DEFAULTS.rental).toBe(120);
    expect(TIME_DEFAULTS.brk).toBe(15);
    expect(TIME_DEFAULTS.quarter).toEqual({ futsal: 15, soccer: 25 });
    expect(TIME_DEFAULTS.half.soccer).toBe(40);
  });

  it("쿼터 길이는 1분 단위, 대관·휴식 단위는 그대로", () => {
    expect(TIME_STEP).toEqual({ quarter: 1, rental: 10, brk: 5 });
    expect(TIME_RANGE.quarter).toEqual({ min: 5, max: 90 });
  });
});

describe("withObject(을/를)", () => {
  it("받침 없는 말·영문 Q는 '를', 받침 있는 한글은 '을'", async () => {
    const { withObject } = await import("@/lib/game/periods");
    expect(withObject("3Q")).toBe("3Q를");
    expect(withObject("전반")).toBe("전반을");
    expect(withObject("2경기 후반")).toBe("2경기 후반을");
    expect(withObject("하프")).toBe("하프를");
  });

  it("끝이 숫자면 한국어 읽기로 고른다(묶음 1을, 묶음 2를)", async () => {
    const { withObject } = await import("@/lib/game/periods");
    expect(withObject("묶음 1")).toBe("묶음 1을");
    expect(withObject("묶음 2")).toBe("묶음 2를");
    expect(withObject("묶음 3")).toBe("묶음 3을");
    expect(withObject("묶음 4")).toBe("묶음 4를");
    expect(withObject("묶음 6")).toBe("묶음 6을");
    expect(withObject("묶음 9")).toBe("묶음 9를");
    expect(withObject("묶음 10")).toBe("묶음 10을");
  });
});
