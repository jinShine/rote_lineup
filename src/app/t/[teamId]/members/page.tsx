import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Header } from "@/components/ui/Header";
import { MemberList, type MemberRow, type PlayerOption } from "@/components/members/MemberList";
import { createServerSupabase } from "@/lib/supabase/server";

type Params = Promise<{ teamId: string }>;

export default function MembersPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense>
        <Members params={params} />
      </Suspense>
    </main>
  );
}

async function Members({ params }: { params: Params }) {
  // 세션 확인이 요청 시점 데이터를 쓰므로 렌더를 요청까지 미룬다
  await connection();
  const { teamId } = await params;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  // 역할은 서버에서만 판단한다. 멤버에게는 운영자 전용 컨트롤을 아예 렌더링하지 않는다
  const { data: me } = await supabase
    .from("team_members")
    .select("role")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) redirect("/");
  const isOwner = me.role === "owner";

  const [{ data: members }, { data: players }] = await Promise.all([
    supabase.from("team_members").select("user_id, role, player_id, display_name, avatar_url, joined_at").eq("team_id", teamId).order("joined_at"),
    supabase.from("players").select("id, display_name, archived_at").eq("team_id", teamId).order("display_name"),
  ]);

  const nameOf = new Map((players ?? []).map((p) => [p.id, p.display_name]));
  const rows: MemberRow[] = (members ?? []).map((m) => ({
    userId: m.user_id,
    role: m.role === "owner" ? "owner" : "member",
    playerId: m.player_id,
    playerName: m.player_id ? (nameOf.get(m.player_id) ?? null) : null,
    displayName: m.display_name,
    avatarUrl: m.avatar_url,
    isMe: m.user_id === user.id,
  }));

  // 연결 수정 후보: 보관되지 않은 선수와 이미 연결된 여부
  const linked = new Map((members ?? []).filter((m) => m.player_id).map((m) => [m.player_id as string, m.user_id]));
  const options: PlayerOption[] = isOwner
    ? (players ?? [])
        .filter((p) => !p.archived_at)
        .map((p) => ({ id: p.id, name: p.display_name, linkedUserId: linked.get(p.id) ?? null }))
    : [];

  return (
    <>
      <Header title="가입 멤버" backHref={`/t/${teamId}`} />
      <div className="flex-1 px-[18px] pb-10 pt-1.5">
        <MemberList teamId={teamId} members={rows} players={options} isOwner={isOwner} />
      </div>
    </>
  );
}
