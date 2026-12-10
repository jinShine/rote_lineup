"use client";

import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { drawDraft, type Draft } from "@/lib/try/draft";
import type { TeamLabel } from "@/lib/teamColors";
import { BottomBar } from "./BottomBar";

type Props = {
  draft: Draft;
  onChange: (d: Draft) => void;
  // 짜 둔 배치를 지우는 변경(부르는 쪽이 확인을 받는다)
  onRedraw: (d: Draft) => void;
};

// 짜보기 3단계: 추첨 결과(추첨 화면 결과 카드와 같은 모양, 사다리 애니메이션 없음)
export function TryDraw({ draft, onChange, onRedraw }: Props) {
  const teams = draft.teams;
  if (!teams) return null;
  const labels: TeamLabel[] = draft.setup.teamCount === 3 ? ["A", "B", "C"] : ["A", "B"];
  const nameOf = new Map(draft.players.map((p) => [p.key, p.name]));

  return (
    <>
      <div className="mt-[18px] grid gap-2.5">
        {labels.map((label) => {
          const ids = teams[label];
          const benchN = ids.length - draft.setup.format;
          return (
            <section key={label} role="group" aria-label={`${label}팀`} className="rounded-2xl border border-line bg-card p-3">
              <div className="mb-1 flex items-center gap-2 font-extrabold">
                <TeamBadge label={label} size="lg" />
                <span aria-hidden="true">{label}팀</span>
                <span className="flex-1" />
                <span className="text-[13px] font-semibold text-sub">{ids.length}명</span>
              </div>
              {benchN > 0 && <p className="mb-0.5 text-xs text-sub">벤치 {benchN}명 · 쿼터마다 돌아가며 쉬어요</p>}
              <ul className="-mx-[3px] -mb-1 flex flex-wrap">
                {ids.map((id) => (
                  <li key={id} className="px-[3px] py-1">
                    <span className="flex h-9 items-center rounded-[10px] bg-card2 px-2.5 text-[13px]">{nameOf.get(id) ?? ""}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <BottomBar>
        <Button variant="secondary" className="w-2/5! shrink-0" onClick={() => onRedraw(drawDraft(draft))}>
          ↻ 다시 추첨
        </Button>
        <Button variant="primary" onClick={() => onChange({ ...draft, step: "lineup" })}>
          라인업 짜기
        </Button>
      </BottomBar>
    </>
  );
}
