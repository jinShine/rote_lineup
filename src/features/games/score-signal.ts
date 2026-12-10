import type { SupabaseClient } from "@supabase/supabase-js";
import { broadcastScored } from "@/lib/realtime";

// 서버 action 전용 헬퍼("use server" 파일이 아니라 action으로 노출되지 않는다).
// 열려 있는 보기 링크·득점 화면에 "점수 바뀜" 신호를 보낸다. 링크가 닫혀 있어도 보낸다(받는 쪽이 닫힘을 그린다).
// 골 기록뿐 아니라 골을 지우는 쓰기(다시 추첨·추첨 되돌리기·쿼터 삭제)도 부른다.
// 못 보내도 쓰기는 성공이다: 받는 쪽은 다시 연결·다시 보일 때 따라잡는다
export async function signalScored(supabase: SupabaseClient, gameId: string | null | undefined): Promise<void> {
  if (!gameId) return;
  try {
    const { data: game } = await supabase.from("games").select("share_token").eq("id", gameId).maybeSingle();
    if (game?.share_token) await broadcastScored(supabase, game.share_token);
  } catch (e) {
    console.error("score broadcast failed", e);
  }
}
