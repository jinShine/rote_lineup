import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { ScoreBoard, type GoalView } from "@/components/game/ScoreBoard";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import type { PeriodMode } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;

export default function ScorePage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Score params={params} />
      </Suspense>
    </main>
  );
}

async function Score({ params }: { params: Params }) {
  await connection();
  const { teamId, gameId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const { data: game } = await supabase
    .from("games")
    .select("id, period_mode, draft_rev, score_rev, share_token")
    .eq("id", gameId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!game) redirect(`/t/${teamId}`);

  const [{ data: sides }, { data: attendeeRows }, { data: matchRows }, { data: goalRows }] = await Promise.all([
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    // 제외자도 읽는다(옛 골의 득점자일 수 있다). 새 골의 득점자 목록에서는 화면이 뺀다
    supabase
      .from("attendees")
      .select("id, name_snapshot, side_id, side_order, excluded_at")
      .eq("game_id", gameId)
      .not("side_id", "is", null)
      .order("side_order"),
    supabase.from("matches").select("id, home_side_id, away_side_id, draw_marked").eq("game_id", gameId).order("order_index"),
    supabase
      .from("goals")
      .select("id, match_id, side_id, scorer_name_snapshot, recorded_by_name, maybe_duplicate, created_at, voided_at, client_op_id")
      .eq("game_id", gameId)
      .order("created_at")
      .order("id"),
  ]);

  // 추첨 전이면 팀 추첨부터(라인업과 같다)
  if (!attendeeRows || !attendeeRows.some((a) => a.excluded_at === null)) redirect(`/t/${teamId}/g/${gameId}/draw`);

  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as TeamLabel]));
  const players = attendeeRows
    .flatMap((a) => {
      const label = labelOf.get(a.side_id!);
      return label ? [{ id: a.id, name: a.name_snapshot, label, excluded: a.excluded_at !== null, order: a.side_order ?? 0 }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.order - b.order)
    .map(({ id, name, label, excluded }) => ({ id, name, label, excluded }));

  const matches = (matchRows ?? []).flatMap((m) => {
    const home = labelOf.get(m.home_side_id);
    const away = labelOf.get(m.away_side_id);
    return home && away
      ? [{ id: m.id, home, away, homeSideId: m.home_side_id, awaySideId: m.away_side_id, drawMarked: m.draw_marked }]
      : [];
  });

  const roles: Record<string, Record<string, "field" | "bench">> = Object.fromEntries(matches.map((m) => [m.id, {}]));
  if (matches.length > 0) {
    const { data: placements } = await supabase
      .from("placements")
      .select("match_id, attendee_id, role")
      .in(
        "match_id",
        matches.map((m) => m.id),
      );
    for (const p of placements ?? []) {
      const r = roles[p.match_id];
      if (r) r[p.attendee_id] = p.role === "bench" ? "bench" : "field";
    }
  }

  const goals: GoalView[] = (goalRows ?? []).flatMap((g) => {
    const side = labelOf.get(g.side_id);
    return side
      ? [
          {
            id: g.id,
            matchId: g.match_id,
            side,
            scorerName: g.scorer_name_snapshot,
            recordedByName: g.recorded_by_name,
            createdAt: g.created_at,
            voided: g.voided_at !== null,
            maybeDuplicate: g.maybe_duplicate,
            clientOpId: g.client_op_id,
          },
        ]
      : [];
  });

  return (
    <ScoreBoard
      gameId={gameId}
      teamId={teamId}
      periodMode={game.period_mode as PeriodMode}
      matches={matches}
      players={players}
      roles={roles}
      goals={goals}
      serverRev={game.draft_rev + game.score_rev}
      draftRev={game.draft_rev}
      shareToken={game.share_token}
      resultHref={`/t/${teamId}/g/${gameId}/result`}
    />
  );
}
