import { periodCount, periodLabel } from "@/lib/game/periods";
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

// 배치 밖에서 보기 화면에 보이는 경기 정보(시작 시간·장소·쿼터 길이)
const gameInfo = (s: SharedSnapshot) => JSON.stringify([s.game.starts_at, s.game.venue ?? null, s.game.quarter_minutes]);
const INFO_CHANGED = "시간·장소 변경";

// 받침 있는 한글로 끝나면 "으로", 아니면 "로"(ㄹ 받침도 "로")
function withTo(word: string): string {
  const code = word.charCodeAt(word.length - 1);
  const jong = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 : 0;
  return `${word}${jong !== 0 && jong !== 8 ? "으로" : "로"}`;
}

export function snapshotDiff(prev: SharedSnapshot, next: SharedSnapshot): SnapshotDiff {
  const lineup = lineupDiff(prev, next);
  if (gameInfo(prev) === gameInfo(next)) return lineup;
  return { text: lineup.text ? `${lineup.text} · ${INFO_CHANGED}` : INFO_CHANGED, changed: lineup.changed };
}

function lineupDiff(prev: SharedSnapshot, next: SharedSnapshot): SnapshotDiff {
  const a = signatures(prev);
  const b = signatures(next);
  const mode = next.game.period_mode;
  const label = (i: number) => periodLabel(mode, i, b.length);
  const diff = b.flatMap((sig, i) => (i < a.length && a[i] === sig ? [] : [i]));
  const changed = diff.map(label);
  // 하프 경기는 개수도 하프로 센다(periods.ts의 periodCount: "4하프", 2개면 "전후반")
  const unit = mode === "half" ? "하프" : "쿼터";

  if (a.length !== b.length) {
    return { text: mode === "half" ? `${withTo(periodCount(mode, b.length))} 변경` : `쿼터 ${b.length}개로 변경`, changed };
  }
  if (diff.length === 0) return { text: "", changed: [] };

  // 내용은 그대로고 자리만 바뀌었는지(같은 쿼터 묶음)
  const sameSet = [...a].sort().join("\n") === [...b].sort().join("\n");
  if (sameSet) {
    const [i, j] = diff;
    if (diff.length === 2 && a[i] === b[j] && a[j] === b[i]) return { text: `${label(i)} ↔ ${label(j)} 순서 변경`, changed };
    return { text: "대진 순서 변경", changed };
  }
  if (diff.length === 1) return { text: `${changed[0]} 배치 변경`, changed };
  return { text: `${diff.length}개 ${unit} 변경`, changed };
}
