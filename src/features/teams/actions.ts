"use server";

import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { NAME_MAX, UUID_RE, normalizeName } from "@/lib/validate";

// 오류 시 입력값을 돌려줘서 폼이 초기화돼도 값이 유지되게 한다
export type CreateTeamState = { error: string; name: string; venue: string } | null;

const VENUE_MAX = 60;

// useActionState용 서버 액션: 검증 실패는 throw 대신 상태로 돌려준다
export async function createTeam(_prev: CreateTeamState, formData: FormData): Promise<CreateTeamState> {
  const name = normalizeName(String(formData.get("name") ?? ""));
  const sport = String(formData.get("sport") ?? "futsal");
  const venue = String(formData.get("venue") ?? "").trim();

  if (!name) return { error: "모임 이름을 입력해주세요.", name, venue };
  if (name.length > NAME_MAX) return { error: `모임 이름은 ${NAME_MAX}자 이하로 입력해주세요.`, name, venue };
  if (venue.length > VENUE_MAX) return { error: `평소 구장은 ${VENUE_MAX}자 이하로 입력해주세요.`, name, venue };
  if (sport !== "futsal" && sport !== "soccer") return { error: "종목을 선택해주세요.", name, venue };

  const supabase = await createServerSupabase();
  const { data: teamId, error } = await supabase.rpc("create_team", {
    p_name: name,
    p_sport: sport,
    p_venue: venue,
  });
  if (error || !teamId) {
    return {
      name,
      venue,
      error: error?.message.includes("not_authenticated")
        ? "로그인이 필요해요. 다시 로그인해주세요."
        : "모임을 만들지 못했어요. 잠시 후 다시 시도해주세요.",
    };
  }

  // redirect는 예외로 동작하므로 try 밖에서 호출한다
  redirect(`/t/${teamId}/roster/add?onboarding=1`);
}

// ───────────────────────── 가입 멤버 관리 · 운영자 전용 ─────────────────────────

// RPC 오류를 화면용 사유로 바꾼다. not_owner는 forbidden으로 합친다
function memberFail(error: { code?: string; message: string }): ActionResult {
  const reason = rpcReason(error);
  return { ok: false, reason: reason === "not_owner" ? "forbidden" : reason };
}

// 초대 링크 재발급: 옛 링크는 즉시 만료된다
export async function regenerateInvite(
  teamId: string,
): Promise<{ ok: true; token: string } | { ok: false; reason: "forbidden" | "failed" }> {
  if (!UUID_RE.test(teamId)) return { ok: false, reason: "failed" };
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("regenerate_invite", { p_team: teamId });
  if (error || !data) return { ok: false, reason: error && rpcReason(error) === "not_owner" ? "forbidden" : "failed" };
  return { ok: true, token: data };
}

// 멤버 내보내기: 계정을 지우고 이 모임에 다시 들어오지 못하게 막는다
export async function kickMember(teamId: string, userId: string): Promise<ActionResult> {
  if (!UUID_RE.test(teamId) || !UUID_RE.test(userId)) return { ok: false, reason: "failed" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("kick_member", { p_team: teamId, p_user: userId });
  return error ? memberFail(error) : { ok: true, data: undefined };
}

// 내보내기 되돌리기: 차단만 풀고, 다시 들어오려면 초대 링크로 가입해야 한다
export async function unbanMember(teamId: string, userId: string): Promise<ActionResult> {
  if (!UUID_RE.test(teamId) || !UUID_RE.test(userId)) return { ok: false, reason: "failed" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("unban_member", { p_team: teamId, p_user: userId });
  return error ? memberFail(error) : { ok: true, data: undefined };
}

// 계정-선수 연결 수정. playerId가 null이면 연결을 끊는다
export async function relinkMember(teamId: string, userId: string, playerId: string | null): Promise<ActionResult> {
  if (!UUID_RE.test(teamId) || !UUID_RE.test(userId) || (playerId !== null && !UUID_RE.test(playerId))) {
    return { ok: false, reason: "failed" };
  }
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("relink_member", { p_team: teamId, p_user: userId, p_player: playerId });
  return error ? memberFail(error) : { ok: true, data: undefined };
}

// 운영자 지정·해제. 마지막 운영자는 내릴 수 없다
export async function setMemberRole(teamId: string, userId: string, role: "owner" | "member"): Promise<ActionResult> {
  if (!UUID_RE.test(teamId) || !UUID_RE.test(userId) || (role !== "owner" && role !== "member")) {
    return { ok: false, reason: "failed" };
  }
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("set_member_role", { p_team: teamId, p_user: userId, p_role: role });
  return error ? memberFail(error) : { ok: true, data: undefined };
}
