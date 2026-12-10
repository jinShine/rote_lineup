import { NextResponse, type NextRequest } from "next/server";
import { callbackFailure } from "@/lib/auth-redirects";
import { safeNext } from "@/lib/safe-next";
import { createServerSupabase } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const failed = () => NextResponse.redirect(new URL(callbackFailure(searchParams), origin));

  // 카카오 동의 취소(error=access_denied) 등 OAuth 오류
  if (searchParams.has("error")) return failed();
  if (code) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(safeNext(searchParams.get("next")), origin));
    return failed();
  }
  return NextResponse.redirect(new URL("/", origin));
}
