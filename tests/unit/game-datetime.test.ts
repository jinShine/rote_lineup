import { describe, expect, it } from "vitest";
import { formatGameDateShort, seoulDateTime, seoulStartOfToday } from "@/lib/game/datetime";

describe("formatGameDateShort", () => {
  it("서울 시각 기준 'M/D (요일)'", () => {
    expect(formatGameDateShort("2026-12-13T19:00:00+09:00")).toBe("12/13 (일)");
    // UTC로는 전날이어도 서울 날짜를 쓴다
    expect(formatGameDateShort("2026-12-12T15:30:00Z")).toBe("12/13 (일)");
  });
});

describe("seoulDateTime", () => {
  it("저장된 시각을 서울 기준 날짜·시간 입력값으로 나눈다", () => {
    expect(seoulDateTime("2026-12-12T15:30:00Z")).toEqual({ date: "2026-12-13", time: "00:30" });
    expect(seoulDateTime("2026-12-20T19:05:00+09:00")).toEqual({ date: "2026-12-20", time: "19:05" });
  });
});

describe("seoulStartOfToday", () => {
  it("서울 날짜 기준 오늘 0시(ISO)", () => {
    // UTC 12/12 16:00 = 서울 12/13 01:00 → 서울 12/13 0시
    expect(seoulStartOfToday(new Date("2026-12-12T16:00:00Z"))).toBe("2026-12-13T00:00:00+09:00");
    expect(seoulStartOfToday(new Date("2026-12-13T14:59:00Z"))).toBe("2026-12-13T00:00:00+09:00");
  });
});
