import type { TeamLabel } from "@/lib/teamColors";
import type { PeriodMode, Sport, TeamCount } from "./formats";

// 시간 기본값(분)과 스테퍼 단위·범위
export const TIME_DEFAULTS = {
  quarter: { futsal: 15, soccer: 25 } as Record<Sport, number>,
  half: { soccer: 40 },
  rental: 120,
  brk: 15,
} as const;

// 진행 방식별 한 번 경기 시간 기본값(전후반은 축구에서만 쓴다)
export const qminDefault = (mode: PeriodMode, sport: Sport) => (mode === "half" ? TIME_DEFAULTS.half.soccer : TIME_DEFAULTS.quarter[sport]);

export const TIME_STEP = { quarter: 1, rental: 10, brk: 5 } as const;

export const TIME_RANGE = {
  quarter: { min: 5, max: 90 },
  rental: { min: 10, max: 600 },
  brk: { min: 0, max: 120 },
} as const;

type RecommendInput = {
  teamCount: TeamCount;
  periodMode: PeriodMode;
  qmin: number;
  rental: number;
  brk: number;
};

// 스펙 §9.4. 가용 시간과 쿼터 길이로 쿼터 수를 추천한다
export function recommendPeriods({
  teamCount,
  periodMode,
  qmin,
  rental,
  brk,
}: RecommendInput): { n: number; avail: number; uneven: boolean } {
  const avail = rental - brk;
  const fit = Math.max(0, Math.floor(avail / qmin));
  let n: number;
  let uneven = false;

  if (teamCount === 2) {
    const cap = qmin <= 20 ? 6 : qmin <= 30 ? 4 : 2;
    n = Math.min(fit, cap);
  } else if (qmin <= 20 && fit >= 6) {
    n = 6;
  } else if (fit >= 3) {
    n = 3;
  } else {
    n = fit;
    uneven = true;
  }

  if (periodMode === "half") n = Math.min(n, 2);
  return { n: Math.max(1, n), avail, uneven };
}

// 2팀은 A-B 고정, 3팀은 A-B, B-C, A-C 반복
export function pairingAt(teamCount: TeamCount, i: number): [TeamLabel, TeamLabel] {
  if (teamCount === 2) return ["A", "B"];
  const cycle: [TeamLabel, TeamLabel][] = [
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
  ];
  return cycle[i % 3];
}

export function periodLabel(mode: PeriodMode, i: number, total: number): string {
  if (mode === "quarter") return `${i + 1}Q`;
  const half = i % 2 === 0 ? "전반" : "후반";
  return total <= 2 ? half : `${Math.floor(i / 2) + 1}경기 ${half}`;
}

// 경기 수 요약(홈 카드 등). 단위는 경기 설정 추천 상자("지금 N하프 · 추천 M하프")와 같다
export function periodCount(mode: PeriodMode, n: number): string {
  // 하프 2개는 보통의 전반·후반 경기라 "전후반"이 자연스럽다
  if (mode === "half" && n === 2) return "전후반";
  return `${n}${mode === "half" ? "하프" : "쿼터"}`;
}

export function playCounts(pairs: [TeamLabel, TeamLabel][]): Record<TeamLabel, number> {
  const counts: Record<TeamLabel, number> = { A: 0, B: 0, C: 0 };
  for (const [a, b] of pairs) {
    counts[a] += 1;
    counts[b] += 1;
  }
  return counts;
}

// 목적격 조사를 붙인다. 받침 있는 한글로 끝나면 "을", 아니면(받침 없음·영문 Q 등) "를". 예: 3Q를, 전반을
export function withObject(word: string): string {
  const last = word[word.length - 1];
  // 숫자는 한국어 읽기(영·일·삼·육·칠·팔은 받침 있음)로 고른다. 10·100도 끝자리 0(영/십/백)이라 '을'
  if (last >= "0" && last <= "9") return `${word}${"013678".includes(last) ? "을" : "를"}`;
  const code = word.charCodeAt(word.length - 1);
  const hangul = code >= 0xac00 && code <= 0xd7a3;
  return `${word}${hangul && (code - 0xac00) % 28 !== 0 ? "을" : "를"}`;
}
