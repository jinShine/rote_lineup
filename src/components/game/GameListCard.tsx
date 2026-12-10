import Link from "next/link";
import { Chip } from "@/components/ui/Chip";
import { isDrawn } from "@/lib/game/drawn";
import { formatGameDate } from "@/lib/game/datetime";
import { gameStatus } from "@/lib/game/gameStatus";
import { periodCount } from "@/lib/game/periods";
import { matchScore, resultOneLiner, type ScoredMatch } from "@/lib/game/score";
import type { TeamLabel } from "@/lib/teamColors";

const SPORT_LABEL = { futsal: "풋살", soccer: "축구" } as const;

// 홈·지난 경기 목록이 같은 열을 읽는다. 추첨 여부는 참석자의 side_id로 판단한다
export const GAME_LIST_SELECT =
  "id, starts_at, venue, sport, period_mode, format, team_count, status, draft_rev, published_rev, sides(id, label), matches(id, order_index, home_side_id, away_side_id, draw_marked), goals(match_id, side_id, scorer_name_snapshot, voided_at), attendees(side_id, excluded_at)";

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
  sides: { id: string; label: string }[];
  matches: { id: string; order_index: number; home_side_id: string; away_side_id: string; draw_marked: boolean }[];
  goals: { match_id: string; side_id: string; scorer_name_snapshot: string | null; voided_at: string | null }[];
  attendees: { side_id: string | null; excluded_at: string | null }[];
};

// 목록 항목의 쿼터·골을 점수 계산용 형태로 바꾼다(쿼터 순서대로)
export function toScoredMatches(item: GameListItem): ScoredMatch[] {
  const labelOf = new Map(item.sides.map((s) => [s.id, s.label as TeamLabel]));
  return [...item.matches]
    .sort((a, b) => a.order_index - b.order_index)
    .map((m) => ({
      home: labelOf.get(m.home_side_id)!,
      away: labelOf.get(m.away_side_id)!,
      drawMarked: m.draw_marked,
      goals: item.goals
        .filter((g) => g.match_id === m.id)
        .map((g) => ({ side: labelOf.get(g.side_id)!, scorerName: g.scorer_name_snapshot, voided: g.voided_at !== null })),
    }));
}

const teamsOf = (item: GameListItem): TeamLabel[] =>
  item.sides.map((s) => s.label as TeamLabel).sort();

export function GameListCard({
  teamId,
  game,
  showResult = false,
}: {
  teamId: string;
  game: GameListItem;
  showResult?: boolean;
}) {
  const drawn = isDrawn(game.attendees);
  const scored = toScoredMatches(game);
  const state = gameStatus({
    ...game,
    recorded: scored.some((m) => matchScore(m) !== null),
    goals: game.goals.filter((g) => g.voided_at === null).length,
  });
  const href =
    state.target === "result"
      ? `/t/${teamId}/g/${game.id}/result`
      : state.target === "score"
        ? `/t/${teamId}/g/${game.id}/score`
        : `/t/${teamId}/g/${game.id}/${drawn ? "lineup" : "attend"}`;
  const count = game.attendees.filter((a) => a.excluded_at === null).length;
  const periods = periodCount(game.period_mode === "half" ? "half" : "quarter", game.matches.length);
  const summary = `${SPORT_LABEL[game.sport as keyof typeof SPORT_LABEL] ?? "풋살"} ${game.format}대${game.format} · ${game.team_count}팀 · ${periods} · 참석 ${count}명`;
  return (
    <Link
      href={href}
      className="block rounded-[18px] border border-line bg-card p-4 transition-transform active:scale-[0.99]"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{formatGameDate(game.starts_at)}</span>
        <Chip tone={state.tone}>{state.label}</Chip>
      </div>
      <div className="mb-1 mt-2 truncate text-[17px] font-extrabold">{game.venue ?? "장소 미정"}</div>
      <div className="text-[13px] text-sub">{summary}</div>
      {showResult && (
        <div className="mt-1 text-[13px] font-bold">{resultOneLiner(teamsOf(game), scored)}</div>
      )}
    </Link>
  );
}
