import { NextResponse, type NextRequest } from "next/server";
import { internalPath } from "@/lib/safe-next";
import { createServerSupabase } from "@/lib/supabase/server";

// 로그인 직후 분기: next가 있으면 그리로, 없으면 가장 최근 가입한 모임 홈, 모임이 없으면 모임 만들기
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // 사용자 없음(무효 세션 포함). login 쿼리가 있어야 proxy가 다시 이리로 보내지 않는다
  if (!user) return NextResponse.redirect(new URL("/?login=failed", origin));

  const next = internalPath(searchParams.get("next"));
  if (next) return NextResponse.redirect(new URL(next, origin));

  const { data } = await supabase
    .from("team_members")
    .select("team_id")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return NextResponse.redirect(new URL(data ? `/t/${data.team_id}` : "/teams/new", origin));
}
