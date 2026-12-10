import type { TeamLabel } from "@/lib/teamColors";
import { formatGameDateShort, seoulDatePlus, seoulDateTime } from "./datetime";
import type { PeriodMode } from "./formats";
import { periodLabel } from "./periods";

export type ScoreGoal = { side: TeamLabel; scorerName: string | null; voided: boolean };
export type ScoredMatch = { home: TeamLabel; away: TeamLabel; drawMarked: boolean; goals: ScoreGoal[] };
export type MatchScore = { home: number; away: number };
export type StandingRow = { team: TeamLabel; w: number; d: number; l: number; gf: number; ga: number; gd: number; pts: number };

// 유효 골이 없고 무승부 표시도 없으면 기록 없음(null)
export function matchScore(m: ScoredMatch): MatchScore | null {
  const valid = m.goals.filter((g) => !g.voided);
  if (valid.length === 0 && !m.drawMarked) return null;
  return {
    home: valid.filter((g) => g.side === m.home).length,
    away: valid.filter((g) => g.side === m.away).length,
  };
}

// 승점(승 3·무 1) → 득실 → 다득점 → 팀 글자 순. 기록 없는 쿼터는 집계하지 않는다
export function standings(teams: TeamLabel[], matches: ScoredMatch[]): StandingRow[] {
  const rows = new Map<TeamLabel, StandingRow>(
    teams.map((team) => [team, { team, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts: 0 }]),
  );
  for (const m of matches) {
    const s = matchScore(m);
    if (!s) continue;
    const sides: [TeamLabel, number, number][] = [
      [m.home, s.home, s.away],
      [m.away, s.away, s.home],
    ];
    for (const [team, gf, ga] of sides) {
      const r = rows.get(team);
      if (!r) continue;
      r.gf += gf;
      r.ga += ga;
      if (gf > ga) r.w += 1;
      else if (gf === ga) r.d += 1;
      else r.l += 1;
    }
  }
  for (const r of rows.values()) {
    r.gd = r.gf - r.ga;
    r.pts = r.w * 3 + r.d;
  }
  return [...rows.values()].sort(
    (a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.team.localeCompare(b.team),
  );
}

export function topScorers(goals: ScoreGoal[], limit: number): { name: string; goals: number }[] {
  const counts = new Map<string, number>();
  for (const g of goals) {
    if (g.voided || !g.scorerName) continue;
    counts.set(g.scorerName, (counts.get(g.scorerName) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, n]) => ({ name, goals: n }))
    .sort((a, b) => b.goals - a.goals || a.name.localeCompare(b.name, "ko"))
    .slice(0, limit);
}

// 득점자 이름(기록 순)을 처음 넣은 순서대로 묶는다. 2골 이상이면 골 수를 붙인다: "서동현 2, 김민수"
export function scorerList(names: string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name} ${n}` : name)).join(", ");
}

export function scoreLine(label: string, m: ScoredMatch): string {
  const s = matchScore(m);
  if (!s) return `${label} ${m.home}팀 vs ${m.away}팀 · 기록 없음`;
  return `${label} ${m.home}팀 ${s.home} : ${s.away} ${m.away}팀`;
}

export function chipScore(m: ScoredMatch): string | null {
  const s = matchScore(m);
  return s ? `${s.home}:${s.away}` : null;
}

function record(r: StandingRow): string {
  return `${r.w}승 ${r.d}무 ${r.l}패`;
}

export function resultOneLiner(teams: TeamLabel[], matches: ScoredMatch[]): string {
  if (!matches.some((m) => matchScore(m))) return "기록 없음";
  const top = standings(teams, matches)[0];
  const parts = [
    top.w ? `${top.w}승` : "",
    top.d ? `${top.d}무` : "",
    top.l ? `${top.l}패` : "",
  ].filter(Boolean);
  return `${top.team}팀 1위 · ${parts.join(" ")}`;
}

type SummaryInput = {
  teamName: string;
  startsAt: string;
  periodMode: PeriodMode;
  teams: TeamLabel[];
  matches: ScoredMatch[];
  shareUrl: string | null;
};

// 카톡 공유용 요약. 기록이 없는 부분(🏆·⚽ 줄)과 링크가 없으면 해당 줄을 뺀다
export function summaryText({ teamName, startsAt, periodMode, teams, matches, shareUrl }: SummaryInput): string {
  const lines = [`⚽ ${teamName} · ${formatGameDateShort(startsAt)}`, ""];
  matches.forEach((m, i) => lines.push(scoreLine(periodLabel(periodMode, i, matches.length), m)));
  lines.push("");
  if (matches.some((m) => matchScore(m))) {
    const rows = standings(teams, matches);
    lines.push(`🏆 ${rows.map((r, i) => `${i + 1}위 ${r.team}팀 ${record(r)}`).join(" / ")}`);
  }
  const scorers = topScorers(matches.flatMap((m) => m.goals), 3);
  if (scorers.length > 0) lines.push(`⚽ 득점 ${scorers.map((s) => `${s.name} ${s.goals}`).join(", ")}`);
  if (shareUrl) lines.push("", `자세히 보기 ${shareUrl}`);
  // 🏆·⚽ 줄이 모두 없으면 빈 줄이 겹친다: 이어진 빈 줄은 하나로, 끝의 빈 줄은 뺀다
  const out = lines.filter((line, i) => line !== "" || lines[i - 1] !== "");
  while (out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

export function ago(iso: string, now: Date): string {
  const sec = Math.floor((now.getTime() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return "방금";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  return `${Math.floor(min / 60)}시간 전`;
}

// 다음 경기 기본값: 서울 기준 +7일 같은 시각. 오늘보다 앞이면 오늘 이상이 될 때까지 7일씩 더한다
export function nextGameStart(fromIso: string, now: Date = new Date()): { date: string; time: string } {
  const { date, time } = seoulDateTime(fromIso);
  const today = seoulDatePlus(0, now);
  const d = new Date(`${date}T00:00:00Z`);
  do {
    d.setUTCDate(d.getUTCDate() + 7);
  } while (d.toISOString().slice(0, 10) < today);
  return { date: d.toISOString().slice(0, 10), time };
}
