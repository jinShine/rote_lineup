import { describe, expect, it } from "vitest";
import { rpcReason } from "@/lib/action-result";

describe("rpcReason", () => {
  it("P0001은 메시지(사유 코드)를 그대로 돌려준다", () => {
    expect(rpcReason({ code: "P0001", message: "not_owner" })).toBe("not_owner");
  });
  it("42501은 forbidden", () => {
    expect(rpcReason({ code: "42501", message: "x" })).toBe("forbidden");
  });
  it("23505는 duplicate", () => {
    expect(rpcReason({ code: "23505", message: "x" })).toBe("duplicate");
  });
  it("그 밖은 unknown", () => {
    expect(rpcReason({ code: "XX000", message: "boom" })).toBe("unknown");
    expect(rpcReason({ message: "boom" })).toBe("unknown");
  });
});
