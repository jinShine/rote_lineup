import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { guardRedirect } from "@/lib/auth-redirects";

// Next 16에서 middleware는 proxy로 이름이 바뀌었다.
// 정적 파일을 뺀 모든 요청에서 세션을 갱신하고 새 쿠키를 응답에 싣는다.
// (서버 컴포넌트는 쿠키를 쓸 수 없어서, proxy가 빠진 경로(/join 등)에서 갱신하면 회전된 refresh token을 잃는다)
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // 토큰 갱신 겸 세션 확인. getClaims는 JWT를 로컬에서 검증해 매 요청마다 Auth 서버를 부르지 않는다.
  // 페이지의 권한 판단은 계속 getUser()/RLS에 맡긴다
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims ?? null;

  // 보호 경로 + 비로그인 → /?next=…, 로그인한 채 / → after-login
  const target = guardRedirect(request.nextUrl, !!user);
  if (target) {
    const redirect = NextResponse.redirect(new URL(target, request.url));
    // 갱신 과정에서 설정된 쿠키(삭제 포함)를 유지한다
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    // 제외: /auth/callback(죽은 세션 쿠키 갱신이 PKCE verifier 쿠키를 지운다), Next 정적 파일·이미지 최적화, 메타데이터 파일(파비콘·아이콘·OG 이미지), 이미지 확장자
    "/((?!auth/callback|_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
