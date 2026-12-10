import { createBrowserSupabase } from "@/lib/supabase/browser";
import { seoulDatePlus } from "@/lib/game/datetime";

// 지표 기록은 본래 동작을 막지 않는다: 어떤 실패도 삼키고 항상 resolve한다.

export const VIEWED_KEY = (token: string) => `rote:viewed:${token}`;

// 같은 기기·경기·서울 날짜에는 한 번만 보낸다
export function shouldLogView(stored: string | null, today: string): boolean {
  return stored !== today;
}

export async function logDraftOpened(): Promise<void> {
  try {
    await createBrowserSupabase().rpc("log_draft_opened");
  } catch {
    // 기록 실패는 무시한다
  }
}

export async function logShareView(token: string, today: string = seoulDatePlus(0)): Promise<void> {
  try {
    const key = VIEWED_KEY(token);
    if (!shouldLogView(localStorage.getItem(key), today)) return;
    await createBrowserSupabase().rpc("log_share_view", { p_token: token });
    localStorage.setItem(key, today);
  } catch {
    // 기록 실패(네트워크·저장소 차단)는 무시한다
  }
}

export async function logResultShared(gameId: string): Promise<void> {
  try {
    await createBrowserSupabase().rpc("log_result_shared", { p_game: gameId });
  } catch {
    // 기록 실패는 무시한다
  }
}
