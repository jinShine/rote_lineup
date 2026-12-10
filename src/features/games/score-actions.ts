"use server";

import { createServerSupabase } from "@/lib/supabase/server";
import { rpcReason, type ActionResult } from "@/lib/action-result";
import { UUID_RE } from "@/lib/validate";
import { broadcastScored } from "@/lib/realtime";

type Supa = Awaited<ReturnType<typeof createServerSupabase>>;

const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

// 열려 있는 보기 링크·득점 화면에 "점수 바뀜" 신호를 보낸다. 링크가 닫혀 있어도 보낸다(받는 쪽이 닫힘을 그린다).
// 못 보내도 기록은 성공이다: 받는 쪽은 다시 연결·다시 보일 때 따라잡는다
async function signalScored(supabase: Supa, gameId: string | null | undefined) {
  if (!gameId) return;
  try {
    const { data: game } = await supabase.from("games").select("share_token").eq("id", gameId).maybeSingle();
    if (game?.share_token) await broadcastScored(supabase, game.share_token);
  } catch (e) {
    console.error("score broadcast failed", e);
  }
}

async function gameOfMatch(supabase: Supa, matchId: string) {
  const { data } = await supabase.from("matches").select("game_id").eq("id", matchId).maybeSingle();
  return data?.game_id as string | undefined;
}

// 골 하나를 기록한다. clientOpId: 골 큐의 작업 id. 이미 반영된 작업을 다시 보내면 서버가 그 골 id를 돌려준다
export async function addGoal(input: {
  matchId: string;
  sideId: string;
  scorerId: string | null;
  clientOpId: string;
}): Promise<ActionResult<{ goalId: string }>> {
  if (
    !input ||
    typeof input !== "object" ||
    !isUuid(input.matchId) ||
    !isUuid(input.sideId) ||
    !(input.scorerId === null || isUuid(input.scorerId)) ||
    !isUuid(input.clientOpId)
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("add_goal", {
    p_match: input.matchId,
    p_side: input.sideId,
    p_scorer: input.scorerId,
    p_client_op_id: input.clientOpId,
  });
  if (error || typeof data !== "string") return { ok: false, reason: error ? rpcReason(error) : "unknown" };
  await signalScored(supabase, await gameOfMatch(supabase, input.matchId));
  return { ok: true, data: { goalId: data } };
}

// 골을 무효로 하거나(voided=true) 되살린다
export async function voidGoal(goalId: string, voided: boolean): Promise<ActionResult> {
  if (!isUuid(goalId) || typeof voided !== "boolean") return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("void_goal", { p_goal: goalId, p_void: voided });
  if (error) return { ok: false, reason: rpcReason(error) };
  const { data: goal } = await supabase.from("goals").select("game_id").eq("id", goalId).maybeSingle();
  await signalScored(supabase, goal?.game_id as string | undefined);
  return { ok: true, data: undefined };
}

// 득점 없는 쿼터를 무승부로 표시하거나(on=true) 표시를 지운다
export async function markDraw(matchId: string, on: boolean): Promise<ActionResult> {
  if (!isUuid(matchId) || typeof on !== "boolean") return { ok: false, reason: "invalid_input" };
  const supabase = await createServerSupabase();
  const { error } = await supabase.rpc("mark_draw", { p_match: matchId, p_on: on });
  if (error) return { ok: false, reason: rpcReason(error) };
  await signalScored(supabase, await gameOfMatch(supabase, matchId));
  return { ok: true, data: undefined };
}
