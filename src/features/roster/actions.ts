"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { getMembership } from "@/lib/auth";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { NAME_MAX, UUID_RE, normalizeName } from "@/lib/validate";
import { POSITIONS } from "./positions";

export type AddPlayersResult = { ok: true } | { ok: false; duplicate: string[]; error?: string };

const NAMES_MAX = 200;

// 새 팀원을 한 번에 insert한다. 고유 제약(23505)에 걸리면 겹친 이름을 돌려준다
export async function addPlayers(teamId: string, names: string[]): Promise<AddPlayersResult> {
  if (!UUID_RE.test(teamId)) return { ok: false, duplicate: [], error: "모임을 찾을 수 없어요." };
  if (names.length > NAMES_MAX) {
    return { ok: false, duplicate: [], error: `한 번에 ${NAMES_MAX}명까지 등록할 수 있어요.` };
  }
  const cleaned = names.map(normalizeName).filter((n) => n.length > 0);
  if (cleaned.length === 0) return { ok: false, duplicate: [], error: "등록할 이름이 없어요." };
  if (cleaned.some((n) => n.length > NAME_MAX)) {
    return { ok: false, duplicate: [], error: `이름은 ${NAME_MAX}자 이하로 입력해주세요.` };
  }
  // 요청 안에서 겹치는 이름은 DB에 보내기 전에 걸러낸다
  const inRequest = cleaned.filter((n, i) => cleaned.indexOf(n) !== i);
  if (inRequest.length > 0) return { ok: false, duplicate: [...new Set(inRequest)] };

  // 멤버만 등록할 수 있다(RLS도 막지만 친절한 오류를 위해 먼저 확인)
  const me = await getMembership(teamId);
  const supabase = await createServerSupabase();
  if (!me) {
    // 세션이 없거나 만료됐으면 다시 로그인하도록 안내한다(실패 경로에서만 한 번 더 확인)
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return {
      ok: false,
      duplicate: [],
      error: user ? "이 모임의 멤버만 팀원을 등록할 수 있어요." : "로그인이 필요해요. 다시 로그인해주세요.",
    };
  }

  const { error } = await supabase
    .from("players")
    .insert(cleaned.map((display_name) => ({ team_id: teamId, display_name })));
  if (!error) return { ok: true };

  if (error.code === "23505") {
    // 다른 사람이 동시에 같은 이름을 넣은 경우: 지금 존재하는 이름을 다시 조회한다
    const { data: existing } = await supabase
      .from("players")
      .select("display_name")
      .eq("team_id", teamId)
      .in("display_name", cleaned);
    const duplicate = (existing ?? []).map((p) => p.display_name);
    return { ok: false, duplicate: duplicate.length > 0 ? duplicate : cleaned };
  }
  if (error.code === "42501") {
    return { ok: false, duplicate: [], error: "팀원을 등록할 권한이 없어요." };
  }
  return { ok: false, duplicate: [], error: "저장하지 못했어요. 잠시 후 다시 시도해주세요." };
}

// ───────────────────────── 팀원 수정 · 운영자 전용 ─────────────────────────

export type OwnerActionResult = { ok: true } | { ok: false; reason: "forbidden" | "failed" };

const MEMO_MAX = 500;
const PHONE_MAX = 30;

// 로그인 사용자와 그 선수 모임에서의 역할을 확인한다. 멤버가 아니면 null
async function requireRole(playerId: string) {
  if (!UUID_RE.test(playerId)) return null;
  const supabase = await createServerSupabase();
  const { data: player } = await supabase.from("players").select("id, team_id, photo_path, teams(default_sport)").eq("id", playerId).maybeSingle();
  if (!player) return null;
  const me = await getMembership(player.team_id);
  if (!me) return null;
  return { supabase, player, isOwner: me.role === "owner" };
}

async function requireOwner(playerId: string) {
  const ctx = await requireRole(playerId);
  return ctx && ctx.isOwner ? ctx : null;
}

export type PlayerFields = { displayName?: string; mainPos?: string | null; subPos?: string | null };
export type PrivateFields = { memo?: string | null; phone?: string | null };

// 선수 정보 저장. 이름·포지션은 모든 멤버, 운영 메모·전화번호(privateFields)는 운영자만.
// save_player RPC 한 번으로 저장하므로 둘 중 하나만 반영되는 일이 없다
export async function savePlayer(
  playerId: string,
  fields: PlayerFields,
  privateFields: PrivateFields | null,
): Promise<ActionResult> {
  const ctx = await requireRole(playerId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  // 운영자에서 해제된 뒤 저장한 경우: 멤버가 아니라서 막힌 것(forbidden)과 구분한다
  if (privateFields && !ctx.isOwner) return { ok: false, reason: "not_owner" };

  const sport = [ctx.player.teams].flat()[0]?.default_sport === "soccer" ? "soccer" : "futsal";
  const allowed = POSITIONS[sport];
  const update: { display_name?: string; main_pos?: string | null; sub_pos?: string | null } = {};
  if (fields.displayName !== undefined) {
    const name = normalizeName(fields.displayName);
    if (name.length === 0 || name.length > NAME_MAX) return { ok: false, reason: "invalid" };
    update.display_name = name;
  }
  for (const [key, value] of [["main_pos", fields.mainPos], ["sub_pos", fields.subPos]] as const) {
    if (value === undefined) continue;
    // 모임 종목의 포지션 목록에 있는 값만 받는다
    if (value !== null && !(allowed as readonly string[]).includes(value)) return { ok: false, reason: "invalid" };
    update[key] = value;
  }

  let priv: { memo?: string | null; phone?: string | null } | null = null;
  if (privateFields) {
    const tooLong = (v: string | null | undefined, max: number) => (v?.trim().length ?? 0) > max;
    // 입력칸 maxLength로 막히므로 여기까지 오면 일반 오류로 돌려준다("invalid"는 이름 오류 문구로 쓰인다)
    if (tooLong(privateFields.memo, MEMO_MAX) || tooLong(privateFields.phone, PHONE_MAX)) {
      return { ok: false, reason: "failed" };
    }
    // 빈 칸은 null로 저장한다
    const clean = (v: string | null) => {
      const t = v?.trim() ?? "";
      return t.length === 0 ? null : t;
    };
    priv = {};
    if (privateFields.memo !== undefined) priv.memo = clean(privateFields.memo);
    if (privateFields.phone !== undefined) priv.phone = clean(privateFields.phone);
  }

  const { error } = await ctx.supabase.rpc("save_player", { p_player: playerId, p_fields: update, p_private: priv });
  if (!error) return { ok: true, data: undefined };
  const reason = rpcReason(error);
  if (reason === "duplicate" || reason === "not_owner") return { ok: false, reason };
  if (reason === "forbidden" || reason === "not_member") return { ok: false, reason: "forbidden" };
  return { ok: false, reason: "failed" };
}

// 보관 처리: 목록과 새 경기에서 빠지지만 지난 기록은 남는다
export async function archivePlayer(playerId: string): Promise<OwnerActionResult> {
  const ctx = await requireOwner(playerId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  const { error } = await ctx.supabase
    .from("players")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", playerId);
  if (error) {
    const reason = rpcReason(error);
    return { ok: false, reason: reason === "owner_only" || reason === "forbidden" ? "forbidden" : "failed" };
  }
  return { ok: true };
}

// 사진·연락처 삭제 요청 처리. 표시 이름은 과거 기록 보존을 위해 남긴다
// 순서: 저장소 파일 삭제가 먼저 성공해야 DB를 지운다(없는 파일 삭제는 오류가 아니므로 재시도해도 안전하다)
export async function clearPersonalData(playerId: string): Promise<OwnerActionResult> {
  const ctx = await requireOwner(playerId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  const { supabase, player } = ctx;
  if (player.photo_path) {
    const { error: removeError } = await supabase.storage.from("player-photos").remove([player.photo_path]);
    if (removeError) return { ok: false, reason: "failed" };
  }
  const { error: photoError } = await supabase.from("players").update({ photo_path: null }).eq("id", playerId);
  if (photoError) return { ok: false, reason: "failed" };
  const { error } = await supabase.from("player_private").delete().eq("player_id", playerId);
  if (error) return { ok: false, reason: "failed" };
  return { ok: true };
}

// 브라우저가 업로드한 뒤 photo_path만 갱신한다. 경로는 항상 {teamId}/{playerId}.jpg
export async function setPhotoPath(playerId: string): Promise<ActionResult> {
  const ctx = await requireRole(playerId);
  if (!ctx) return { ok: false, reason: "forbidden" };
  const path = `${ctx.player.team_id}/${playerId}.jpg`;
  const { error } = await ctx.supabase.from("players").update({ photo_path: path }).eq("id", playerId);
  if (error) return { ok: false, reason: "failed" };
  return { ok: true, data: undefined };
}
