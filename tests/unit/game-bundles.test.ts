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
