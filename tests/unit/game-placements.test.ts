import { describe, expect, it } from "vitest";
import {
  copySlots,
  defaultSlots,
  fromTop,
  reflowSlots,
  swapSlots,
  toTop,
  type Slot,
} from "@/lib/game/placements";
import { PRESETS } from "@/lib/game/formats";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const benchIdx = (members: string[], appearance: number, k: number) =>
  defaultSlots(members, PRESETS.futsal[k], appearance)
    .map((s) => (s.role === "bench" ? members.indexOf(s.attendeeId) : -1))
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

  // 직접 옮긴 좌표가 있는 배치: 필드 5명(프리셋과 다른 x/d) + 벤치 3명
  const moved: Slot[] = [
    ...PRESETS.futsal[5].map((p, i) => ({ attendeeId: `f${i}`, role: "field" as const, pos: p.pos, x: 11 + i, d: 0.11 + i / 100 })),
    ...["b0", "b1", "b2"].map((id) => ({ attendeeId: id, role: "bench" as const, pos: null, x: 0, d: 0 })),
  ];

  it("늘리면(5 → 7) 벤치 선수가 순서대로 preset[필드 수 + i] 자리를 받고, 기존 필드는 그대로다", () => {
    const preset = PRESETS.futsal[7];
    const s = reflowSlots(moved, preset);
    const byId = new Map(s.map((x) => [x.attendeeId, x]));
    expect(byId.get("b0")).toEqual({ attendeeId: "b0", role: "field", pos: preset[5].pos, x: preset[5].x, d: preset[5].d });
    expect(byId.get("b1")).toEqual({ attendeeId: "b1", role: "field", pos: preset[6].pos, x: preset[6].x, d: preset[6].d });
    // 자리가 모자란 벤치 선수는 벤치에 남는다
    expect(byId.get("b2")).toEqual({ attendeeId: "b2", role: "bench", pos: null, x: 0, d: 0 });
    for (const f of moved.slice(0, 5)) expect(byId.get(f.attendeeId)).toEqual(f);
    expect(s).toHaveLength(moved.length);
  });

  it("줄이면(5 → 4) fields.slice(k)가 벤치로 가고, 남는 선수는 x/d·포지션이 그대로다", () => {
    const s = reflowSlots(moved, PRESETS.futsal[4]);
    const byId = new Map(s.map((x) => [x.attendeeId, x]));
    for (const f of moved.slice(0, 4)) expect(byId.get(f.attendeeId)).toEqual(f);
    expect(byId.get("f4")).toEqual({ attendeeId: "f4", role: "bench", pos: null, x: 0, d: 0 });
    for (const id of ["b0", "b1", "b2"]) expect(byId.get(id)!.role).toBe("bench");
    expect(s.map((x) => x.attendeeId).sort()).toEqual(moved.map((x) => x.attendeeId).sort());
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
