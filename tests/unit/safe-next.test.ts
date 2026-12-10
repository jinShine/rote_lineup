import { describe, expect, it } from "vitest";
import { internalPath, safeNext } from "@/lib/safe-next";

const FALLBACK = "/auth/after-login";

describe("safeNext", () => {
  it("null은 기본 경로", () => expect(safeNext(null)).toBe(FALLBACK));
  it("같은 사이트 경로는 유지", () => expect(safeNext("/t/abc?x=1")).toBe("/t/abc?x=1"));
  it.each(["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "https://evil.com", "javascript:alert(1)"])(
    "%j 는 거부",
    (v) => expect(safeNext(v)).toBe(FALLBACK),
  );
});

// 점 세그먼트 정규화 뒤 //evil.com이 되는 입력(open redirect)
const DOT_SEGMENT = ["/.//evil.com", "/..//evil.com", "/%2e//evil.com", "/%2E%2E//evil.com", "/./\\evil.com"];

describe("dot-segment normalization", () => {
  it.each(DOT_SEGMENT)("safeNext %j 는 거부", (v) => expect(safeNext(v)).toBe(FALLBACK));
  it.each(DOT_SEGMENT)("internalPath %j 는 null", (v) => expect(internalPath(v)).toBeNull());
});

describe("internalPath", () => {
  it("internalPath rejects //x, /\\x, /auth/after-login and returns /t/x?y=1", () => {
    expect(internalPath("//x")).toBeNull();
    expect(internalPath("/\\x")).toBeNull();
    expect(internalPath("/auth/after-login")).toBeNull();
    expect(internalPath(null)).toBeNull();
    expect(internalPath("/t/x?y=1")).toBe("/t/x?y=1");
  });
  it("safeNext는 /auth/ 경로도 유지한다(after-login 안의 next 보존)", () =>
    expect(safeNext("/auth/after-login?next=%2Ft%2Fx")).toBe("/auth/after-login?next=%2Ft%2Fx"));
});
