import { POSITIONS } from "@/features/roster/positions";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORMAT,
  FORMATS,
  PRESETS,
  canUseHalf,
  isBigFormat,
  type Sport,
} from "@/lib/game/formats";

describe("formats", () => {
  it("종목별 포맷 목록과 기본값", () => {
    expect(FORMATS.futsal).toEqual([4, 5, 6, 7]);
    expect(FORMATS.soccer).toEqual([8, 9, 11]);
    expect(DEFAULT_FORMAT).toEqual({ futsal: 5, soccer: 11 });
  });

  it("모든 프리셋은 포맷 인원수와 길이가 같고 슬롯 0이 GK", () => {
    for (const sport of ["futsal", "soccer"] as Sport[]) {
      for (const f of FORMATS[sport]) {
        const preset = PRESETS[sport][f];
        expect(preset).toHaveLength(f);
        expect(preset[0].pos).toBe("GK");
      }
    }
  });

  it("isBigFormat은 9인 이상", () => {
    expect(isBigFormat(8)).toBe(false);
    expect(isBigFormat(9)).toBe(true);
    expect(isBigFormat(11)).toBe(true);
  });

  it("전후반은 축구 2팀만", () => {
    expect(canUseHalf("soccer", 2)).toBe(true);
    expect(canUseHalf("soccer", 3)).toBe(false);
    expect(canUseHalf("futsal", 2)).toBe(false);
  });
});

describe("preset labels", () => {
  it("모든 프리셋 라벨이 POSITIONS 목록에 있다", () => {
    for (const sport of ["futsal", "soccer"] as Sport[]) {
      for (const f of FORMATS[sport]) {
        for (const slot of PRESETS[sport][f]) {
          expect(POSITIONS[sport] as readonly string[]).toContain(slot.pos);
        }
      }
    }
  });
});
