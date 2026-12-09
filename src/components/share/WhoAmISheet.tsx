"use client";

import { Sheet } from "@/components/ui/Sheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import type { SharedSnapshot } from "@/lib/game/snapshot";

type Props = {
  attendees: SharedSnapshot["attendees"];
  // 지금 고른 이름(없으면 null)
  current: string | null;
  onPick: (name: string) => void;
  onClose: () => void;
};

// "나는 누구예요?" 시트. 자기 팀을 모를 수 있으니 팀과 상관없이 이름순으로 보여준다(팀 배지는 함께)
export function WhoAmISheet({ attendees, current, onPick, onClose }: Props) {
  const list = [...attendees].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return (
    <Sheet open onClose={onClose} title="나는 누구예요?">
      <ul className="mt-3 grid grid-cols-2 gap-2">
        {list.map((a) => {
          const on = a.name === current;
          return (
            <li key={a.key} className="min-w-0">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onPick(a.name)}
                className={`flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl px-3 text-left text-[15px] font-bold ${
                  on ? "border-[3px] border-lime bg-lime-dim" : "border border-line bg-card2"
                }`}
              >
                <TeamBadge label={a.side} />
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                {on && (
                  <span aria-hidden="true" className="text-sm font-black text-lime">
                    ✓
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
