import type { TeamLabel } from "@/lib/teamColors";
import type { Slot } from "./placements";

// 추첨 뒤 제외(스펙 §9.2): 제외자가 필드였던 쿼터마다 빈자리를 채울 사람을 고른다
export type ExcludeRow = {
  matchId: string;
  // 쿼터 라벨(1Q, 전반 …)
  label: string;
  pos: string | null;
  // 같은 팀 그 쿼터 벤치 선수(참석자 순서). 비어 있으면 "비워두기"만
  candidates: { id: string; name: string }[];
  // 이 쿼터에 득점 기록(유효 골·무승부 표시)이 있다. 있으면 기본 선택이 "비워두기"다
  recorded: boolean;
};

// attendeeId가 null이면 비워둔다
export type ExcludeFill = { matchId: string; attendeeId: string | null };

export function excludeRows(
  attendeeId: string,
  attendees: { id: string; name: string; label: TeamLabel }[],
  matches: { id: string }[],
  slots: Record<string, Slot[]>,
  label: (index: number) => string,
  recorded: Set<string>,
): ExcludeRow[] {
  const team = attendees.find((a) => a.id === attendeeId)?.label;
  if (!team) return [];
  return matches.flatMap((m, i) => {
    const list = slots[m.id] ?? [];
    const own = list.find((s) => s.attendeeId === attendeeId);
    if (!own || own.role !== "field") return [];
    const benched = new Set(list.filter((s) => s.role === "bench").map((s) => s.attendeeId));
    const candidates = attendees
      .filter((a) => a.label === team && a.id !== attendeeId && benched.has(a.id))
      .map((a) => ({ id: a.id, name: a.name }));
    return [{ matchId: m.id, label: label(i), pos: own.pos, candidates, recorded: recorded.has(m.id) }];
  });
}

// 서버(exclude_attendee)와 같은 결과를 화면에 바로 반영한다: 제외자는 모든 쿼터에서 빠지고,
// 고른 벤치 선수가 그 쿼터 제외자의 자리(pos, x, d)로 올라간다
export function applyExclusion(slots: Record<string, Slot[]>, attendeeId: string, fills: ExcludeFill[]): Record<string, Slot[]> {
  const fillOf = new Map(fills.map((f) => [f.matchId, f.attendeeId]));
  return Object.fromEntries(
    Object.entries(slots).map(([matchId, list]) => {
      const own = list.find((s) => s.attendeeId === attendeeId);
      const filler = fillOf.get(matchId);
      const next = list
        .filter((s) => s.attendeeId !== attendeeId)
        .map((s) =>
          own && own.role === "field" && filler && s.attendeeId === filler && s.role === "bench"
            ? { ...s, role: "field" as const, pos: own.pos, x: own.x, d: own.d }
            : s,
        );
      return [matchId, next];
    }),
  );
}
