"use client";

import { useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { POSITIONS } from "@/features/roster/positions";
import type { PeriodMode, Sport } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";

export type SheetPlayer = { attendeeId: string; name: string; label: TeamLabel; role: "field" | "bench"; pos: string | null };

type Props = {
  // null이면 닫힘
  player: SheetPlayer | null;
  // 같은 팀 다른 선수(그 쿼터 기준 role)
  teammates: SheetPlayer[];
  periodText: string;
  periodMode: PeriodMode;
  sport: Sport;
  onClose: () => void;
  onSwap: (otherId: string) => void;
  onPos: (pos: string) => void;
  // 추첨 뒤 이번 경기에서 제외(스펙 §9.2). 확인 시트는 부르는 쪽이 연다. 없으면(짜보기) 메뉴에 두지 않는다
  onExclude?: () => void;
};

// 선수 탭 → 메뉴(선수 교체 / 이 쿼터 포지션 변경 / 이번 경기에서 제외) → 교체 대상 또는 포지션 고르기.
// 열릴 때마다 메뉴부터 보이도록 선수별로 다시 마운트한다. 단계마다 Sheet를 새로 열어 첫 버튼으로 포커스를 옮긴다
export function PlayerActionSheet(props: Props) {
  return <Inner key={props.player?.attendeeId ?? "none"} {...props} />;
}

function Inner({ player, teammates, periodText, periodMode, sport, onClose, onSwap, onPos, onExclude }: Props) {
  const [step, setStep] = useState<"menu" | "swap" | "pos">("menu");
  if (!player) return <Sheet open={false} onClose={onClose} title="" />;

  const unit = periodMode === "half" ? "하프" : "쿼터";

  if (step === "swap") {
    return (
      <Sheet key="swap" open onClose={onClose} title={`${player.name} ↔ 누구와 바꿀까요?`}>
        <p className="text-[13px] text-sub">{periodText} 자리만 바뀌어요</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {teammates.map((t) => (
            <button
              key={t.attendeeId}
              type="button"
              onClick={() => onSwap(t.attendeeId)}
              className="min-h-11 rounded-xl bg-card2 px-1.5 py-3 text-center text-[13px] font-bold"
            >
              <span className="block truncate">{t.name}</span>
              {t.role === "bench" ? (
                <small className="mt-0.5 block text-[10px] font-semibold text-sub">벤치</small>
              ) : (
                t.pos && <small className="mt-0.5 block text-[10px] font-semibold text-sub">{t.pos}</small>
              )}
            </button>
          ))}
        </div>
      </Sheet>
    );
  }

  if (step === "pos") {
    return (
      <Sheet key="pos" open onClose={onClose} title={`${player.name} · ${periodText} 포지션`}>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {POSITIONS[sport].map((p) => {
            const on = p === player.pos;
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                onClick={() => onPos(p)}
                className={`min-h-11 rounded-xl px-1.5 py-3 text-center text-[13px] font-bold ${
                  on ? "bg-lime text-bg" : "bg-card2"
                }`}
              >
                {on && <span aria-hidden="true">✓ </span>}
                {p}
              </button>
            );
          })}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet key="menu" open onClose={onClose} title={player.name}>
      <div className="flex items-center gap-1.5 text-[13px] text-sub">
        <TeamBadge label={player.label} />
        {player.label}팀 · {periodText}
        {player.role === "bench" && " · 벤치"}
      </div>
      <Option icon="⇄" title="선수 교체" desc="같은 팀 선수나 벤치와 자리를 바꿔요" onClick={() => setStep("swap")} />
      {/* 벤치 선수는 경기장에 없으니 포지션을 바꿀 일이 없다 */}
      {player.role === "field" && (
        <Option icon="◎" title={`이 ${unit} 포지션 변경`} desc="프로필의 주 포지션은 그대로예요" onClick={() => setStep("pos")} />
      )}
      {onExclude && <Option icon="⊘" title="이번 경기에서 제외" desc="기록은 남아요" onClick={onExclude} />}
    </Sheet>
  );
}

function Option({ icon, title, desc, onClick }: { icon: string; title: string; desc: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-2 flex w-full items-center gap-3 rounded-[14px] bg-card2 p-3.5 text-left text-[15px] font-bold"
    >
      <span aria-hidden="true" className="flex h-9 w-9 flex-none items-center justify-center rounded-[10px] bg-bg text-base">
        {icon}
      </span>
      <span>
        {title}
        <small className="mt-0.5 block text-xs font-medium text-sub">{desc}</small>
      </span>
    </button>
  );
}
