import { createServerSupabase } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/validate";

// avatarUrl: 가입할 때 카카오에서 받아 둔 프로필 사진(https만, 없으면 null)
export type Membership = { userId: string; role: "owner" | "member"; playerId: string | null; avatarUrl: string | null };

// 로그인 사용자의 모임 멤버십. 로그인 전이거나 멤버가 아니거나 teamId가 UUID가 아니면 null
export async function getMembership(teamId: string): Promise<Membership | null> {
  if (!UUID_RE.test(teamId)) return null;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: me } = await supabase
    .from("team_members")
    .select("role, player_id, avatar_url")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) return null;
  return {
    userId: user.id,
    role: me.role === "owner" ? "owner" : "member",
    playerId: me.player_id,
    avatarUrl: me.avatar_url ?? null,
  };
}
