import { describe, expect, it } from "vitest";
import { checkBundles, teamSizes, type BundleInput } from "@/lib/game/bundles";

// 묶음 크기 목록으로 참석자를 만든다. extra는 혼자인 사람 수
function people(sizes: number[], extra: number): BundleInput[] {
  const out: BundleInput[] = [];
  sizes.forEach((s, b) => {
    for (let i = 0; i < s; i++) out.push({ id: `b${b}-${i}`, bundle: b + 1 });
  });
  for (let i = 0; i < extra; i++) out.push({ id: `s${i}`, bundle: null });
  return out;
}

describe("teamSizes", () => {
  it("큰 크기부터 나눈다", () => {
    expect(teamSizes(7, 2)).toEqual([4, 3]);
    expect(teamSizes(9, 3)).toEqual([3, 3, 3]);
    expect(teamSizes(10, 3)).toEqual([4, 3, 3]);
  });
});

describe("checkBundles", () => {
  it("크기 조합으로 불가능하면 skewed", () => {
    expect(checkBundles(people([2, 2, 2], 0), 2)).toEqual({ ok: false, reason: "skewed", maxTeam: 3 });
  });
  it("묶음이 한 팀 최대보다 크면 too_big", () => {
    expect(checkBundles(people([4], 2), 2)).toEqual({ ok: false, reason: "too_big", maxTeam: 3 });
  });
  it("가능한 조합은 ok", () => {
    expect(checkBundles(people([4, 3], 0), 2)).toEqual({ ok: true });
    expect(checkBundles(people([3, 3, 2], 1), 3)).toEqual({ ok: true });
    expect(checkBundles(people([], 6), 2)).toEqual({ ok: true });
  });
  it("인원이 팀 수의 2배 미만이면 판정하지 않는다", () => {
    expect(checkBundles(people([3], 0), 2)).toEqual({ ok: true });
  });
});

describe("previewBundle", () => {
  it("고른 사람에게 새 번호(최대+1)를 준다", async () => {
    const { previewBundle } = await import("@/lib/game/bundles");
    const out = previewBundle(people([], 3), ["s0", "s1"]);
    expect(out.map((a) => a.bundle)).toEqual([1, 1, null]);
  });
  it("이미 묶인 사람을 고르면 그 묶음 전원과 합친다", async () => {
    const { previewBundle } = await import("@/lib/game/bundles");
    const out = previewBundle(people([2, 2], 1), ["b0-0", "s0"]);
    expect(out.map((a) => a.bundle)).toEqual([3, 3, 2, 2, 3]);
  });
});

describe("dropLonelyBundles", () => {
  it("한 명만 남은 묶음은 푼다", async () => {
    const { dropLonelyBundles } = await import("@/lib/game/bundles");
    const out = dropLonelyBundles([...people([2], 0).slice(0, 1), ...people([], 1)]);
    expect(out.map((a) => a.bundle)).toEqual([null, null]);
    const kept = dropLonelyBundles(people([2], 1));
    expect(kept.map((a) => a.bundle)).toEqual([1, 1, null]);
  });
});

describe("bundleFailCopy", () => {
  it("제목과 이유 한 줄", async () => {
    const { bundleFailCopy } = await import("@/lib/game/bundles");
    expect(bundleFailCopy(2, { reason: "too_big", maxTeam: 3 })).toEqual({
      title: "이렇게 묶으면 2팀을 고르게 나눌 수 없어요",
      reason: "한 팀은 최대 3명이에요",
    });
    expect(bundleFailCopy(3, { reason: "skewed", maxTeam: 2 }).reason).toBe("묶음 크기 때문에 인원이 한쪽으로 쏠려요");
  });
});
