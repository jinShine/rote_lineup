"use client";

import { reasonCopy } from "@/lib/reason-copy";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { createGame, updateGameSettings } from "@/features/games/actions";
import { canUseHalf, DEFAULT_FORMAT, FORMATS, type PeriodMode, type Sport, type TeamCount } from "@/lib/game/formats";
import { pairingAt, playCounts, recommendPeriods, TIME_DEFAULTS, TIME_RANGE, TIME_STEP } from "@/lib/game/periods";
import { toSeoulIso } from "@/lib/game/datetime";
import { useServerRev } from "@/lib/game/useServerRev";
import type { TeamLabel } from "@/lib/teamColors";

// 수정 모드(경기 설정 화면)에서 넘기는 저장된 값. 종목·장소·날짜·시간은 default* 로 넘긴다
export type GameSetupEdit = {
  gameId: string;
  format: number;
  teamCount: TeamCount;
  periodMode: PeriodMode;
  qmin: number;
  rental: number;
  brk: number;
  // 추첨이 끝났으면 종목·팀 수를 바꿀 수 없다
  drawn: boolean;
  // 지금 쿼터 대진(order_index 순)
  pairs: [TeamLabel, TeamLabel][];
  // 저장 뒤 돌아갈 곳(추첨 뒤면 라인업, 아니면 참석자)
  returnHref: string;
  // 서버 리비전(games.draft_rev). 바뀌면 입력을 저장된 값으로 다시 맞춘다
  draftRev: number;
};

// 다음 경기 만들기(§9.9)에서 넘기는 지난 경기 설정. 종목·장소·날짜·시간은 default* 로 넘긴다
export type GameSetupPrefill = {
  fromGameId: string;
  format: number;
  teamCount: TeamCount;
  periodMode: PeriodMode;
  qmin: number;
  rental: number;
  brk: number;
};

type Props = {
  teamId: string;
  defaultSport: Sport;
  defaultVenue: string;
  // 서버가 정한 기본 날짜(YYYY-MM-DD, 서울 기준 7일 뒤)와 시간
  defaultDate: string;
  defaultTime: string;
  edit?: GameSetupEdit;
  prefill?: GameSetupPrefill;
};

const qminDefault = (mode: PeriodMode, sport: Sport) => (mode === "half" ? TIME_DEFAULTS.half.soccer : TIME_DEFAULTS.quarter[sport]);

function Label({ children }: { children: ReactNode }) {
  return <div className="mb-2 mt-[18px] text-xs font-bold text-sub">{children}</div>;
}

function Seg<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex gap-1 rounded-[14px] border border-line bg-card p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled || o.disabled}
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

export function GameSetupForm({ teamId, defaultSport, defaultVenue, defaultDate, defaultTime, edit, prefill }: Props) {
  const router = useRouter();
  const toast = useToast();
  // 처음 값: 수정 모드면 저장된 값, 다음 경기면 지난 경기 값, 아니면 기본값
  const saved = edit ?? prefill;
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(defaultTime);
  const [venue, setVenue] = useState(defaultVenue);
  const [sport, setSport] = useState<Sport>(defaultSport);
  const [format, setFormat] = useState(saved?.format ?? DEFAULT_FORMAT[defaultSport]);
  const [teamCount, setTeamCount] = useState<TeamCount>(saved?.teamCount ?? 2);
  const [periodMode, setPeriodMode] = useState<PeriodMode>(saved?.periodMode ?? "quarter");
  const [qmin, setQmin] = useState<number>(saved?.qmin ?? TIME_DEFAULTS.quarter[defaultSport]);
  const [rental, setRental] = useState<number>(saved?.rental ?? TIME_DEFAULTS.rental);
  const [brk, setBrk] = useState<number>(saved?.brk ?? TIME_DEFAULTS.brk);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 제출에 성공해 다른 화면으로 떠났다는 표시. 화면이 숨겨질 때 상태를 되돌린다
  const submitted = useRef(false);

  // 입력을 지금 props(서버 값, 새 경기면 기본값)로 되돌린다
  function resetFields() {
    setDate(defaultDate);
    setTime(defaultTime);
    setVenue(defaultVenue);
    setSport(defaultSport);
    setFormat(saved?.format ?? DEFAULT_FORMAT[defaultSport]);
    setTeamCount(saved?.teamCount ?? 2);
    setPeriodMode(saved?.periodMode ?? "quarter");
    setQmin(saved?.qmin ?? TIME_DEFAULTS.quarter[defaultSport]);
    setRental(saved?.rental ?? TIME_DEFAULTS.rental);
    setBrk(saved?.brk ?? TIME_DEFAULTS.brk);
    setError(null);
  }

  // 경기 설정 화면은 Cache Components가 <Activity>로 보존한다. 저장된 값이 바뀌면(다른 사람의 수정 포함) 다시 맞춘다
  useServerRev(edit?.draftRev ?? 0, resetFields);

  // 지난 경기 설정을 가져왔다고 한 번만 알린다(Activity로 숨겨졌다 다시 보여도 다시 알리지 않는다)
  const prefillToasted = useRef(false);
  const toastPrefill = useEffectEvent(() => {
    if (!prefill || prefillToasted.current) return;
    prefillToasted.current = true;
    toast("지난 경기 설정을 그대로 가져왔어요");
  });
  useEffect(() => toastPrefill(), []);

  // 제출 뒤 이동하면 이 화면은 숨겨진 채 남는다. 숨겨질 때 [저장]/[참석자 고르기]를 다시 쓸 수 있게 하고,
  // 새 경기 폼은 기본값으로 되돌린다(다시 들어왔을 때 이전 경기 입력이 남지 않게).
  // 누른 직후가 아니라 숨겨질 때 되돌려야 이동하는 동안 두 번 제출되지 않는다
  const resetAfterSubmit = useEffectEvent(() => {
    if (!submitted.current) return;
    submitted.current = false;
    setPending(false);
    if (!edit) resetFields();
  });
  useLayoutEffect(() => () => resetAfterSubmit(), []);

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
  // 수정 모드에서는 지금 쿼터를 그대로 둔다(스펙 §9.4). 추첨 전 팀 수를 바꾸면 저장 시 추천 대진으로 새로 만든다
  const keepCurrent = edit !== undefined && teamCount === edit.teamCount;
  const pairs = keepCurrent ? edit.pairs : Array.from({ length: reco.n }, (_, i) => pairingAt(teamCount, i));
  const counts = playCounts(pairs);
  const labels: TeamLabel[] = teamCount === 3 ? ["A", "B", "C"] : ["A", "B"];
  const unit = periodMode === "half" ? "하프" : "쿼터";
  const used = pairs.length * qmin;
  // 수정 모드는 진행 방식과 상관없이 "지금 N{단위} · 추천 M{단위}" 한 가지 규칙으로 보여준다
  const recoTitle = edit
    ? `지금 ${pairs.length}${unit} · 추천 ${reco.n}${unit}`
    : periodMode === "half"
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
    const input = { startsAt: toSeoulIso(date, time), venue, sport, periodMode, format, teamCount, qmin, rental, brk };
    if (edit) {
      const res = await updateGameSettings(edit.gameId, input);
      if (res.ok) {
        toast("설정을 저장했어요");
        submitted.current = true;
        router.push(edit.returnHref);
        return;
      }
      setPending(false);
      setError(reasonCopy(res.reason, { scope: "settings", fallback: "저장하지 못했어요. 잠시 후 다시 시도해주세요." }));
      return;
    }
    const res = await createGame(teamId, input);
    if (res.ok) {
      submitted.current = true;
      // from=new: 참석자 화면의 [뒤로]가 만들기 화면(중복 생성)이 아니라 방금 만든 경기 설정으로 간다.
      // prev: 다음 경기면 참석자 화면이 지난 경기 참석자를 미리 골라 둔다
      const prev = prefill ? `&prev=${prefill.fromGameId}` : "";
      router.push(`/t/${teamId}/g/${res.data.gameId}/attend?from=new${prev}`);
      return;
    }
    setPending(false);
    setError(reasonCopy(res.reason, { scope: "settings", fallback: "경기를 만들지 못했어요. 잠시 후 다시 시도해주세요." }));
  }

  const locked = edit?.drawn ?? false;
  // 저장하지 않은 수정이 있는지(수정 모드). 다른 화면으로 가면 입력이 말없이 사라지므로 [🎲 팀 다시 추첨]을 막는다
  const dirty =
    !!edit &&
    (date !== defaultDate ||
      time !== defaultTime ||
      venue !== defaultVenue ||
      sport !== defaultSport ||
      format !== edit.format ||
      teamCount !== edit.teamCount ||
      periodMode !== edit.periodMode ||
      qmin !== edit.qmin ||
      rental !== edit.rental ||
      brk !== edit.brk);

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
          disabled={locked}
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
          disabled={locked}
          options={[
            { value: 2 as TeamCount, label: "2팀" },
            { value: 3 as TeamCount, label: "3팀 · 한 팀 휴식" },
          ]}
        />
        {locked && <p className="mt-1.5 text-xs text-sub">종목과 팀 수는 다시 추첨하면 바꿀 수 있어요</p>}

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
            실제 쓸 수 있는 시간 {reco.avail}분 중 {edit ? used : reco.n * qmin}분 사용
          </div>
          {edit && used > reco.avail && (
            <div className="mt-1.5 text-xs font-bold text-warn">⚠ 쓸 수 있는 시간보다 {used - reco.avail}분 길어요</div>
          )}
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

        {edit && locked && (
          <>
            <Label>팀 추첨</Label>
            {/* 추첨 화면의 확정된 팀과 [다시 추첨]·확인 시트로 간다. 추첨 화면 [뒤로]는 여기로 돌아온다 */}
            {dirty ? (
              <Button variant="secondary" disabled>
                🎲 팀 다시 추첨
              </Button>
            ) : (
              <Link
                href={`/t/${teamId}/g/${edit.gameId}/draw?from=settings`}
                className="flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl border border-line bg-card2 text-base font-extrabold transition-transform active:scale-[0.98]"
              >
                🎲 팀 다시 추첨
              </Link>
            )}
            <p className="mt-1.5 break-keep text-xs text-sub">
              {dirty ? "저장한 뒤 다시 추첨할 수 있어요" : "지금 참석자로 팀을 다시 나눠요. 라인업 배치는 새로 만들어져요"}
            </p>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 text-[13px] font-bold text-danger">
            {error}
          </p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        <Button variant="primary" disabled={pending} onClick={submit}>
          {edit ? "저장" : "참석자 고르기"}
        </Button>
      </div>
    </>
  );
}
