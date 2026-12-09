import Link from "next/link";
import { Chip } from "@/components/ui/Chip";
import { isDrawn } from "@/lib/game/drawn";
import { formatGameDate } from "@/lib/game/datetime";
import { gameStatus } from "@/lib/game/gameStatus";
import { periodCount } from "@/lib/game/periods";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;

// 홈·지난 경기 목록이 같은 열을 읽는다. 추첨 여부는 참석자의 side_id로 판단한다
export const GAME_LIST_SELECT =
  "id, starts_at, venue, sport, period_mode, format, team_count, status, draft_rev, published_rev, matches(id), attendees(side_id, excluded_at)";

export type GameListItem = {
  id: string;
  starts_at: string;
  venue: string | null;
  sport: string;
  period_mode: string;
  format: number;
  team_count: number;
  status: string;
  draft_rev: number;
  published_rev: number;
  matches: { id: string }[];
  attendees: { side_id: string | null; excluded_at: string | null }[];
};

export function GameListCard({ teamId, game }: { teamId: string; game: GameListItem }) {
  const drawn = isDrawn(game.attendees);
  const state = gameStatus(game);
  const count = game.attendees.filter((a) => a.excluded_at === null).length;
  const periods = periodCount(game.period_mode === "half" ? "half" : "quarter", game.matches.length);
  const summary = `${SPORT_LABEL[game.sport as keyof typeof SPORT_LABEL] ?? "풋살"} ${game.format}대${game.format} · ${game.team_count}팀 · ${periods} · 참석 ${count}명`;
  return (
    <Link
      href={`/t/${teamId}/g/${game.id}/${drawn ? "lineup" : "attend"}`}
      className="block rounded-[18px] border border-line bg-card p-4 transition-transform active:scale-[0.99]"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{formatGameDate(game.starts_at)}</span>
        <Chip tone={state.tone}>{state.label}</Chip>
      </div>
      <div className="mb-1 mt-2 truncate text-[17px] font-extrabold">{game.venue ?? "장소 미정"}</div>
      <div className="text-[13px] text-sub">{summary}</div>
    </Link>
  );
}
