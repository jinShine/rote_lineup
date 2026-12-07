import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { RosterManager, type RosterPlayer } from "@/components/roster/RosterManager";
import { createServerSupabase } from "@/lib/supabase/server";

type Params = Promise<{ teamId: string }>;

export default function RosterPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense>
        <Roster params={params} />
      </Suspense>
    </main>
  );
}

async function Roster({ params }: { params: Params }) {
  // 세션 확인이 요청 시점 데이터를 쓰므로 렌더를 요청까지 미룬다
  await connection();
  const { teamId } = await params;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  // 역할은 서버에서만 판단한다. 멤버에게는 운영자 전용 데이터를 아예 보내지 않는다
  const { data: me } = await supabase
    .from("team_members")
    .select("role")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) redirect("/");
  const isOwner = me.role === "owner";

  const { data: team } = await supabase.from("teams").select("default_sport").eq("id", teamId).maybeSingle();
  if (!team) redirect("/");

  const { data: rows } = await supabase
    .from("players")
    .select("id, display_name, main_pos, sub_pos, photo_path")
    .eq("team_id", teamId)
    .is("archived_at", null)
    .order("display_name");

  // private 버킷이라 서버에서 서명 URL을 만든다
  const paths = (rows ?? []).map((p) => p.photo_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length > 0) {
    const { data } = await supabase.storage.from("player-photos").createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }

  const privates = new Map<string, { memo: string | null; phone: string | null }>();
  if (isOwner && (rows ?? []).length > 0) {
    const { data } = await supabase
      .from("player_private")
      .select("player_id, memo, phone")
      .in("player_id", (rows ?? []).map((p) => p.id));
    for (const r of data ?? []) privates.set(r.player_id, { memo: r.memo, phone: r.phone });
  }

  const players: RosterPlayer[] = (rows ?? []).map((p) => ({
    id: p.id,
    displayName: p.display_name,
    mainPos: p.main_pos,
    subPos: p.sub_pos,
    photoUrl: p.photo_path ? (signed.get(p.photo_path) ?? null) : null,
    ...(isOwner ? { memo: privates.get(p.id)?.memo ?? "", phone: privates.get(p.id)?.phone ?? "" } : {}),
  }));

  return (
    <>
      <Header title="멤버 관리" backHref={`/t/${teamId}`} />
      <div className="flex-1 px-[18px] pb-10 pt-1.5">
        <Link
          href={`/t/${teamId}/roster/add`}
          className="mb-3 flex h-12 items-center justify-center rounded-[14px] border border-line bg-card2 text-sm font-extrabold"
        >
          + 팀원 추가
        </Link>
        <RosterManager
          players={players}
          sport={team.default_sport === "soccer" ? "soccer" : "futsal"}
          isOwner={isOwner}
        />
      </div>
    </>
  );
}
