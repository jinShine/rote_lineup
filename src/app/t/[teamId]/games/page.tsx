import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { GAME_LIST_SELECT, GameListCard, toScoredMatches, type GameListItem } from "@/components/game/GameListCard";
import { createServerSupabase } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth";
import { seoulStartOfToday } from "@/lib/game/datetime";
import { topScorers } from "@/lib/game/score";

type Params = Promise<{ teamId: string }>;

export default function PastGamesPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <PastGames params={params} />
      </Suspense>
    </main>
  );
}

async function PastGames({ params }: { params: Params }) {
  // 세션 확인과 "오늘" 기준이 요청 시점 값이므로 렌더를 요청까지 미룬다
  await connection();
  const { teamId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");

  const supabase = await createServerSupabase();
  // 지난 경기 전부(최근 순). 모임 하나의 경기 수는 많지 않아 한 번에 읽는다
  const { data } = await supabase
    .from("games")
    .select(GAME_LIST_SELECT)
    .eq("team_id", teamId)
    .lt("starts_at", seoulStartOfToday())
    .order("starts_at", { ascending: false });
  const games: GameListItem[] = data ?? [];
  // 최근 10경기(이미 최근 순)의 골로 득점 순위를 만든다
  const scorers = topScorers(
    games.slice(0, 10).flatMap((g) => toScoredMatches(g).flatMap((m) => m.goals)),
    5,
  );

  return (
    <>
      <Header title="지난 경기" backHref={`/t/${teamId}`} />
      <div className="flex-1 px-[18px] pb-10 pt-1.5">
        {games.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-card p-4 text-center text-[13px] text-sub">
            지난 경기가 없어요
          </p>
        ) : (
          <>
            {scorers.length > 0 && (
              <section aria-labelledby="recent-scorers" className="mb-4 rounded-[18px] border border-line bg-card p-4">
                <h2 id="recent-scorers" className="mb-2 text-xs font-bold text-sub">
                  최근 경기 득점 순위
                </h2>
                <ol className="space-y-1">
                  {scorers.map((s, i) => (
                    <li key={s.name} className="text-[15px] font-semibold">
                      {i + 1}. {s.name} {s.goals}골
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <div className="space-y-2.5">
              {games.map((g) => (
                <GameListCard key={g.id} teamId={teamId} game={g} showResult />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
