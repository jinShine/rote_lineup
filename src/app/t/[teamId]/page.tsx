import { isDrawn } from "@/lib/game/drawn";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Avatar } from "@/components/ui/Avatar";
import { createServerSupabase } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { InviteCopyRow } from "@/features/teams/InviteCopyRow";
import { Chip } from "@/components/ui/Chip";
import { formatGameDate } from "@/lib/game/datetime";
import { periodCount } from "@/lib/game/periods";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;

export default function TeamHomePage({ params }: { params: Promise<{ teamId: string }> }) {
  return (
    <main className="mx-auto w-full max-w-[430px] flex-1 px-[18px] pb-10 pt-4">
      <Suspense fallback={<PageSkeleton />}>
        <TeamHome params={params} />
      </Suspense>
    </main>
  );
}

async function TeamHome({ params }: { params: Promise<{ teamId: string }> }) {
  // 세션 만료 검사가 Date.now()를 쓰므로 요청 시점까지 렌더를 미룬다
  await connection();
  const { teamId } = await params;
  // 멤버가 아니거나 강퇴됐거나 teamId가 잘못되면 홈으로
  const me = await getMembership(teamId);
  if (!me) redirect("/");

  const supabase = await createServerSupabase();
  const { data: team } = await supabase
    .from("teams")
    .select("id, name, default_sport, invite_token")
    .eq("id", teamId)
    .maybeSingle();
  if (!team) redirect("/");

  // 가장 최근 starts_at 경기 1건. 추첨 여부는 참석자의 side_id로 판단한다
  const { data: game } = await supabase
    .from("games")
    .select("id, starts_at, venue, sport, period_mode, format, team_count, status, matches(id), attendees(side_id, excluded_at)")
    .eq("team_id", teamId)
    .order("starts_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const sport = SPORT_LABEL[team.default_sport as keyof typeof SPORT_LABEL] ?? "풋살";
  const role = me.role === "owner" ? "운영자" : "멤버";
  // getMembership이 이미 확인한 멤버십의 사진을 쓴다(getUser를 다시 부르지 않는다)
  const avatar = me.avatarUrl;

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

      {game ? <GameCard teamId={team.id} game={game} /> : (
        <section className="rounded-[18px] border border-line bg-card p-4 text-center">
          <div className="text-[17px] font-extrabold">아직 경기가 없어요</div>
          <p className="mt-1 text-[13px] text-sub">팀원을 등록해두면 경기 만들 때 바로 고를 수 있어요.</p>
          <NewGameLink teamId={team.id} />
        </section>
      )}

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

// 링크 안에 버튼을 넣지 않고 Button과 같은 모양의 링크로 만든다
function NewGameLink({ teamId }: { teamId: string }) {
  return (
    <Link
      href={`/t/${teamId}/games/new`}
      className="mt-3.5 flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-lime text-base font-extrabold text-bg transition-transform active:scale-[0.98]"
    >
      ＋ 라인업 짜기
    </Link>
  );
}

type HomeGame = {
  id: string;
  starts_at: string;
  venue: string | null;
  sport: string;
  period_mode: string;
  format: number;
  team_count: number;
  status: string;
  matches: { id: string }[];
  attendees: { side_id: string | null; excluded_at: string | null }[];
};

function GameCard({ teamId, game }: { teamId: string; game: HomeGame }) {
  const drawn = isDrawn(game.attendees);
  const count = game.attendees.filter((a) => a.excluded_at === null).length;
  const periods = periodCount(game.period_mode === "half" ? "half" : "quarter", game.matches.length);
  const summary = `${SPORT_LABEL[game.sport as keyof typeof SPORT_LABEL] ?? "풋살"} ${game.format}대${game.format} · ${game.team_count}팀 · ${periods} · 참석 ${count}명`;
  return (
    <>
      <Link
        href={`/t/${teamId}/g/${game.id}/${drawn ? "lineup" : "attend"}`}
        className="block rounded-[18px] border border-line bg-card p-4"
      >
        <div className="flex items-center">
          <Chip tone={game.status === "published" ? "lime" : "default"}>{game.status === "published" ? "게시됨" : "초안"}</Chip>
          <span className="flex-1" />
          <span className="text-xs text-sub">{formatGameDate(game.starts_at)}</span>
        </div>
        <div className="mb-1 mt-3 text-[17px] font-extrabold">{game.venue ?? "장소 미정"}</div>
        <div className="text-[13px] text-sub">{summary}</div>
      </Link>
      <NewGameLink teamId={teamId} />
    </>
  );
}
