"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { createGame } from "@/features/games/actions";
import { canUseHalf, DEFAULT_FORMAT, FORMATS, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { pairingAt, playCounts, recommendPeriods, TIME_DEFAULTS, TIME_RANGE, TIME_STEP } from "@/lib/game/periods";
import { toSeoulIso } from "@/lib/game/datetime";
import type { TeamLabel } from "@/lib/teamColors";

type Props = {
  teamId: string;
  defaultSport: Sport;
  defaultVenue: string;
  // 서버가 정한 기본 날짜(YYYY-MM-DD, 서울 기준 7일 뒤)와 시간
  defaultDate: string;
  defaultTime: string;
};

const ERRORS: Record<string, string> = {
  not_member: "모임 멤버만 경기를 만들 수 있어요.",
  not_authenticated: "로그인이 필요해요. 다시 로그인해주세요.",
  invalid_input: "입력한 내용을 확인해주세요.",
};

const qminDefault = (mode: PeriodMode, sport: Sport) => (mode === "half" ? TIME_DEFAULTS.half.soccer : TIME_DEFAULTS.quarter[sport]);

function Label({ children }: { children: ReactNode }) {
  return <div className="mb-2 mt-[18px] text-xs font-bold text-sub">{children}</div>;
}

function Seg<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-1 rounded-[14px] border border-line bg-card p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`h-11 flex-1 rounded-[10px] text-sm font-bold disabled:opacity-40 ${
            value === o.value ? "bg-card2 text-text shadow-[inset_0_0_0_1px_var(--color-lime)]" : "text-sub"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  label,
  value,
  step,
  min,
  max,
  onChange,
  last,
}: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  last?: boolean;
}) {
  const btn = "flex h-11 w-11 items-center justify-center rounded-[10px] bg-card2 text-lg font-bold disabled:opacity-40";
  return (
    <div className={`flex items-center py-1.5 ${last ? "" : "border-b border-line"}`}>
      <span className="flex-1 text-[15px]">{label}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label={`${label} 줄이기`} disabled={value <= min} className={btn} onClick={() => onChange(Math.max(min, value - step))}>
          −
        </button>
        <b className="min-w-[54px] text-center text-[17px]">{value}분</b>
        <button type="button" aria-label={`${label} 늘리기`} disabled={value >= max} className={btn} onClick={() => onChange(Math.min(max, value + step))}>
          +
        </button>
      </div>
    </div>
  );
}

export function GameSetupForm({ teamId, defaultSport, defaultVenue, defaultDate, defaultTime }: Props) {
  const router = useRouter();
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(defaultTime);
  const [venue, setVenue] = useState(defaultVenue);
  const [sport, setSport] = useState<Sport>(defaultSport);
  const [format, setFormat] = useState(DEFAULT_FORMAT[defaultSport]);
  const [teamCount, setTeamCount] = useState<TeamCount>(2);
  const [periodMode, setPeriodMode] = useState<PeriodMode>("quarter");
  const [qmin, setQmin] = useState<number>(TIME_DEFAULTS.quarter[defaultSport]);
  const [rental, setRental] = useState<number>(TIME_DEFAULTS.rental);
  const [brk, setBrk] = useState<number>(TIME_DEFAULTS.brk);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function changeSport(next: Sport) {
    setSport(next);
    setFormat(DEFAULT_FORMAT[next]);
    setPeriodMode("quarter");
    setQmin(TIME_DEFAULTS.quarter[next]);
  }
  function changeTeamCount(next: TeamCount) {
    setTeamCount(next);
    // 전후반은 2팀 축구에서만 쓴다
    if (periodMode === "half" && !canUseHalf(sport, next)) {
      setPeriodMode("quarter");
      setQmin(qminDefault("quarter", sport));
    }
  }
  function changePeriodMode(next: PeriodMode) {
    setPeriodMode(next);
    setQmin(qminDefault(next, sport));
  }

  const half = canUseHalf(sport, teamCount);
  const reco = recommendPeriods({ teamCount, periodMode, qmin, rental, brk });
  const pairs = Array.from({ length: reco.n }, (_, i) => pairingAt(teamCount, i));
  const counts = playCounts(pairs);
  const labels: TeamLabel[] = teamCount === 3 ? ["A", "B", "C"] : ["A", "B"];
  const unit = periodMode === "half" ? "하프" : "쿼터";
  const recoTitle =
    periodMode === "half"
      ? reco.n === 2
        ? `전반 · 후반 ${qmin}분씩`
        : `${qmin}분 한 번`
      : `${reco.n}쿼터 · ${qmin}분씩`;

  async function submit() {
    if (!date || !time) {
      setError("날짜와 시간을 입력해주세요.");
      return;
    }
    setPending(true);
    setError(null);
    const res = await createGame(teamId, {
      startsAt: toSeoulIso(date, time),
      venue,
      sport,
      periodMode,
      format,
      teamCount,
      qmin,
      rental,
      brk,
    });
    if (res.ok) {
      router.push(`/t/${teamId}/g/${res.data.gameId}/attend`);
      return;
    }
    setPending(false);
    setError(ERRORS[res.reason] ?? "경기를 만들지 못했어요. 잠시 후 다시 시도해주세요.");
  }

  const input =
    "min-h-[46px] w-full rounded-[14px] border border-line bg-card px-3.5 py-3 text-base text-text outline-none [color-scheme:dark]";

  return (
    <>
      <div className="flex-1 px-[18px] pb-[130px] pt-1">
        <Label>날짜 · 장소</Label>
        <div className="flex gap-2">
          <input type="date" aria-label="날짜" value={date} onChange={(e) => setDate(e.target.value)} className={`${input} flex-[3]`} />
          <input type="time" aria-label="시간" value={time} onChange={(e) => setTime(e.target.value)} className={`${input} flex-[2]`} />
        </div>
        <input
          aria-label="장소"
          value={venue}
          onChange={(e) => setVenue(e.target.value)}
          placeholder={sport === "futsal" ? "상암 풋살장 B구장" : "난지 천연잔디 축구장"}
          maxLength={60}
          autoComplete="off"
          className={`${input} mt-2`}
        />

        <Label>종목</Label>
        <Seg
          value={sport}
          onChange={changeSport}
          options={[
            { value: "futsal", label: "풋살" },
            { value: "soccer", label: "축구" },
          ]}
        />

        <Label>경기 인원</Label>
        <Seg value={format} onChange={setFormat} options={FORMATS[sport].map((f) => ({ value: f, label: `${f}대${f}` }))} />

        <Label>팀 수</Label>
        <Seg
          value={teamCount}
          onChange={changeTeamCount}
          options={[
            { value: 2 as TeamCount, label: "2팀" },
            { value: 3 as TeamCount, label: "3팀 · 한 팀 휴식" },
          ]}
        />

        {sport === "soccer" && (
          <>
            <Label>진행 방식</Label>
            <Seg
              value={periodMode}
              onChange={changePeriodMode}
              options={[
                { value: "quarter", label: "쿼터" },
                { value: "half", label: "전반 / 후반", disabled: !half },
              ]}
            />
            {teamCount === 3 && <p className="mt-1.5 text-xs text-sub">세 팀은 번갈아 쉬어야 해서 쿼터로 진행해요.</p>}
          </>
        )}

        <Label>시간</Label>
        <div className="rounded-[18px] border border-line bg-card px-3.5 py-1.5">
          <Stepper label={`${unit}당`} value={qmin} step={TIME_STEP.quarter} {...TIME_RANGE.quarter} onChange={setQmin} />
          <Stepper label="대관 시간" value={rental} step={TIME_STEP.rental} {...TIME_RANGE.rental} onChange={setRental} />
          <Stepper label="휴식·정리" value={brk} step={TIME_STEP.brk} {...TIME_RANGE.brk} onChange={setBrk} last />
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
          {reco.uneven && (
            <div className="mt-1.5 text-xs font-bold text-warn">⚠ 한 사이클(3쿼터)이 안 들어가서 팀별 출전 횟수가 달라요</div>
          )}
        </div>

        {error && (
          <p role="alert" className="mt-4 text-[13px] font-bold text-danger">
            {error}
          </p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        <Button variant="primary" disabled={pending} onClick={submit}>
          참석자 고르기
        </Button>
      </div>
    </>
  );
}
