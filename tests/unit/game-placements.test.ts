import { describe, expect, it } from "vitest";
import {
  copySlots,
  defaultSlots,
  fromTop,
  reflowSlots,
  swapSlots,
  toTop,
} from "@/lib/game/placements";
import { PRESETS } from "@/lib/game/formats";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const benchIdx = (members: string[], appearance: number, k: number) =>
  defaultSlots(members, PRESETS.futsal[k], appearance)
    .map((s, i) => (s.role === "bench" ? members.indexOf(s.attendeeId) : -1))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);

describe("defaultSlots", () => {
  it("L=7, k=5 벤치가 출전 회차마다 순환한다", () => {
    const m = ids(7);
    expect(benchIdx(m, 0, 5)).toEqual([5, 6]);
    expect(benchIdx(m, 1, 5)).toEqual([3, 4]);
    expect(benchIdx(m, 2, 5)).toEqual([1, 2]);
    expect(benchIdx(m, 3, 5)).toEqual([0, 6]);
  });
  it("L=4, k=5 이면 필드 4명이 프리셋 슬롯 0~3을 받는다", () => {
    const s = defaultSlots(ids(4), PRESETS.futsal[5], 0);
    expect(s.every((x) => x.role === "field")).toBe(true);
    expect(s.map((x) => x.pos)).toEqual(PRESETS.futsal[5].slice(0, 4).map((p) => p.pos));
  });
  it("벤치 슬롯은 pos null, x 0, d 0", () => {
    const b = defaultSlots(ids(7), PRESETS.futsal[5], 0).filter((s) => s.role === "bench");
    expect(b).toHaveLength(2);
    expect(b.every((s) => s.pos === null && s.x === 0 && s.d === 0)).toBe(true);
  });
});

describe("reflowSlots", () => {
  it("필드 7 -> 5인 프리셋: 필드 5, 벤치 2, 아무도 빠지지 않는다", () => {
    const s = reflowSlots(defaultSlots(ids(7), PRESETS.futsal[7], 0), PRESETS.futsal[5]);
    expect(s.filter((x) => x.role === "field")).toHaveLength(5);
    expect(s.filter((x) => x.role === "bench")).toHaveLength(2);
    expect(s.map((x) => x.attendeeId).sort()).toEqual(ids(7).sort());
  });
  it("필드 5/벤치 2 -> 7인 프리셋: 필드 7", () => {
    const s = reflowSlots(defaultSlots(ids(7), PRESETS.futsal[5], 0), PRESETS.futsal[7]);
    expect(s.filter((x) => x.role === "field")).toHaveLength(7);
    expect(s.filter((x) => x.pos === null)).toHaveLength(0);
  });
});

describe("copySlots", () => {
  it("빈 from 은 null", () => {
    expect(copySlots([], defaultSlots(ids(5), PRESETS.futsal[5], 0))).toBeNull();
  });
  it("같은 attendeeId의 배치를 복사한다", () => {
    const from = defaultSlots(ids(5), PRESETS.futsal[5], 0).reverse();
    const to = defaultSlots(ids(5), PRESETS.futsal[5], 0);
    const r = copySlots(from, to)!;
    expect(r.find((s) => s.attendeeId === "p0")).toEqual(from.find((s) => s.attendeeId === "p0"));
  });
});

describe("swapSlots", () => {
  it("필드와 벤치를 맞바꾸면 role이 뒤바뀐다", () => {
    const s = defaultSlots(ids(7), PRESETS.futsal[5], 0);
    const r = swapSlots(s, "p0", "p6");
    expect(r.find((x) => x.attendeeId === "p0")!.role).toBe("bench");
    expect(r.find((x) => x.attendeeId === "p6")!.role).toBe("field");
    expect(r.find((x) => x.attendeeId === "p6")!.pos).toBe("GK");
  });
});

describe("좌표 변환", () => {
  it("fromTop(toTop(d)) 는 d", () => {
    for (const side of ["top", "bottom", "single"] as const) {
      expect(fromTop(toTop(0.4, side), side)).toBeCloseTo(0.4);
    }
  });
  it("범위를 자른다", () => {
    expect(fromTop(-50, "bottom")).toBeCloseTo(1.05);
    expect(fromTop(200, "single")).toBeCloseTo(-0.02);
    expect(fromTop(-50, "single")).toBeCloseTo(1.02);
  });
});
