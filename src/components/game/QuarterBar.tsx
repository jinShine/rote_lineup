"use client";

import { useEffect, useRef, useState } from "react";
import { TeamBadge } from "@/components/ui/TeamBadge";
import type { PeriodMode } from "@/lib/game/formats";
import { periodLabel } from "@/lib/game/periods";
import type { TeamLabel } from "@/lib/teamColors";

// 칩을 스크롤해 보일 때 바 가장자리와 띄우는 거리(px, 바의 좌우 여백과 같다)
const EDGE = 18;

export type QuarterMatch = { id: string; home: TeamLabel; away: TeamLabel };

type Props = {
  matches: QuarterMatch[];
  current: number;
  periodMode: PeriodMode;
  onSelect: (index: number) => void;
  // 없으면 [＋ 추가] 칩을 그리지 않는다(보기 화면)
  onAdd?: () => void;
  adding?: boolean;
  // 방금 게시로 바뀐 쿼터(보기 화면). 칩에 "새로" 글자 배지를 붙인다(색만으로 알리지 않는다)
  fresh?: number[];
};

// 쿼터 칩 줄(프로토타입 v3 qbar). 가로로 스크롤되고, 선택된 칩은 색 반전 + 아래 막대로 구분한다
export function QuarterBar({ matches, current, periodMode, onSelect, onAdd, adding, fresh }: Props) {
  const navRef = useRef<HTMLElement>(null);
  const curRef = useRef<HTMLButtonElement>(null);
  // 오른쪽에 가려진 칩이 있으면 끝을 흐리게 해서 더 있다는 것을 알린다
  const [more, setMore] = useState(false);

  const measure = () => {
    const nav = navRef.current;
    if (nav) setMore(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1);
  };

  // 선택된 칩(새로 추가된 칩 포함)이 보이도록 바만 가로로 스크롤한다.
  // scrollIntoView는 페이지까지 세로로 움직일 수 있어 쓰지 않는다
  useEffect(() => {
    const nav = navRef.current;
    const chip = curRef.current;
    if (nav && chip) {
      const left = chip.offsetLeft - EDGE;
      const right = chip.offsetLeft + chip.offsetWidth + EDGE;
      if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left);
      else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth;
    }
    measure();
  }, [current, matches.length]);

  // 화면 폭이 바뀌면 다시 잰다
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    // 위 여백을 1.5 당기고 안쪽에서 2를 둔다: 칩 위로 걸치는 "새로" 배지가 가로 스크롤 영역에 잘리지 않게(높이는 그대로)
    <div className="relative -mx-[18px] -mt-1.5">
      <nav
        ref={navRef}
        onScroll={measure}
        aria-label={periodMode === "half" ? "경기 목록" : "쿼터 목록"}
        // 칩의 offsetLeft를 이 바 기준으로 재려고 relative
        className="relative overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex w-max gap-1.5 px-[18px] pb-2.5 pt-2">
          {matches.map((m, i) => {
            const on = i === current;
            const isNew = fresh?.includes(i) ?? false;
            return (
              <button
                key={m.id}
                ref={on ? curRef : undefined}
                type="button"
                aria-current={on ? "true" : undefined}
                onClick={() => onSelect(i)}
                className={`relative min-h-11 min-w-[58px] flex-none rounded-xl border px-2.5 pb-[7px] pt-[7px] text-center text-xs font-extrabold ${
                  on ? "border-text bg-text text-bg" : isNew ? "border-lime bg-card text-text" : "border-line bg-card text-sub"
                }`}
              >
                {periodLabel(periodMode, i, matches.length)}
                {isNew && (
                  // 칩 오른쪽 위 테두리에 걸친다(위 여백 pt-2 안)
                  <span className="absolute -right-1 -top-2 rounded-full bg-lime px-1.5 text-[10px] font-black leading-[15px] text-bg">
                    새로
                  </span>
                )}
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
      {more && (
        <div
          aria-hidden="true"
          data-testid="qbar-more"
          className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-bg to-transparent"
        />
      )}
    </div>
  );
}
