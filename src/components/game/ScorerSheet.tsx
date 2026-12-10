"use client";

import { Sheet } from "@/components/ui/Sheet";
import type { TeamLabel } from "@/lib/teamColors";

type Player = { id: string; name: string };

type Props = {
  team: TeamLabel;
  // 그 쿼터에 뛰는 선수 · 벤치 선수(제외자는 부르는 쪽이 뺀다)
  field: Player[];
  bench: Player[];
  // null: 득점자 모름
  onPick: (scorer: Player | null) => void;
  onClose: () => void;
};

const CELL = "flex min-h-[52px] flex-col items-center justify-center rounded-xl bg-card2 px-1.5 py-2 text-[14px] font-bold break-keep active:scale-[0.98]";

// 득점자 고르기(프로토타입 v3 scorerSheet). 필드 선수 → 벤치 선수 → [모름] 순서로 한 번 눌러 기록한다
export function ScorerSheet({ team, field, bench, onPick, onClose }: Props) {
  return (
    <Sheet open onClose={onClose} title={`${team}팀 골 · 누가 넣었나요?`}>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {field.map((p) => (
          <button key={p.id} type="button" className={CELL} onClick={() => onPick(p)}>
            {p.name}
          </button>
        ))}
        {bench.map((p) => (
          <button key={p.id} type="button" className={CELL} onClick={() => onPick(p)}>
            {p.name}
            {/* 색이 아니라 글자로 벤치임을 알린다 */}
            <small className="mt-0.5 block text-[10px] font-semibold text-sub">벤치</small>
          </button>
        ))}
        <button type="button" className={`${CELL} text-sub`} onClick={() => onPick(null)}>
          모름
        </button>
      </div>
    </Sheet>
  );
}
