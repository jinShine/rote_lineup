// @vitest-environment node
import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "@/proxy";

const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe("proxy matcher", () => {
  it("세션 갱신이 필요한 모든 페이지에서 실행된다", () => {
    for (const url of ["/", "/join/abc123", "/s/abc123", "/t/x", "/t/x/members", "/teams/new", "/auth/after-login", "/try", "/try/publish"]) {
      expect(matches(url), url).toBe(true);
    }
  });
  it("/auth/callback은 실행되지 않는다(PKCE verifier 쿠키 보존)", () => {
    expect(matches("/auth/callback?code=abc")).toBe(false);
  });
  it("정적 파일·메타데이터 이미지에는 실행되지 않는다", () => {
    for (const url of [
      "/_next/static/chunks/app.js",
      "/_next/image?url=%2Fa.png&w=64&q=75",
      "/favicon.ico",
      "/icon.svg",
      "/apple-icon.png",
      "/opengraph-image.png",
      "/opengraph-image",
      "/logo.webp",
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});
