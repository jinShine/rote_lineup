import { isDrawn } from "@/lib/game/drawn";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { DrawBoard } from "@/components/game/DrawBoard";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { formatGameDateShort } from "@/lib/game/datetime";
import { drawTeams } from "@/lib/game/draw";
import { checkBundles } from "@/lib/game/bundles";
import type { TeamCount } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string; gameId: string }>;
type SearchParams = Promise<{ from?: string }>;

export default function DrawPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Draw params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Draw({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await connection();
  const { teamId, gameId } = await params;
  // 경기 설정의 [🎲 팀 다시 추첨]으로 왔으면 [뒤로]는 설정으로 돌아간다
  const fromSettings = (await searchParams).from === "settings";
  const me = await getMembership(teamId);
  if (!me) redirect("/");
  if (!UUID_RE.test(gameId)) redirect(`/t/${teamId}`);

  const supabase = await createServerSupabase();
  const { data: game } = await supabase
    .from("games")
    .select("id, starts_at, format, team_count, draft_rev")
    .eq("id", gameId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!game) redirect(`/t/${teamId}`);

  const [{ data: attendeeRows }, { data: sides }, { count: quarterCount }, { count: goalCount }] = await Promise.all([
    supabase
      .from("attendees")
      .select("id, name_snapshot, side_id, side_order, bundle_no")
      .eq("game_id", gameId)
      .is("excluded_at", null)
      .order("created_at"),
    supabase.from("sides").select("id, label").eq("game_id", gameId),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("game_id", gameId),
    // 다시 추첨하면 지워지는 유효 골 수(확인 시트 경고)
    supabase.from("goals").select("id", { count: "exact", head: true }).eq("game_id", gameId).is("voided_at", null),
  ]);

  const teamCount = game.team_count as TeamCount;
  const rows = attendeeRows ?? [];
  const attendees = rows.map((a) => ({ id: a.id, name: a.name_snapshot, bundle: (a.bundle_no as number | null) ?? null }));
  const attendHref = `/t/${teamId}/g/${gameId}/attend`;
  const backHref = fromSettings ? `/t/${teamId}/g/${gameId}/settings` : attendHref;
  const header = <Header title="팀 추첨" backHref={backHref} right={formatGameDateShort(game.starts_at)} />;

  // 읽은 행은 이미 제외된 참석자를 뺐다
  const committed = isDrawn(rows.map((a) => ({ side_id: a.side_id, excluded_at: null })));
  const minAttendees = teamCount * 2;
  // 추첨 전이고 참석자가 팀 수 × 2명보다 적으면 추첨하지 않는다.
  // 확정된 추첨은 그 뒤 제외로 인원이 줄어도 팀을 그대로 보여준다(참석자 화면 ↔ 추첨 화면 고리를 만들지 않는다)
  if (!committed && attendees.length < minAttendees) {
    return (
      <>
        {header}
        <div className="px-[18px] pt-6 text-center">
          <p className="mb-4 break-keep text-[14px] text-sub">
            {teamCount}팀으로 나누려면 참석자가 {teamCount * 2}명 이상 필요해요. 지금 {attendees.length}명이에요.
          </p>
          <Link
            href={attendHref}
            className="inline-flex h-11 items-center rounded-xl border border-line bg-card2 px-4 text-[13px] font-extrabold"
          >
            참석자 고르기로
          </Link>
        </div>
      </>
    );
  }

  // 추첨 전에만: 묶음 때문에 팀을 고르게 나눌 수 없으면 추첨하지 않는다(참석자 화면과 같은 판정).
  // 확정된 추첨은 묶음을 풀 수 없으므로 판정하지 않고 그대로 보여준다
  if (!committed && !checkBundles(attendees, teamCount).ok) {
    return (
      <>
        {header}
        <div className="px-[18px] pt-6 text-center">
          <p className="mb-4 flex justify-center gap-1.5 break-keep text-[14px] text-sub">
            <span aria-hidden="true">⚠</span>
            <span>묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요</span>
          </p>
          <Link
            href={attendHref}
            className="inline-flex h-11 items-center rounded-xl border border-line bg-card2 px-4 text-[13px] font-extrabold"
          >
            참석자 화면으로
          </Link>
        </div>
      </>
    );
  }

  // 확정된 추첨이 있으면 그대로, 없으면 여기서 새로 뽑는다(저장은 [라인업 짜기]에서)
  const labelOf = new Map((sides ?? []).map((s) => [s.id, s.label as TeamLabel]));
  let initial: Record<TeamLabel, string[]>;
  if (committed) {
    initial = { A: [], B: [], C: [] };
    const sorted = [...rows].sort((a, b) => (a.side_order ?? 0) - (b.side_order ?? 0));
    for (const a of sorted) {
      const label = a.side_id ? labelOf.get(a.side_id) : undefined;
      if (label) initial[label].push(a.id);
    }
  } else {
    const bundles = new Map(attendees.flatMap((a) => (a.bundle != null ? [[a.id, a.bundle] as const] : [])));
    initial = drawTeams(
      attendees.map((a) => a.id),
      teamCount,
      Math.random,
      bundles,
    );
  }

  return (
    <>
      {header}
      <DrawBoard
        teamId={teamId}
        gameId={gameId}
        teamCount={teamCount}
        format={game.format}
        quarterCount={quarterCount ?? 0}
        goalCount={goalCount ?? 0}
        attendees={attendees}
        initial={initial}
        committed={committed}
        serverRev={game.draft_rev}
        redrawBlock={committed && attendees.length < minAttendees ? `참석자가 ${minAttendees}명 이상이어야 다시 추첨할 수 있어요` : null}
      />
    </>
  );
}
