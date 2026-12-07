import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";

// 로그인 직후 분기: 가장 최근 가입한 모임이 있으면 모임 홈, 없으면 모임 만들기
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", origin));

  const { data } = await supabase
    .from("team_members")
    .select("team_id")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return NextResponse.redirect(new URL(data ? `/t/${data.team_id}` : "/teams/new", origin));
}
