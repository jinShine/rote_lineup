import { internalPath } from "@/lib/safe-next";

// 로그인이 필요한 경로. /try(짜보기)는 로그인 없이 쓰고, 게시(/try/publish)만 막는다
export const PROTECTED = /^\/(t|teams)(\/|$)|^\/try\/publish(\/|$)/;

const AFTER_LOGIN = "/auth/after-login";

const withNext = (base: string, next: string | null) =>
  next ? `${base}${base.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}` : base;

// proxy 리다이렉트 목적지. 없으면 null
export function guardRedirect(url: URL, signedIn: boolean): string | null {
  const { pathname, search, searchParams } = url;
  if (!signedIn && PROTECTED.test(pathname)) return withNext("/", pathname + search);
  // login 쿼리가 있으면 after-login이 실패해 돌아온 것: 다시 보내면 / ↔ after-login 왕복이 생긴다
  if (signedIn && pathname === "/" && !searchParams.has("login")) {
    return withNext(AFTER_LOGIN, internalPath(searchParams.get("next")));
  }
  return null;
}

// /auth/callback 실패 목적지. 카카오 동의 취소는 cancelled, 그 밖은 failed
export function callbackFailure(params: URLSearchParams): string {
  const login = params.get("error") === "access_denied" ? "cancelled" : "failed";
  return withNext(`/?login=${login}`, internalPath(params.get("next")));
}

// Map을 써서 "toString" 같은 쿼리 값이 프로토타입 속성을 읽지 않게 한다
const NOTICES = new Map([
  ["cancelled", "카카오 동의가 취소됐어요. 다시 시도하려면 아래 버튼을 눌러주세요"],
  ["failed", "로그인하지 못했어요. 다시 시도해주세요"],
]);

export function landingNotice(login: string | null): string | null {
  return (login && NOTICES.get(login)) || null;
}

// 랜딩 카카오 버튼의 next. after-login이 안쪽 next로 보낸다
export function landingLoginNext(next: string | null): string {
  return withNext(AFTER_LOGIN, internalPath(next));
}
