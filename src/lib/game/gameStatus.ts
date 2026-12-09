import { isDrawn } from "@/lib/game/drawn";

export type GameStatusInput = {
  attendees: { side_id: string | null; excluded_at: string | null }[];
  status: string;
  draft_rev: number;
  published_rev: number;
};

// 경기 카드의 상태 글자. 색맹 사용자를 위해 상태는 항상 글자로 구분한다(색은 보조)
export function gameStatus(game: GameStatusInput): { label: string; tone: "default" | "lime" } {
  // 한 번이라도 게시했으면 공유 링크가 살아 있으므로 게시 상태를 먼저 알린다
  if (game.status === "published") {
    return game.published_rev < game.draft_rev
      ? { label: "게시 후 수정됨", tone: "default" }
      : { label: "게시됨", tone: "lime" };
  }
  return isDrawn(game.attendees)
    ? { label: "라인업 짜는 중", tone: "default" }
    : { label: "참석자 고르는 중", tone: "default" };
}
