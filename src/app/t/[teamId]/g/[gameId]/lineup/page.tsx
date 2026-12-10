import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { LineupEditor } from "@/components/game/LineupEditor";
import type { QuarterMatch } from "@/components/game/QuarterBar";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import type { PeriodMode, Sport } from "@/lib/game/formats";
import type { Slot } from "@/lib/game/placements";
import type { TeamLabel } from "@/lib/teamColors";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;
type SearchParams = Promise<{ from?: string }>;

export default function LineupPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Lineup params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Lineup({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await connection();
  const { teamId, gameId } = await params;
  // 추첨 화면에서 들어왔을 때만 뒤로가기가 추첨으로 간다. 홈·공유 화면 등에서 왔으면 팀 홈으로
  const { from } = await searchParams;
  const fromDraw = from === "draw";
  // 짜보기 초안으로 막 게시했으면 보기 링크 시트를 연다(뒤로가기는 팀 홈)
  const fromTry = from === "try";
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const { data: game } = await supabase
    .from("games")
    .select("id, sport, period_mode, format, quarter_minutes, draft_rev, version, published_rev, published_at, share_token")
    .eq("id", gameId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!game) redirect(`/t/${teamId}`);

  const [{ data: sides }, { data: attendeeRows }, { data: matchRows }, { data: goalRows }] = await Promise.all([
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase
      .from("attendees")
      .select("id, name_snapshot, side_id, side_order")
      .eq("game_id", gameId)
      .is("excluded_at", null)
      .not("side_id", "is", null)
      .order("side_order"),
    supabase
      .from("matches")
      .select("id, home_side_id, away_side_id, version, draw_marked")
      .eq("game_id", gameId)
      .order("order_index"),
    // 유효 골만(무효 골은 기록으로 세지 않는다)
    supabase.from("goals").select("match_id").eq("game_id", gameId).is("voided_at", null),
  ]);

  // 추첨 전이면 팀 추첨부터
  const drawHref = `/t/${teamId}/g/${gameId}/draw`;
  if (!attendeeRows || attendeeRows.length === 0) redirect(drawHref);

  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as TeamLabel]));
  const attendees = attendeeRows
    .flatMap((a) => {
      const label = labelOf.get(a.side_id!);
      return label ? [{ id: a.id, name: a.name_snapshot, label, order: a.side_order ?? 0 }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.order - b.order)
    .map(({ id, name, label }) => ({ id, name, label }));

  const matches: QuarterMatch[] = (matchRows ?? []).flatMap((m) => {
    const home = labelOf.get(m.home_side_id);
    const away = labelOf.get(m.away_side_id);
    return home && away ? [{ id: m.id, home, away }] : [];
  });

  // 낙관적 잠금 version(§9.10). 저장할 때 함께 보낸다
  const matchVersions: Record<string, number> = Object.fromEntries((matchRows ?? []).map((m) => [m.id, m.version]));

  // 득점 기록: 쿼터별 유효 골 수, 그리고 유효 골이나 무승부 표시가 있는 쿼터
  const goalCounts: Record<string, number> = {};
  for (const g of goalRows ?? []) goalCounts[g.match_id] = (goalCounts[g.match_id] ?? 0) + 1;
  const recorded = (matchRows ?? []).filter((m) => m.draw_marked || (goalCounts[m.id] ?? 0) > 0).map((m) => m.id);

  const slots: Record<string, Slot[]> = Object.fromEntries(matches.map((m) => [m.id, [] as Slot[]]));
  if (matches.length > 0) {
    const { data: placements } = await supabase
      .from("placements")
      .select("match_id, attendee_id, role, position_label, x, d")
      .in(
        "match_id",
        matches.map((m) => m.id),
      );
    for (const p of placements ?? []) {
      slots[p.match_id]?.push({
        attendeeId: p.attendee_id,
        role: p.role === "bench" ? "bench" : "field",
        pos: p.position_label,
        x: p.x ?? 0,
        d: p.d ?? 0,
      });
    }
  }

  return (
    <LineupEditor
      gameId={gameId}
      sport={game.sport as Sport}
      periodMode={game.period_mode as PeriodMode}
      format={game.format}
      minutes={game.quarter_minutes}
      attendees={attendees}
      matches={matches}
      slots={slots}
      draftRev={game.draft_rev}
      gameVersion={game.version}
      matchVersions={matchVersions}
      publishedRev={game.published_rev}
      everPublished={game.published_at !== null}
      backHref={fromDraw ? drawHref : `/t/${teamId}`}
      settingsHref={`/t/${teamId}/g/${gameId}/settings`}
      shareHref={`/t/${teamId}/g/${gameId}/share`}
      scoreHref={`/t/${teamId}/g/${gameId}/score`}
      recorded={recorded}
      goalCounts={goalCounts}
      imported={fromTry ? { shareToken: game.share_token } : undefined}
    />
  );
}
