import type { TeamLabel } from "@/lib/teamColors";
import type { ScoredMatch, ScoreGoal } from "./score";
import type { SharedSnapshot } from "./snapshot";

// 보기 링크의 점수(get_shared_goals). 쿼터 key → 유효 골 수·무승부 표시·득점자(기록 순)
export type SharedGoals = Record<
  string,
  { home: number; away: number; drawMarked: boolean; scorers: { side: TeamLabel; name: string }[] }
>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLabel = (v: unknown): v is TeamLabel => v === "A" || v === "B" || v === "C";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

// get_shared_goals 결과를 읽는다. 게시 전({"unpublished": true})은 점수 없음({}).
// 없는 링크·닫힘·모양이 틀린 값은 null(화면은 이전 점수를 둔다)
export function parseSharedGoals(raw: unknown): SharedGoals | null {
  if (isObj(raw) && raw.unpublished === true) return {};
  if (!isObj(raw) || !Array.isArray(raw.matches)) return null;
  const out: SharedGoals = {};
  for (const m of raw.matches) {
    if (!isObj(m) || typeof m.key !== "string" || !isCount(m.home) || !isCount(m.away)) return null;
    if (typeof m.draw_marked !== "boolean" || !Array.isArray(m.scorers)) return null;
    if (!m.scorers.every((s) => isObj(s) && isLabel(s.side) && typeof s.name === "string")) return null;
    out[m.key] = {
      home: m.home,
      away: m.away,
      drawMarked: m.draw_marked,
      scorers: (m.scorers as { side: TeamLabel; name: string }[]).map((s) => ({ side: s.side, name: s.name })),
    };
  }
  return out;
}

// 스냅샷 쿼터 순서대로 점수 계산용 쿼터를 만든다. key가 없거나 점수가 없는 쿼터는 기록 없음(골 없음)
export function toScoredMatches(snapshot: SharedSnapshot, goals: SharedGoals): ScoredMatch[] {
  return [...snapshot.matches]
    .sort((a, b) => a.order - b.order)
    .map((m) => {
      const g = m.key === undefined ? undefined : goals[m.key];
      if (!g) return { home: m.home, away: m.away, drawMarked: false, goals: [] };
      // 이름을 아는 골 + 나머지는 득점자 모름(null)으로 채워 팀별 골 수를 맞춘다
      const named: ScoreGoal[] = g.scorers.map((s) => ({ side: s.side, scorerName: s.name, voided: false }));
      const unknown = (side: TeamLabel, total: number): ScoreGoal[] =>
        Array.from({ length: Math.max(0, total - named.filter((n) => n.side === side).length) }, () => ({
          side,
          scorerName: null,
          voided: false,
        }));
      return {
        home: m.home,
        away: m.away,
        drawMarked: g.drawMarked,
        goals: [...named, ...unknown(m.home, g.home), ...unknown(m.away, g.away)],
      };
    });
}

// 기록 없는 쿼터(0:0·무승부 표시 없음)는 없는 것과 같게 본다
const norm = (g: SharedGoals[string] | undefined) =>
  !g || (g.home === 0 && g.away === 0 && !g.drawMarked && g.scorers.length === 0) ? null : g;
const same = (a: SharedGoals[string] | undefined, b: SharedGoals[string] | undefined) =>
  JSON.stringify(norm(a)) === JSON.stringify(norm(b));

// 점수·무승부 표시·득점자가 달라진 쿼터 key
export function changedKeys(prev: SharedGoals, next: SharedGoals): string[] {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  return [...keys].filter((k) => !same(prev[k], next[k]));
}
