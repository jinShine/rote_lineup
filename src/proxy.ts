import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Next 16에서 middleware는 proxy로 이름이 바뀌었다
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

  if (!user) {
    const redirect = NextResponse.redirect(new URL("/", request.url));
    // 갱신 과정에서 설정된 쿠키(삭제 포함)를 유지한다
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return response;
}

export const config = {
  matcher: ["/t/:path*", "/teams/:path*"],
};
