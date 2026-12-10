import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { GameSetupForm, type GameSetupPrefill } from "@/components/game/GameSetupForm";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { seoulDatePlus } from "@/lib/game/datetime";
import { nextGameStart } from "@/lib/game/score";
import type { PeriodMode, TeamCount } from "@/lib/game/formats";
import { UUID_RE } from "@/lib/validate";

type Params = Promise<{ teamId: string }>;
// from: 다음 경기 만들기(§9.9)면 지난 경기 id
type SearchParams = Promise<{ from?: string }>;

export default function NewGamePage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <NewGame params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function NewGame({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await connection();
  const { teamId } = await params;
  const { from } = await searchParams;
  const me = await getMembership(teamId);
  if (!me) redirect("/");

  const supabase = await createServerSupabase();
  const [{ data: team }, { data: source }] = await Promise.all([
    supabase.from("teams").select("default_sport, home_venue").eq("id", teamId).maybeSingle(),
    // 같은 모임의 경기일 때만 설정을 가져온다. 아니면 새 경기와 같다
    typeof from === "string" && UUID_RE.test(from)
      ? supabase
          .from("games")
          .select("id, sport, venue, starts_at, format, team_count, period_mode, quarter_minutes, rental_minutes, break_minutes")
          .eq("id", from)
          .eq("team_id", teamId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!team) redirect("/");

  const sport = (source?.sport ?? team.default_sport) === "soccer" ? "soccer" : "futsal";
  const start = source ? nextGameStart(source.starts_at) : { date: seoulDatePlus(7), time: "19:00" };
  const prefill: GameSetupPrefill | undefined = source
    ? {
        fromGameId: source.id,
        format: source.format,
        teamCount: source.team_count as TeamCount,
        periodMode: source.period_mode as PeriodMode,
        qmin: source.quarter_minutes,
        rental: source.rental_minutes,
        brk: source.break_minutes,
      }
    : undefined;

  return (
    <>
      <Header title="라인업 짜기" backHref={`/t/${teamId}`} />
      {/* 보존된(Activity) 화면에 다른 지난 경기로 들어오면 새로 마운트해 그 경기 설정으로 시작한다 */}
      <GameSetupForm
        key={source?.id ?? "new"}
        teamId={teamId}
        defaultSport={sport}
        defaultVenue={(source ? source.venue : team.home_venue) ?? ""}
        defaultDate={start.date}
        defaultTime={start.time}
        prefill={prefill}
      />
    </>
  );
}
