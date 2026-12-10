"use client";

import type { ReactNode } from "react";
import { FieldLabel, Seg, Stepper } from "@/components/game/SetupControls";
import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { canUseHalf, FORMATS, type TeamCount } from "@/lib/game/formats";
import { pairingAt, playCounts, recommendPeriods, TIME_RANGE, TIME_STEP } from "@/lib/game/periods";
import { setPeriodMode, setSport, setTeamCount, type DraftSetup } from "@/lib/try/draft";
import type { TeamLabel } from "@/lib/teamColors";

type Props = { setup: DraftSetup; onChange: (s: DraftSetup) => void; onNext: () => void };

// 짜보기 1단계: 경기 설정(날짜·장소 없이). 기본값·범위·추천은 새 경기 화면과 같다
export function TrySetup({ setup, onChange, onNext }: Props) {
  const { sport, format, teamCount, periodMode, qmin, rental, brk } = setup;
  const reco = recommendPeriods(setup);
  const pairs = Array.from({ length: reco.n }, (_, i) => pairingAt(teamCount, i));
  const counts = playCounts(pairs);
  const labels: TeamLabel[] = teamCount === 3 ? ["A", "B", "C"] : ["A", "B"];
  const unit = periodMode === "half" ? "하프" : "쿼터";
  // GameSetupForm 새 경기 규칙과 같은 요약
  const recoTitle =
    periodMode === "half" ? (reco.n === 2 ? `전반 · 후반 ${qmin}분씩` : `${qmin}분 한 번`) : `${reco.n}쿼터 · ${qmin}분씩`;

  return (
    <>
      <FieldLabel>종목</FieldLabel>
      <Seg
        value={sport}
        onChange={(v) => onChange(setSport(setup, v))}
        options={[
          { value: "futsal", label: "풋살" },
          { value: "soccer", label: "축구" },
        ]}
      />

      <FieldLabel>경기 인원</FieldLabel>
      <Seg value={format} onChange={(v) => onChange({ ...setup, format: v })} options={FORMATS[sport].map((f) => ({ value: f, label: `${f}대${f}` }))} />

      <FieldLabel>팀 수</FieldLabel>
      <Seg
        value={teamCount}
        onChange={(v) => onChange(setTeamCount(setup, v))}
        options={[
          { value: 2 as TeamCount, label: "2팀" },
          { value: 3 as TeamCount, label: "3팀 · 한 팀 휴식" },
        ]}
      />

      {canUseHalf(sport, teamCount) && (
        <>
          <FieldLabel>진행 방식</FieldLabel>
          <Seg
            value={periodMode}
            onChange={(v) => onChange(setPeriodMode(setup, v))}
            options={[
              { value: "quarter", label: "쿼터" },
              { value: "half", label: "전반 / 후반" },
            ]}
          />
        </>
      )}

      <FieldLabel>시간</FieldLabel>
      <div className="rounded-[18px] border border-line bg-card px-3.5 py-1.5">
        <Stepper label={`${unit}당`} value={qmin} step={TIME_STEP.quarter} {...TIME_RANGE.quarter} onChange={(v) => onChange({ ...setup, qmin: v })} />
        <Stepper label="대관 시간" value={rental} step={TIME_STEP.rental} {...TIME_RANGE.rental} onChange={(v) => onChange({ ...setup, rental: v })} />
        <Stepper label="휴식·정리" value={brk} step={TIME_STEP.brk} {...TIME_RANGE.brk} onChange={(v) => onChange({ ...setup, brk: v })} last />
      </div>

      <div className="mt-3.5 rounded-2xl border border-lime/30 bg-gradient-to-br from-lime/[0.12] to-lime/[0.03] p-3.5">
        <div className="text-[11px] font-extrabold tracking-[0.4px] text-lime">추천</div>
        <div className="mb-0.5 mt-1 text-xl font-extrabold">{recoTitle}</div>
        <div className="text-[13px] text-sub">
          실제 쓸 수 있는 시간 {reco.avail}분 중 {reco.n * qmin}분 사용
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[13px]">
          <span>팀별 출전</span>
          {labels.map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <TeamBadge label={k} />
              <span>{counts[k]}번</span>
            </span>
          ))}
        </div>
        {reco.uneven && <div className="mt-1.5 text-xs font-bold text-warn">⚠ 한 사이클(3쿼터)이 안 들어가서 팀별 출전 횟수가 달라요</div>}
      </div>

      <BottomBar>
        <Button variant="primary" onClick={onNext}>
          다음
        </Button>
      </BottomBar>
    </>
  );
}

// 화면 아래 고정 CTA 줄(다른 화면과 같은 모양)
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-[430px] gap-2 bg-[linear-gradient(to_bottom,transparent,var(--color-bg)_22px)] px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-6">
      {children}
    </div>
  );
}
