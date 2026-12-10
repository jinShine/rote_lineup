const FALLBACK = "/auth/after-login";

// 같은 사이트 경로만 허용 (open redirect 방지). 정규화한 경로 또는 null
function sameSitePath(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  // URL 파서는 탭·개행을 제거하므로 실제로 해석해서 origin이 바뀌는지 확인한다
  const u = new URL(next, "http://x");
  if (u.origin !== "http://x") return null;
  const path = u.pathname + u.search + u.hash;
  // "/.//evil.com"·"/%2e//evil.com"은 점 세그먼트 정규화 뒤 "//evil.com"이 되므로 정규화한 결과도 다시 검사한다
  if (path.startsWith("//") || path.startsWith("/\\")) return null;
  return path;
}

// 로그인 뒤 돌아갈 앱 안 경로. /auth/* (콜백·after-login)는 되돌이 고리를 막기 위해 거부한다
export function internalPath(next: string | null): string | null {
  const path = sameSitePath(next);
  return path && !path.startsWith("/auth/") ? path : null;
}

// 콜백의 next. after-login?next=… 처럼 /auth/ 경로도 그대로 넘겨야 안쪽 next가 살아남는다
export function safeNext(next: string | null): string {
  return sameSitePath(next) ?? FALLBACK;
}
