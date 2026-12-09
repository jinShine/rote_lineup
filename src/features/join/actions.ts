"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth";
import { NAME_MAX, UUID_RE, normalizeName } from "@/lib/validate";

export type JoinResult = { ok: true; teamId: string } | { ok: false; reason: "invite_invalid" | "failed" };
export type ClaimResult =
  | { ok: true }
  | { ok: false; reason: "player_taken" | "already_linked" | "failed" };
export type CreateAndClaimResult =
  | { ok: true }
  | { ok: false; reason: "duplicate" | "invalid" | "already_linked" | "failed" };

// 초대 토큰으로 가입한다. 이미 멤버면 아무것도 바꾸지 않는다. 내보낸 계정도 invite_invalid로 돌려준다
export async function joinTeam(token: string): Promise<JoinResult> {
  if (typeof token !== "string" || token.length === 0 || token.length > 100) {
    return { ok: false, reason: "invite_invalid" };
  }
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("join_team", { p_token: token });
  if (error || !data) {
    return { ok: false, reason: error?.message.includes("invite_invalid") ? "invite_invalid" : "failed" };
  }
  return { ok: true, teamId: data };
}

// 나는 누구? — 내 계정을 선수에 연결한다
export async function claimPlayer(teamId: string, playerId: string): Promise<ClaimResult> {
  if (!UUID_RE.test(teamId) || !UUID_RE.test(playerId)) return { ok: false, reason: "failed" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("claim_player", { p_team: teamId, p_player: playerId });
  if (!error) return { ok: true };
  if (error.message.includes("player_taken")) return { ok: false, reason: "player_taken" };
  if (error.message.includes("already_linked")) return { ok: false, reason: "already_linked" };
  return { ok: false, reason: "failed" };
}

// 명단에 없는 사람: 새 선수를 만들고 바로 연결한다
export async function createAndClaimPlayer(teamId: string, displayName: string): Promise<CreateAndClaimResult> {
  if (!UUID_RE.test(teamId)) return { ok: false, reason: "failed" };
  const name = normalizeName(String(displayName ?? ""));
  if (name.length === 0 || name.length > NAME_MAX) return { ok: false, reason: "invalid" };

  // 이미 다른 선수와 연결된 계정이면 새 선수를 만들지 않는다(빈 선수 카드가 남는 것을 막는다)
  const me = await getMembership(teamId);
  if (!me) return { ok: false, reason: "failed" };
  if (me.playerId) return { ok: false, reason: "already_linked" };

  const supabase = await createServerSupabase();
  const { data: player, error } = await supabase
    .from("players")
    .insert({ team_id: teamId, display_name: name })
    .select("id")
    .single();
  if (error || !player) return { ok: false, reason: error?.code === "23505" ? "duplicate" : "failed" };

  const claimed = await claimPlayer(teamId, player.id);
  if (!claimed.ok) {
    // 연결에 실패하면 방금 만든 선수 카드를 남기지 않도록 보관 처리할 수 없으므로(owner 전용) 오류만 돌려준다
    return { ok: false, reason: claimed.reason === "already_linked" ? "already_linked" : "failed" };
  }
  return { ok: true };
}
