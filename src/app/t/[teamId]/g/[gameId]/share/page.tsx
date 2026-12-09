import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { ViewLinkCard } from "@/components/share/ViewLinkCard";
import { InviteCopyRow } from "@/features/teams/InviteCopyRow";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;

export default function SharePage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Share params={params} />
      </Suspense>
    </main>
  );
}

async function Share({ params }: { params: Params }) {
  await connection();
  const { teamId, gameId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const [{ data: game }, { data: team }] = await Promise.all([
    supabase.from("games").select("share_token, published_at").eq("id", gameId).eq("team_id", teamId).maybeSingle(),
    supabase.from("teams").select("invite_token").eq("id", teamId).maybeSingle(),
  ]);
  if (!game || !team) redirect(`/t/${teamId}`);

  const lineupHref = `/t/${teamId}/g/${gameId}/lineup`;
  // 아직 게시하지 않았으면 라인업에서 게시부터
  if (!game.published_at) redirect(lineupHref);

  return (
    <>
      <Header title="게시 · 공유" backHref={lineupHref} />
      <div className="flex-1 px-[18px] pb-[calc(110px+env(safe-area-inset-bottom))] pt-2">
        <h2 className="m-0 text-[22px] font-extrabold tracking-[-0.5px]">라인업을 게시했어요</h2>
        <p className="mt-1.5 text-sm text-sub">다시 고치고 게시해도 링크는 그대로예요.</p>

        <h3 className="mb-2 mt-6 text-xs font-bold text-sub">보기 링크 · 단톡방에 올리기</h3>
        <ViewLinkCard token={game.share_token} />

        <h3 className="mb-2 mt-6 text-xs font-bold text-sub">초대 링크 · 수정 권한 주기</h3>
        <div className="rounded-[18px] border border-line bg-card px-4 pb-1.5 pt-4">
          <p className="text-sm leading-relaxed">
            이 링크로 가입하면 라인업 수정, 대진 변경, 득점 기록을 할 수 있어요. 운영을 도와줄 사람에게만 보내세요.
          </p>
          <div className="mt-2 border-t border-line">
            <InviteCopyRow inviteToken={team.invite_token} />
          </div>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-[430px] gap-2 bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        {/* 공유를 마치고 모임 홈으로 */}
        <Link
          href={`/t/${teamId}`}
          className="flex h-[54px] flex-1 items-center justify-center rounded-2xl border border-line bg-card2 text-base font-extrabold text-text transition-transform active:scale-[0.98]"
        >
          팀 홈으로
        </Link>
        {/* 참석자가 보는 화면을 새 탭으로 연다 */}
        <a
          href={`/s/${game.share_token}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-[54px] flex-[2] items-center justify-center rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
        >
          참석자 화면으로 보기 →
        </a>
      </div>
    </>
  );
}
