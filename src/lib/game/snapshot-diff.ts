import { periodLabel } from "@/lib/game/periods";
import type { SharedSnapshot } from "@/lib/game/snapshot";

// 게시본 두 개를 비교해 보기 화면 배너에 붙일 한 줄과 바뀐 쿼터 label을 만든다(스펙 §9.7).
// key는 다시 추첨하면 바뀌므로 사람은 이름으로 비교한다
export type SnapshotDiff = { text: string; changed: string[] };

// 쿼터 하나의 내용(대진 + 누가 어디에). 순서(order)는 넣지 않는다
function signatures(s: SharedSnapshot): string[] {
  const people = new Map(s.attendees.map((a) => [a.key, a]));
  return [...s.matches]
    .sort((a, b) => a.order - b.order)
    .map((m) => {
      const slots = m.slots
        .map((x) => {
          const p = people.get(x.key);
          return JSON.stringify([p?.name ?? x.key, p?.side ?? null, x.role, x.pos, x.x, x.d]);
        })
        .sort();
      return JSON.stringify([m.home, m.away, slots]);
    });
}

export function snapshotDiff(prev: SharedSnapshot, next: SharedSnapshot): SnapshotDiff {
  const a = signatures(prev);
  const b = signatures(next);
  const label = (i: number) => periodLabel(next.game.period_mode, i, b.length);
  const diff = b.flatMap((sig, i) => (i < a.length && a[i] === sig ? [] : [i]));
  const changed = diff.map(label);

  if (a.length !== b.length) return { text: `쿼터 ${b.length}개로 변경`, changed };
  if (diff.length === 0) return { text: "", changed: [] };

  // 내용은 그대로고 자리만 바뀌었는지(같은 쿼터 묶음)
  const sameSet = [...a].sort().join("\n") === [...b].sort().join("\n");
  if (sameSet) {
    const [i, j] = diff;
    if (diff.length === 2 && a[i] === b[j] && a[j] === b[i]) return { text: `${label(i)} ↔ ${label(j)} 순서 변경`, changed };
    return { text: "대진 순서 변경", changed };
  }
  if (diff.length === 1) return { text: `${changed[0]} 배치 변경`, changed };
  return { text: `${diff.length}개 쿼터 변경`, changed };
}
