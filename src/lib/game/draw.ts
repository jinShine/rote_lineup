import type { TeamLabel } from "@/lib/teamColors";
import type { TeamCount } from "./formats";
import { defaultSlots, type Slot } from "./placements";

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

// apply_draw RPC 입력. 이름은 DB 컬럼(jsonb 키)에 맞춘다
export type DrawAssign = { attendee_id: string; label: TeamLabel; order: number };
export type DrawSlot = {
  match_id: string;
  attendee_id: string;
  role: "field" | "bench";
  pos: string | null;
  x: number;
  d: number;
};
export type DrawMatch = { id: string; home: TeamLabel; away: TeamLabel };

type Pairing = { home: TeamLabel; away: TeamLabel };
type PresetSlot = { pos: string; x: number; d: number };

// 쿼터 m의 두 팀(홈 → 원정) 기본 배치. 팀의 출전 회차(appearance)는 그 팀이 앞선 쿼터(prior)에 나온 횟수다
export function matchDefaultSlots(
  teams: Record<TeamLabel, string[]>,
  prior: Pairing[],
  m: Pairing,
  preset: PresetSlot[],
): Slot[] {
  return [m.home, m.away].flatMap((label) => {
    const appearance = prior.filter((p) => p.home === label || p.away === label).length;
    return defaultSlots(teams[label], preset, appearance);
  });
}

// 팀 배정과 모든 쿼터의 기본 배치를 만든다. matches는 order_index 순서
export function buildDrawPayload(
  teams: Record<TeamLabel, string[]>,
  matches: DrawMatch[],
  preset: PresetSlot[],
): { assign: DrawAssign[]; slots: DrawSlot[] } {
  const assign = LABELS.flatMap((label) => teams[label].map((id, order) => ({ attendee_id: id, label, order })));
  const slots: DrawSlot[] = matches.flatMap((m, i) =>
    matchDefaultSlots(teams, matches.slice(0, i), m, preset).map((s) => ({
      match_id: m.id,
      attendee_id: s.attendeeId,
      role: s.role,
      pos: s.pos,
      x: s.x,
      d: s.d,
    })),
  );
  return { assign, slots };
}
