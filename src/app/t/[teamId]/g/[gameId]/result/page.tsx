import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { ResultView } from "@/components/game/ResultView";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import type { PeriodMode } from "@/lib/game/formats";
import type { ScoredMatch } from "@/lib/game/score";
import type { TeamLabel } from "@/lib/teamColors";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;

export default function ResultPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Result params={params} />
      </Suspense>
    </main>
  );
}

async function Result({ params }: { params: Params }) {
  await connection();
  const { teamId, gameId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const [{ data: team }, { data: game }] = await Promise.all([
    supabase.from("teams").select("name").eq("id", teamId).maybeSingle(),
    supabase
      .from("games")
      .select("id, starts_at, period_mode, team_count, share_token, share_closed, draft_rev, score_rev")
      .eq("id", gameId)
      .eq("team_id", teamId)
      .maybeSingle(),
  ]);
  if (!team || !game) redirect(`/t/${teamId}`);

  const [{ data: sides }, { data: matchRows }, { data: goalRows }] = await Promise.all([
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase.from("matches").select("id, home_side_id, away_side_id, draw_marked").eq("game_id", gameId).order("order_index"),
    supabase
      .from("goals")
      .select("match_id, side_id, scorer_name_snapshot, voided_at")
      .eq("game_id", gameId)
      .order("created_at")
      .order("id"),
  ]);

  // 추첨 전이면 팀 추첨부터(득점 화면과 같다)
  if (!sides || sides.length === 0) redirect(`/t/${teamId}/g/${gameId}/draw`);

  const labelOf = new Map(sides.map((s) => [s.id, s.label as TeamLabel]));
  const teams = [...labelOf.values()].sort();
  const matches: ScoredMatch[] = (matchRows ?? []).flatMap((m) => {
    const home = labelOf.get(m.home_side_id);
    const away = labelOf.get(m.away_side_id);
    if (!home || !away) return [];
    const goals = (goalRows ?? [])
      .filter((g) => g.match_id === m.id)
      .flatMap((g) => {
        const side = labelOf.get(g.side_id);
        return side ? [{ side, scorerName: g.scorer_name_snapshot, voided: g.voided_at !== null }] : [];
      });
    return [{ home, away, drawMarked: m.draw_marked, goals }];
  });

  return (
    <ResultView
      teamId={teamId}
      gameId={gameId}
      teamName={team.name}
      startsAt={game.starts_at}
      periodMode={game.period_mode as PeriodMode}
      teams={teams}
      matches={matches}
      shareToken={game.share_closed ? null : game.share_token}
      serverRev={game.draft_rev + game.score_rev}
    />
  );
}
