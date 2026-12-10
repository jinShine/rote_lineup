import { isDrawn } from "@/lib/game/drawn";
import { seoulDateTime, seoulStartOfToday } from "@/lib/game/datetime";

export type GameStatusInput = {
  attendees: { side_id: string | null; excluded_at: string | null }[];
  status: string;
  draft_rev: number;
  published_rev: number;
  starts_at: string;
  // 유효 골이 있거나 무승부 표시가 있는 쿼터가 하나라도 있는가
  recorded: boolean;
  // 유효 골 수
  goals: number;
};

export type GameStatus = {
  label: string;
  tone: "default" | "lime";
  // 카드를 눌렀을 때 갈 화면. null이면 라인업/참석자 화면
  target: "score" | "result" | null;
};

// 경기 카드의 상태 글자. 색맹 사용자를 위해 상태는 항상 글자로 구분한다(색은 보조)
export function gameStatus(game: GameStatusInput, now: Date = new Date()): GameStatus {
  const isPast = new Date(game.starts_at).getTime() < new Date(seoulStartOfToday(now)).getTime();
  if (isPast && game.recorded) return { label: "결과 있음", tone: "lime", target: "result" };
  const isToday = seoulDateTime(game.starts_at).date === seoulDateTime(now.toISOString()).date;
  if (isToday && game.status === "published" && game.goals > 0) {
    return { label: "경기 중", tone: "lime", target: "score" };
  }
  // 한 번이라도 게시했으면 공유 링크가 살아 있으므로 게시 상태를 먼저 알린다
  if (game.status === "published") {
    return game.published_rev < game.draft_rev
      ? { label: "게시 후 수정됨", tone: "default", target: null }
      : { label: "게시됨", tone: "lime", target: null };
  }
  return isDrawn(game.attendees)
    ? { label: "라인업 짜는 중", tone: "default", target: null }
    : { label: "참석자 고르는 중", tone: "default", target: null };
}
