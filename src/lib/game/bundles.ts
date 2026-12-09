import type { TeamCount } from "./formats";

export type BundleInput = { id: string; bundle: number | null };

export type BundleCheck = { ok: true } | { ok: false; reason: "too_big" | "skewed"; maxTeam: number };

// n명을 팀 수로 나눈 팀별 인원. 큰 크기가 먼저 (7명 2팀 → [4,3])
export function teamSizes(n: number, teamCount: TeamCount): number[] {
  const base = Math.floor(n / teamCount);
  const extra = n % teamCount;
  return Array.from({ length: teamCount }, (_, i) => base + (i < extra ? 1 : 0));
}

// 덩어리 크기를 팀 용량에 넣는 결정적 배치. 큰 덩어리 먼저, 같은 남은 용량은 한 번만 시도한다.
// 반환: 덩어리 인덱스(입력 순서 기준)별 팀 번호. 불가능하면 null
export function packChunks(chunkSizes: number[], capacities: number[]): number[] | null {
  const order = chunkSizes.map((_, i) => i).sort((a, b) => chunkSizes[b] - chunkSizes[a]);
  const caps = [...capacities];
  const result: number[] = new Array(chunkSizes.length).fill(-1);

  const place = (k: number): boolean => {
    if (k === order.length) return true;
    const idx = order[k];
    const size = chunkSizes[idx];
    const tried = new Set<number>();
    for (let t = 0; t < caps.length; t++) {
      if (caps[t] < size || tried.has(caps[t])) continue;
      tried.add(caps[t]);
      caps[t] -= size;
      result[idx] = t;
      if (place(k + 1)) return true;
      caps[t] += size;
    }
    return false;
  };

  return place(0) ? result : null;
}

// 묶음을 둔 채로 팀을 고르게 나눌 수 있는지 판정한다. N < T*2는 판정 대상이 아니다
export function checkBundles(attendees: BundleInput[], teamCount: TeamCount): BundleCheck {
  const n = attendees.length;
  if (n < teamCount * 2) return { ok: true };
  const counts = new Map<number, number>();
  let singles = 0;
  for (const a of attendees) {
    if (a.bundle == null) singles++;
    else counts.set(a.bundle, (counts.get(a.bundle) ?? 0) + 1);
  }
  const maxTeam = Math.ceil(n / teamCount);
  const sizes = [...counts.values()];
  if (sizes.some((s) => s > maxTeam)) return { ok: false, reason: "too_big", maxTeam };
  const chunks = [...sizes, ...Array<number>(singles).fill(1)];
  return packChunks(chunks, teamSizes(n, teamCount)) ? { ok: true } : { ok: false, reason: "skewed", maxTeam };
}
