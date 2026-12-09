import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { createServerSupabase } from "@/lib/supabase/server";
import { RosterAddForm } from "@/features/roster/RosterAddForm";
import type { RosterEntry } from "@/lib/names";

type Params = Promise<{ teamId: string }>;
type SearchParams = Promise<{ onboarding?: string }>;

export default function RosterAddPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense>
        <RosterAdd params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function RosterAdd({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  // 세션 확인이 요청 시점 데이터를 쓰므로 렌더를 요청까지 미룬다
  await connection();
  const { teamId } = await params;
  const { onboarding } = await searchParams;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const { data: me } = await supabase
    .from("team_members")
    .select("role")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) redirect("/");

  // 보관된 선수도 이름 중복 검사에 포함한다
  const { data: players } = await supabase.from("players").select("id, display_name, archived_at").eq("team_id", teamId);
  const roster: RosterEntry[] = (players ?? []).map((p) => ({
    id: p.id,
    displayName: p.display_name.normalize("NFC"),
    archived: p.archived_at !== null,
  }));
  const takenNames = roster.map((r) => r.displayName);

  const isOnboarding = onboarding === "1";
  return (
    <>
      <Header
        title="팀원 등록"
        // 온보딩에서는 뒤로 가기를 숨긴다(두 번째 모임 생성 방지). 나중에로 빠져나간다
        backHref={isOnboarding ? undefined : `/t/${teamId}`}
        right={
          isOnboarding ? (
            <Link href={`/t/${teamId}`} className="flex min-h-11 items-center px-1 text-[13px] font-bold">
              나중에
            </Link>
          ) : undefined
        }
      />
      <div className="flex-1 px-[18px] pt-1.5">
        <h2 className="mb-1 mt-2 text-2xl font-bold leading-tight tracking-[-0.6px]">팀원을 한 번에 등록해요</h2>
        <p className="break-keep text-[13px] text-sub">이름을 쉼표(,)로 나눠 적어주세요. 계정이 없어도 팀원으로 등록돼요.</p>
        {/* 입력하면 사라지는 placeholder 대신 늘 보이는 예시 */}
        <div className="mt-3.5 rounded-[14px] border border-dashed border-line px-3.5 py-3">
          <div className="text-[11px] font-bold text-sub">이렇게 적어요</div>
          <div className="mt-1 text-[15px] font-bold">김민수, 이준호, 박서진</div>
          <div className="mt-1 text-xs text-sub">한 줄에 한 명씩 적어도 돼요.</div>
        </div>
        <RosterAddForm teamId={teamId} roster={roster} takenNames={takenNames} />
      </div>
    </>
  );
}
