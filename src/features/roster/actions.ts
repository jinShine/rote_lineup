"use server";

import { createServerSupabase } from "@/lib/supabase/server";

export type AddPlayersResult = { ok: true } | { ok: false; duplicate: string[]; error?: string };

const NAME_MAX = 30;
const NAMES_MAX = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 새 팀원을 한 번에 insert한다. 고유 제약(23505)에 걸리면 겹친 이름을 돌려준다
export async function addPlayers(teamId: string, names: string[]): Promise<AddPlayersResult> {
  if (!UUID_RE.test(teamId)) return { ok: false, duplicate: [], error: "모임을 찾을 수 없어요." };
  if (names.length > NAMES_MAX) {
    return { ok: false, duplicate: [], error: `한 번에 ${NAMES_MAX}명까지 등록할 수 있어요.` };
  }
  const cleaned = names.map((n) => n.normalize("NFC").trim()).filter((n) => n.length > 0);
  if (cleaned.length === 0) return { ok: false, duplicate: [], error: "등록할 이름이 없어요." };
  if (cleaned.some((n) => n.length > NAME_MAX)) {
    return { ok: false, duplicate: [], error: `이름은 ${NAME_MAX}자 이하로 입력해주세요.` };
  }
  // 요청 안에서 겹치는 이름은 DB에 보내기 전에 걸러낸다
  const inRequest = cleaned.filter((n, i) => cleaned.indexOf(n) !== i);
  if (inRequest.length > 0) return { ok: false, duplicate: [...new Set(inRequest)] };

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, duplicate: [], error: "로그인이 필요해요. 다시 로그인해주세요." };

  // 멤버만 등록할 수 있다(RLS도 막지만 친절한 오류를 위해 먼저 확인)
  const { data: member } = await supabase
    .from("team_members")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member) return { ok: false, duplicate: [], error: "이 모임의 멤버만 팀원을 등록할 수 있어요." };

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

export type UpdatePlayerResult = { ok: true } | { ok: false; reason: "duplicate" | "invalid" };

const POS_MAX = 10;
const MEMO_MAX = 500;
const PHONE_MAX = 30;

// 로그인 사용자와 그 선수 모임에서의 역할을 확인한다. 멤버가 아니면 null
async function requireRole(playerId: string) {
  if (!UUID_RE.test(playerId)) return null;
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: player } = await supabase.from("players").select("id, team_id, photo_path").eq("id", playerId).maybeSingle();
  if (!player) return null;
  const { data: me } = await supabase
    .from("team_members")
    .select("role")
    .eq("team_id", player.team_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!me) return null;
  return { supabase, player, isOwner: me.role === "owner" };
}

async function requireOwner(playerId: string) {
  const ctx = await requireRole(playerId);
  if (!ctx || !ctx.isOwner) throw new Error("owner_only");
  return ctx;
}

// 이름·포지션 수정은 모든 멤버가 할 수 있다
export async function updatePlayer(
  playerId: string,
  patch: { displayName?: string; mainPos?: string | null; subPos?: string | null },
): Promise<UpdatePlayerResult> {
  const ctx = await requireRole(playerId);
  if (!ctx) throw new Error("forbidden");

  const update: { display_name?: string; main_pos?: string | null; sub_pos?: string | null } = {};
  if (patch.displayName !== undefined) {
    const name = patch.displayName.normalize("NFC").trim();
    if (name.length === 0 || name.length > NAME_MAX) return { ok: false, reason: "invalid" };
    update.display_name = name;
  }
  for (const [key, value] of [["main_pos", patch.mainPos], ["sub_pos", patch.subPos]] as const) {
    if (value === undefined) continue;
    if (value !== null && (value.length === 0 || value.length > POS_MAX)) return { ok: false, reason: "invalid" };
    update[key] = value;
  }
  if (Object.keys(update).length === 0) return { ok: true };

  const { error } = await ctx.supabase.from("players").update(update).eq("id", playerId);
  if (!error) return { ok: true };
  if (error.code === "23505") return { ok: false, reason: "duplicate" };
  throw new Error("update_failed");
}

// 운영 메모·전화번호는 운영자만 쓴다(RLS도 막는다).
export async function updatePrivate(
  playerId: string,
  patch: { memo?: string | null; phone?: string | null },
): Promise<void> {
  const { supabase } = await requireOwner(playerId);
  const clean = (v: string | null | undefined, max: number) => {
    const t = v?.trim() ?? "";
    if (t.length > max) throw new Error("too_long");
    return t.length === 0 ? null : t;
  };
  const row: { player_id: string; memo?: string | null; phone?: string | null } = { player_id: playerId };
  if (patch.memo !== undefined) row.memo = clean(patch.memo, MEMO_MAX);
  if (patch.phone !== undefined) row.phone = clean(patch.phone, PHONE_MAX);
  const { error } = await supabase.from("player_private").upsert(row, { onConflict: "player_id" });
  if (error) throw new Error("update_failed");
}

// 보관 처리: 목록과 새 경기에서 빠지지만 지난 기록은 남는다
export async function archivePlayer(playerId: string): Promise<void> {
  const { supabase } = await requireOwner(playerId);
  const { error } = await supabase.from("players").update({ archived_at: new Date().toISOString() }).eq("id", playerId);
  if (error) throw new Error("archive_failed");
}

// 사진·연락처 삭제 요청 처리. 표시 이름은 과거 기록 보존을 위해 남긴다
export async function clearPersonalData(playerId: string): Promise<void> {
  const { supabase, player } = await requireOwner(playerId);
  if (player.photo_path) {
    await supabase.storage.from("player-photos").remove([player.photo_path]);
  }
  const { error: photoError } = await supabase.from("players").update({ photo_path: null }).eq("id", playerId);
  if (photoError) throw new Error("clear_failed");
  const { error } = await supabase.from("player_private").delete().eq("player_id", playerId);
  if (error) throw new Error("clear_failed");
}

// 브라우저가 업로드한 뒤 photo_path만 갱신한다. 경로는 항상 {teamId}/{playerId}.jpg
export async function setPhotoPath(playerId: string): Promise<void> {
  const ctx = await requireRole(playerId);
  if (!ctx) throw new Error("forbidden");
  const path = `${ctx.player.team_id}/${playerId}.jpg`;
  const { error } = await ctx.supabase.from("players").update({ photo_path: path }).eq("id", playerId);
  if (error) throw new Error("update_failed");
}
