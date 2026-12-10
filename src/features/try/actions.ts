"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { parseDraft, toImportPayload } from "@/lib/try/draft";
import { NAME_MAX, normalizeName, UUID_RE } from "@/lib/validate";

// 짜보기 초안으로 새 모임을 만들고 경기를 게시한다(import_draft 한 트랜잭션). 같은 importId 재전송은 같은 결과
export async function importDraft(teamName: string, draft: unknown): Promise<ActionResult<{ teamId: string; gameId: string }>> {
  const name = normalizeName(typeof teamName === "string" ? teamName : "");
  if (!name || name.length > NAME_MAX) return { ok: false, reason: "invalid_input" };
  const parsed = parseDraft(draft);
  const payload = parsed && toImportPayload(parsed);
  if (!payload || !parsed.importId) return { ok: false, reason: "invalid_draft" };

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("import_draft", { p_team_name: name, p_draft: payload, p_op_id: parsed.importId });
  if (error) return { ok: false, reason: rpcReason(error) };
  const res = data as { team_id?: unknown; game_id?: unknown } | null;
  const teamId = res?.team_id;
  const gameId = res?.game_id;
  if (typeof teamId !== "string" || typeof gameId !== "string" || !UUID_RE.test(teamId) || !UUID_RE.test(gameId)) {
    return { ok: false, reason: "unknown" };
  }
  return { ok: true, data: { teamId, gameId } };
}
