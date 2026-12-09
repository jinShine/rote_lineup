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

  it("경기 수 표시: 쿼터는 N쿼터, 전후반은 경기 설정 추천 상자처럼 N하프", () => {
    expect(periodCount("quarter", 6)).toBe("6쿼터");
    expect(periodCount("half", 2)).toBe("2하프");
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
