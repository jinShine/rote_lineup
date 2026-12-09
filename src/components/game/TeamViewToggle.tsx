"use client";

import { TeamBadge } from "@/components/ui/TeamBadge";
import type { TeamLabel } from "@/lib/teamColors";

type Props = {
  home: TeamLabel;
  away: TeamLabel;
  value: "all" | TeamLabel;
  onChange: (v: "all" | TeamLabel) => void;
};

// 9인 이상 경기의 보기 선택(A팀만 / B팀만 / 전체). 편집 화면과 보기 링크가 함께 쓴다
export function TeamViewToggle({ home, away, value, onChange }: Props) {
  return (
    <div role="group" aria-label="보기" className="mb-2 flex gap-1 rounded-[14px] border border-line bg-card p-[3px]">
      {([home, away, "all"] as const).map((k) => {
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(k)}
            className={`flex h-11 flex-1 items-center justify-center gap-1 rounded-[10px] text-xs font-bold ${
              on ? "bg-card2 text-text shadow-[inset_0_0_0_1.5px_var(--color-lime)]" : "text-sub"
            }`}
          >
            {k !== "all" && <TeamBadge label={k} />}
            {k === "all" ? "전체" : `${k}팀만`}
          </button>
        );
      })}
    </div>
  );
}
