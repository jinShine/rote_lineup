import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { GameSetupForm } from "@/components/game/GameSetupForm";
import { getMembership } from "@/lib/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { seoulDatePlus } from "@/lib/game/datetime";

export default function NewGamePage({ params }: { params: Promise<{ teamId: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <NewGame params={params} />
      </Suspense>
    </main>
  );
}

async function NewGame({ params }: { params: Promise<{ teamId: string }> }) {
  await connection();
  const { teamId } = await params;
  const me = await getMembership(teamId);
  if (!me) redirect("/");

  const supabase = await createServerSupabase();
  const { data: team } = await supabase.from("teams").select("default_sport, home_venue").eq("id", teamId).maybeSingle();
  if (!team) redirect("/");

  return (
    <>
      <Header title="경기 만들기" backHref={`/t/${teamId}`} />
      <GameSetupForm
        teamId={teamId}
        defaultSport={team.default_sport === "soccer" ? "soccer" : "futsal"}
        defaultVenue={team.home_venue ?? ""}
        defaultDate={seoulDatePlus(7)}
        defaultTime="19:00"
      />
    </>
  );
}
