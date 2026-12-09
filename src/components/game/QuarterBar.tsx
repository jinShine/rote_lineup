"use client";

import { useEffect, useRef } from "react";
import { TeamBadge } from "@/components/ui/TeamBadge";
import type { PeriodMode } from "@/lib/game/formats";
import { periodLabel } from "@/lib/game/periods";
import type { TeamLabel } from "@/lib/teamColors";

export type QuarterMatch = { id: string; home: TeamLabel; away: TeamLabel };

type Props = {
  matches: QuarterMatch[];
  current: number;
  periodMode: PeriodMode;
  onSelect: (index: number) => void;
  // 없으면 [＋ 추가] 칩을 그리지 않는다(보기 화면)
  onAdd?: () => void;
  adding?: boolean;
};

// 쿼터 칩 줄(프로토타입 v3 qbar). 가로로 스크롤되고, 선택된 칩은 색 반전 + 아래 막대로 구분한다
export function QuarterBar({ matches, current, periodMode, onSelect, onAdd, adding }: Props) {
  const curRef = useRef<HTMLButtonElement>(null);

  // 선택된 칩(새로 추가된 칩 포함)이 보이도록 스크롤한다
  useEffect(() => {
    curRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [current, matches.length]);

  return (
    <nav aria-label={periodMode === "half" ? "경기 목록" : "쿼터 목록"} className="-mx-[18px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max gap-1.5 px-[18px] pb-2.5 pt-0.5">
        {matches.map((m, i) => {
          const on = i === current;
          return (
            <button
              key={m.id}
              ref={on ? curRef : undefined}
              type="button"
              aria-current={on ? "true" : undefined}
              onClick={() => onSelect(i)}
              className={`relative min-h-11 min-w-[58px] flex-none rounded-xl border px-2.5 pb-[7px] pt-[7px] text-center text-xs font-extrabold ${
                on ? "border-text bg-text text-bg" : "border-line bg-card text-sub"
              }`}
            >
              {periodLabel(periodMode, i, matches.length)}
              <span className="mt-1 flex justify-center gap-[3px] [&>span]:h-[15px] [&>span]:min-w-[15px] [&>span]:rounded-[4px] [&>span]:px-0.5 [&>span]:text-[9px]">
                <TeamBadge label={m.home} />
                <TeamBadge label={m.away} />
              </span>
              {/* 색이 아닌 표시: 선택된 칩 아래 막대 */}
              {on && <span aria-hidden="true" className="absolute inset-x-3 -bottom-[5px] h-[3px] rounded-full bg-lime" />}
            </button>
          );
        })}
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            disabled={adding}
            aria-label={periodMode === "half" ? "＋ 경기 추가" : "＋ 쿼터 추가"}
            className="min-h-11 min-w-[58px] flex-none rounded-xl border border-dashed border-lime/40 bg-card px-2.5 py-[7px] text-center text-xs font-extrabold text-lime"
          >
            ＋<small className="mt-1 block text-[11px] text-lime">추가</small>
          </button>
        )}
      </div>
    </nav>
  );
}
