import type { TeamLabel } from "@/lib/teamColors";
import type { TeamCount } from "./formats";

const LABELS: TeamLabel[] = ["A", "B", "C"];

// 섞은 뒤 A, B, (C) 순서로 돌려 담는다. 팀 간 인원 차이는 1 이하
export function drawTeams(
  ids: string[],
  teamCount: TeamCount,
  rand: () => number = Math.random,
): Record<TeamLabel, string[]> {
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const teams: Record<TeamLabel, string[]> = { A: [], B: [], C: [] };
  shuffled.forEach((id, i) => teams[LABELS[i % teamCount]].push(id));
  return teams;
}

// 두 사람의 팀과 순서를 맞바꾼다
export function swapAcross(
  teams: Record<TeamLabel, string[]>,
  a: string,
  b: string,
): Record<TeamLabel, string[]> {
  const next: Record<TeamLabel, string[]> = {
    A: [...teams.A],
    B: [...teams.B],
    C: [...teams.C],
  };
  const find = (id: string) => {
    for (const t of LABELS) {
      const i = next[t].indexOf(id);
      if (i >= 0) return { t, i };
    }
    return null;
  };
  const pa = find(a);
  const pb = find(b);
  if (!pa || !pb) return next;
  next[pa.t][pa.i] = b;
  next[pb.t][pb.i] = a;
  return next;
}
