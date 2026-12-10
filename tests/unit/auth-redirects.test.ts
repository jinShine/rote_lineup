import { describe, expect, it } from "vitest";
import { callbackFailure, guardRedirect, landingLoginNext, landingNotice } from "@/lib/auth-redirects";

const u = (path: string) => new URL(path, "http://localhost:3000");

describe("guardRedirect", () => {
  it("guardRedirect sends anonymous /t/x?tab=1 to /?next=%2Ft%2Fx%3Ftab%3D1", () => {
    expect(guardRedirect(u("/t/x?tab=1"), false)).toBe("/?next=%2Ft%2Fx%3Ftab%3D1");
  });
  it("guardRedirect protects /try/publish but not /try", () => {
    expect(guardRedirect(u("/try/publish"), false)).toBe("/?next=%2Ftry%2Fpublish");
    expect(guardRedirect(u("/try"), false)).toBeNull();
    expect(guardRedirect(u("/teams/new"), false)).toBe("/?next=%2Fteams%2Fnew");
    expect(guardRedirect(u("/t/x"), true)).toBeNull();
  });
  it("guardRedirect sends signed-in / to /auth/after-login", () => {
    expect(guardRedirect(u("/"), true)).toBe("/auth/after-login");
    expect(guardRedirect(u("/"), false)).toBeNull();
  });
  it("guardRedirect keeps safe next", () => {
    expect(guardRedirect(u("/?next=/t/x"), true)).toBe("/auth/after-login?next=%2Ft%2Fx");
  });
  it("guardRedirect drops //evil.com next", () => {
    expect(guardRedirect(u("/?next=//evil.com"), true)).toBe("/auth/after-login");
    expect(guardRedirect(u("/?next=/auth/after-login"), true)).toBe("/auth/after-login");
  });
  it("guardRedirect leaves / alone when login param present", () => {
    expect(guardRedirect(u("/?login=failed"), true)).toBeNull();
    expect(guardRedirect(u("/?login=cancelled&next=/t/x"), true)).toBeNull();
  });
});

describe("callbackFailure", () => {
  it("callbackFailure maps access_denied to cancelled and keeps next", () => {
    expect(callbackFailure(new URLSearchParams("error=access_denied&next=/try/publish"))).toBe(
      "/?login=cancelled&next=%2Ftry%2Fpublish",
    );
  });
  it("callbackFailure maps other errors to failed", () => {
    expect(callbackFailure(new URLSearchParams("error=server_error"))).toBe("/?login=failed");
    // 교환 실패(error 쿼리 없음)도 failed
    expect(callbackFailure(new URLSearchParams("code=abc&next=/t/x"))).toBe("/?login=failed&next=%2Ft%2Fx");
    expect(callbackFailure(new URLSearchParams("error=x&next=//evil.com"))).toBe("/?login=failed");
  });
});

describe("landingNotice", () => {
  it("cancelled", () =>
    expect(landingNotice("cancelled")).toBe("카카오 동의가 취소됐어요. 다시 시도하려면 아래 버튼을 눌러주세요"));
  it("failed", () => expect(landingNotice("failed")).toBe("로그인하지 못했어요. 다시 시도해주세요"));
  it("other", () => {
    expect(landingNotice(null)).toBeNull();
    expect(landingNotice("x")).toBeNull();
  });
});

describe("landingLoginNext", () => {
  it("wraps safe next in after-login", () => {
    expect(landingLoginNext("/t/x?y=1")).toBe("/auth/after-login?next=%2Ft%2Fx%3Fy%3D1");
    expect(landingLoginNext(null)).toBe("/auth/after-login");
    expect(landingLoginNext("//evil.com")).toBe("/auth/after-login");
  });
});
