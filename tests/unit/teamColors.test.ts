import { describe, expect, it } from "vitest";
import { TEAM_COLORS, textOn } from "@/lib/teamColors";

describe("teamColors", () => {
  it("팀 색은 고정값이다", () => {
    expect(TEAM_COLORS).toEqual({ A: "#ff8a3d", B: "#4cc3ff", C: "#e8ecf1" });
  });
  it("밝은 배경에는 어두운 글자, 어두운 배경에는 흰 글자", () => {
    expect(textOn("#ff8a3d")).toBe("#0b0f14");
    expect(textOn("#4cc3ff")).toBe("#0b0f14");
    expect(textOn("#e8ecf1")).toBe("#0b0f14");
    expect(textOn("#2a2f36")).toBe("#ffffff");
  });
});
