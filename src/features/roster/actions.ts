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
