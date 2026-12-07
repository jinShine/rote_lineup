const FALLBACK = "/auth/after-login";

// 같은 사이트 경로만 허용 (open redirect 방지)
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return FALLBACK;
  }
  // URL 파서는 탭·개행을 제거하므로 실제로 해석해서 origin이 바뀌는지 확인한다
  const u = new URL(next, "http://x");
  if (u.origin !== "http://x") return FALLBACK;
  return u.pathname + u.search + u.hash;
}
