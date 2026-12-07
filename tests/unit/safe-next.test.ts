import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";

const FALLBACK = "/auth/after-login";

describe("safeNext", () => {
  it("null은 기본 경로", () => expect(safeNext(null)).toBe(FALLBACK));
  it("같은 사이트 경로는 유지", () => expect(safeNext("/t/abc?x=1")).toBe("/t/abc?x=1"));
  it.each(["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "https://evil.com", "javascript:alert(1)"])(
    "%j 는 거부",
    (v) => expect(safeNext(v)).toBe(FALLBACK),
  );
});
