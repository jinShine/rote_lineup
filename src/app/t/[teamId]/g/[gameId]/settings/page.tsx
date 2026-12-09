import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { GameSetupForm } from "@/components/game/GameSetupForm";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { seoulDateTime } from "@/lib/game/datetime";
import type { PeriodMode, Sport, TeamCount } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;

export default function GameSettingsPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <GameSettings params={params} />
      </Suspense>
    </main>
  );
}

async function GameSettings({ params }: { params: Params }) {
  await connection();
  const { teamId, gameId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const { data: game } = await supabase
    .from("games")
    .select("id, starts_at, venue, sport, period_mode, format, team_count, quarter_minutes, rental_minutes, break_minutes, draft_rev")
    .eq("id", gameId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!game) redirect(`/t/${teamId}`);

  const [{ data: sides }, { data: matchRows }, { count: drawnCount }] = await Promise.all([
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase.from("matches").select("home_side_id, away_side_id").eq("game_id", gameId).order("order_index"),
    // 추첨 여부: 팀이 정해진 참석자가 있는가(DB의 assert_not_drawn과 같은 기준)
    supabase.from("attendees").select("id", { count: "exact", head: true }).eq("game_id", gameId).not("side_id", "is", null),
  ]);

  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as TeamLabel]));
  const pairs = (matchRows ?? []).flatMap((m): [TeamLabel, TeamLabel][] => {
    const home = labelOf.get(m.home_side_id);
    const away = labelOf.get(m.away_side_id);
    return home && away ? [[home, away]] : [];
  });

  const drawn = (drawnCount ?? 0) > 0;
  // 저장하거나 뒤로 가면 들어온 곳으로: 추첨 뒤면 라인업, 아니면 참석자
  const returnHref = `/t/${teamId}/g/${gameId}/${drawn ? "lineup" : "attend"}`;
  const { date, time } = seoulDateTime(game.starts_at);

  return (
    <>
      <Header title="경기 설정" backHref={returnHref} />
      <GameSetupForm
        teamId={teamId}
        defaultSport={game.sport as Sport}
        defaultVenue={game.venue ?? ""}
        defaultDate={date}
        defaultTime={time}
        edit={{
          gameId,
          format: game.format,
          teamCount: game.team_count as TeamCount,
          periodMode: game.period_mode as PeriodMode,
          qmin: game.quarter_minutes,
          rental: game.rental_minutes,
          brk: game.break_minutes,
          drawn,
          pairs,
          returnHref,
          draftRev: game.draft_rev,
        }}
      />
    </>
  );
}
