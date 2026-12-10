import { describe, expect, it } from "vitest";
import { isDrawn } from "@/lib/game/drawn";
import { REASON_CODES, reasonCopy } from "@/lib/reason-copy";

describe("reasonCopy", () => {
  it("maps every known reason code to Korean copy", () => {
    for (const code of REASON_CODES) {
      const text = reasonCopy(code, { scope: "settings", max: 12 });
      expect(text).toMatch(/[가-힣]/);
      expect(text).not.toBe("잠시 후 다시 시도해주세요");
    }
  });

  it("uses the agreed copy for auth and membership", () => {
    expect(reasonCopy("not_authenticated")).toBe("다시 로그인해주세요");
    expect(reasonCopy("not_member")).toBe("모임 멤버만 할 수 있어요");
    expect(reasonCopy("invalid_player")).toBe("보관된 팀원이 있어요. 새로고침 후 다시 시도해주세요");
  });

  it("explains a failed draft import", () => {
    expect(reasonCopy("invalid_draft")).toBe("짜 둔 라인업을 불러오지 못했어요. 처음부터 다시 짜주세요");
    expect(reasonCopy("name_taken")).toBe("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요");
  });

  it("falls back for unknown codes, honoring ctx.fallback", () => {
    expect(reasonCopy("nope")).toBe("잠시 후 다시 시도해주세요");
    expect(reasonCopy("nope", { fallback: "저장하지 못했어요. 잠시 후 다시 시도해주세요." })).toBe(
      "저장하지 못했어요. 잠시 후 다시 시도해주세요.",
    );
  });

  it("varies already_drawn by scope", () => {
    expect(reasonCopy("already_drawn", { scope: "settings" })).toBe("추첨 뒤에는 종목과 팀 수를 바꿀 수 없어요.");
    expect(reasonCopy("already_drawn")).toBe("추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요");
  });

  it("explains a stale match order", () => {
    expect(reasonCopy("invalid_order")).toBe("쿼터가 바뀌었어요. 다시 확인해주세요");
  });

  it("uses the period unit for half games", () => {
    expect(reasonCopy("invalid_order", { unit: "하프" })).toBe("하프가 바뀌었어요. 다시 확인해주세요");
    expect(reasonCopy("too_many_matches")).toBe("쿼터는 30개까지 만들 수 있어요");
    expect(reasonCopy("too_many_matches", { unit: "하프" })).toBe("하프는 30개까지 만들 수 있어요");
  });

  it("refuses to exclude the last attendee", () => {
    expect(reasonCopy("last_attendee")).toBe("마지막 남은 참석자는 제외할 수 없어요");
  });

  it("explains exclusion failures", () => {
    expect(reasonCopy("not_drawn")).toBe("팀 추첨을 먼저 해주세요");
    expect(reasonCopy("invalid_fill")).toBe("배치가 바뀌었어요. 다시 골라주세요");
    expect(reasonCopy("already_excluded")).toBe("이미 제외된 선수예요");
  });

  it("interpolates the name length", () => {
    expect(reasonCopy("invalid_name", { max: 12 })).toBe("이름은 1~12자로 적어주세요.");
  });
});

describe("score reason codes", () => {
  it("uses the agreed copy", () => {
    expect(reasonCopy("invalid_side")).toBe("팀이 바뀌었어요. 새로고침 후 다시 기록해주세요");
    expect(reasonCopy("invalid_scorer")).toBe("선수 명단이 바뀌었어요. 다시 골라주세요");
    expect(reasonCopy("has_goals")).toBe("득점 기록이 있어 무승부로 표시할 수 없어요");
  });
});

describe("isDrawn", () => {
  it("ignores excluded attendees that still carry a side", () => {
    expect(isDrawn([{ side_id: "s", excluded_at: "2026-01-01" }])).toBe(false);
    expect(isDrawn([{ side_id: "s", excluded_at: null }])).toBe(true);
    expect(isDrawn([{ side_id: null, excluded_at: null }])).toBe(false);
    expect(isDrawn([])).toBe(false);
  });
});
