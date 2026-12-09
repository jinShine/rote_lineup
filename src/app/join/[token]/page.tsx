import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { KakaoButton } from "@/components/auth/KakaoButton";
import { Header } from "@/components/ui/Header";
import { ExpiredInvite } from "@/components/join/ExpiredInvite";
import { ClaimGrid } from "@/components/join/ClaimGrid";
import { JoinGate } from "@/components/join/JoinGate";
import { createServerSupabase } from "@/lib/supabase/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { inviteMetadata } from "@/lib/game/shareMeta";

type Params = Promise<{ token: string }>;

// 로그인 전에도 모임 이름만 볼 수 있다(invite_preview). 메타데이터와 본문이 한 번만 읽는다
const loadTeamName = cache(async (token: string): Promise<string | null> => {
  const supabase = await createServerSupabase();
  const { data } = await supabase.rpc("invite_preview", { p_token: token });
  return typeof data === "string" && data ? data : null;
});

// 카카오톡 미리보기: "{모임 이름}에 초대받았어요". 없거나 만료면 일반 제목
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { token } = await params;
  return inviteMetadata(await loadTeamName(token));
}

export default function JoinPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Join params={params} />
      </Suspense>
    </main>
  );
}

async function Join({ params }: { params: Params }) {
  // 세션 확인이 요청 시점 데이터를 쓰므로 렌더를 요청까지 미룬다
  await connection();
  const { token } = await params;
  const supabase = await createServerSupabase();

  // 모임 이름이 없으면 만료된 링크
  const teamName = await loadTeamName(token);
  if (!teamName) return <ExpiredInvite />;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <>
        <Header title={`${teamName} 초대`} backHref="/" />
        <div className="flex flex-1 flex-col px-[22px] pb-[30px] pt-10 text-center">
          <h1 className="mt-4 text-[26px] font-extrabold leading-[1.3] tracking-[-0.6px]">
            {teamName}에
            <br />
            초대받았어요
          </h1>
          <p className="mt-3 text-sm leading-[1.6] text-sub">
            가입하면 라인업 수정, 대진 변경, 득점 기록을 함께 할 수 있어요.
          </p>
          <div className="flex-1" />
          <KakaoButton next={`/join/${token}`} label="카카오로 참여하기" />
          <p className="mt-3.5 text-xs text-sub">로그인하면 바로 모임 멤버가 돼요.</p>
        </div>
      </>
    );
  }

  // 이미 멤버면 teams 행이 보인다(RLS). 보이지 않으면 아직 가입 전이므로 가입부터 한다
  const { data: team } = await supabase.from("teams").select("id, name").eq("invite_token", token).maybeSingle();
  if (!team) return <JoinGate token={token} />;

  // 위에서 확인한 user로 멤버십을 바로 읽는다(getMembership은 getUser를 다시 부른다)
  const { data: me } = await supabase
    .from("team_members")
    .select("player_id")
    .eq("team_id", team.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) return <JoinGate token={token} />;
  // 이미 선수와 연결된 계정은 바로 모임 홈으로
  if (me.player_id) redirect(`/t/${team.id}`);

  const [{ data: players }, { data: members }] = await Promise.all([
    supabase.from("players").select("id, display_name").eq("team_id", team.id).is("archived_at", null).order("display_name"),
    supabase.from("team_members").select("player_id").eq("team_id", team.id).not("player_id", "is", null),
  ]);
  const linked = new Set((members ?? []).map((m) => m.player_id));

  return (
    <>
      <Header title="나는 누구인가요?" />
      <ClaimGrid
        teamId={team.id}
        teamName={team.name}
        players={(players ?? []).map((p) => ({ id: p.id, name: p.display_name, taken: linked.has(p.id) }))}
      />
    </>
  );
}
