import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// 로그인이 필요한 경로. 세션이 없으면 /로 보낸다
const PROTECTED = /^\/(t|teams)(\/|$)/;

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

  // 토큰 갱신 겸 세션 확인 (getUser는 서버에서 토큰을 검증한다)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && PROTECTED.test(request.nextUrl.pathname)) {
    const redirect = NextResponse.redirect(new URL("/", request.url));
    // 갱신 과정에서 설정된 쿠키(삭제 포함)를 유지한다
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    // 제외: Next 정적 파일·이미지 최적화, 메타데이터 파일(파비콘·아이콘·OG 이미지), 이미지 확장자
    "/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
