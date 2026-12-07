import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Avatar } from "@/components/ui/Avatar";
import { createServerSupabase } from "@/lib/supabase/server";
import { InviteCopyRow } from "@/features/teams/InviteCopyRow";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;

export default function TeamHomePage({ params }: { params: Promise<{ teamId: string }> }) {
  return (
    <main className="mx-auto w-full max-w-[430px] flex-1 px-[18px] pb-10 pt-4">
      <Suspense>
        <TeamHome params={params} />
      </Suspense>
    </main>
  );
}

async function TeamHome({ params }: { params: Promise<{ teamId: string }> }) {
  // 세션 만료 검사가 Date.now()를 쓰므로 요청 시점까지 렌더를 미룬다
  await connection();
  const { teamId } = await params;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  // RLS 때문에 멤버가 아니거나 강퇴된 경우 행이 보이지 않는다 -> 홈으로
  const { data: team } = await supabase
    .from("teams")
    .select("id, name, default_sport, invite_token")
    .eq("id", teamId)
    .maybeSingle();
  if (!team) redirect("/");

  const { data: me } = await supabase
    .from("team_members")
    .select("role")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) redirect("/");

  const sport = SPORT_LABEL[team.default_sport as keyof typeof SPORT_LABEL] ?? "풋살";
  const role = me.role === "owner" ? "운영자" : "멤버";
  const avatar = (user.user_metadata?.avatar_url as string | undefined) ?? null;

  return (
    <>
      <div className="mb-[18px] mt-2.5 flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-sub">
            {sport} 모임 · {role}
          </div>
          <h1 className="mt-0.5 truncate text-2xl font-bold leading-tight tracking-[-0.6px]">{team.name}</h1>
        </div>
        <Avatar src={avatar} />
      </div>

      <section className="rounded-[18px] border border-line bg-card p-4 text-center">
        <div className="text-[17px] font-extrabold">아직 경기가 없어요</div>
        <p className="mt-1 text-[13px] text-sub">팀원을 등록해두면 경기 만들 때 바로 고를 수 있어요.</p>
      </section>

      <div className="mb-2 mt-[18px] text-xs font-bold text-sub">우리 모임</div>
      <section className="divide-y divide-line rounded-[18px] border border-line bg-card px-3.5 py-1">
        <Link href={`/t/${team.id}/roster`} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">멤버 관리</span>
            <span className="block text-xs text-sub">팀원 등록 · 수정</span>
          </span>
          <span className="text-sub">›</span>
        </Link>
        <Link href={`/t/${team.id}/members`} className="flex min-h-14 items-center gap-3 px-1 py-2.5">
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">가입 멤버</span>
            <span className="block text-xs text-sub">운영자 · 멤버 권한</span>
          </span>
          <span className="text-sub">›</span>
        </Link>
        <InviteCopyRow inviteToken={team.invite_token} />
      </section>
    </>
  );
}
