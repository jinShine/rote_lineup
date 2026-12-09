"use client";

import { reasonCopy } from "@/lib/reason-copy";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Header } from "@/components/ui/Header";
import { Sheet } from "@/components/ui/Sheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { Pitch, type PitchToken } from "@/components/game/Pitch";
import { ExcludeSheet } from "@/components/game/ExcludeSheet";
import { MatchOrderSheet } from "@/components/game/MatchOrderSheet";
import { PlayerActionSheet, type SheetPlayer } from "@/components/game/PlayerActionSheet";
import { PublishBar } from "@/components/game/PublishBar";
import { QuarterBar, type QuarterMatch } from "@/components/game/QuarterBar";
import { SaveBadge, type SaveState } from "@/components/game/SaveBadge";
import { SettingsLink } from "@/components/game/SettingsLink";
import { TeamViewToggle } from "@/components/game/TeamViewToggle";
import { addMatch, copyPrevious, deleteMatch, excludeAttendee, publishGame, reorderMatches, saveSlots } from "@/features/games/actions";
import { applyExclusion, excludeRows, type ExcludeFill } from "@/lib/game/exclude";
import { isBigFormat, type PeriodMode, type Sport } from "@/lib/game/formats";
import { dismissLineupHint, useLineupHintDismissed } from "@/lib/game/lineupHint";
import { periodLabel, withObject } from "@/lib/game/periods";
import { swapSlots, type Slot } from "@/lib/game/placements";
import { useServerRev } from "@/lib/game/useServerRev";
import { isStale, REAPPLY, staleCopy, useLineupVersions, type Stale } from "@/lib/game/lineupVersions";
import type { TeamLabel } from "@/lib/teamColors";

type Props = {
  gameId: string;
  sport: Sport;
  periodMode: PeriodMode;
  format: number;
  // 쿼터(전후반이면 하프) 길이(분)
  minutes: number;
  // 팀 라벨·팀 안 순서(side_order)로 정렬된 참석자
  attendees: { id: string; name: string; label: TeamLabel }[];
  matches: QuarterMatch[];
  slots: Record<string, Slot[]>;
  // 서버 리비전(games.draft_rev). 바뀌면 쿼터·배치를 서버 값으로 다시 맞춘다
  draftRev: number;
  // 낙관적 잠금 version(§9.10): 경기(games.version)와 쿼터별(matches.version)
  gameVersion: number;
  matchVersions: Record<string, number>;
  publishedRev: number;
  everPublished: boolean;
  backHref: string;
  settingsHref: string;
  // 게시 뒤 가는 공유 화면
  shareHref: string;
};

// 저장할 행 묶음. 값이 절대값이라 다시 보내도 결과가 같다(재시도에 쓴다)
type Op = { matchId: string; rows: Slot[] };

// [다시 적용]으로 다시 부르는 작업들(replay = true)
type Handlers = {
  run: (op: Op, replay?: boolean) => Promise<boolean>;
  copyTo: (matchId: string, replay?: boolean) => Promise<void>;
  onAdd: (replay?: boolean) => Promise<void>;
  deleteById: (id: string, replay?: boolean) => Promise<void>;
  onReorder: (ids: string[], replay?: boolean) => Promise<string | null>;
  exclude: (id: string, name: string, fills: ExcludeFill[], replay?: boolean) => Promise<void>;
};

// 다시 보내도 성공할 수 없는 실패(다른 사람이 다시 추첨해 선수·쿼터가 바뀐 경우 등).
// [다시 시도] 대신 서버 값을 다시 받는다
const STALE_REASONS = new Set(["invalid_slot", "not_found"]);
// 제외가 실패한 이유가 화면과 서버가 어긋난 탓이면(다른 사람이 먼저 제외·배치 변경·추첨 되돌리기) 서버 값을 다시 받는다
const EXCLUDE_STALE = new Set(["invalid_fill", "already_excluded", "not_drawn", "not_found"]);

const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해주세요.";
const PUBLISH_FAILED = "게시하지 못했어요. 잠시 후 다시 시도해주세요.";
const DELETE_FAILED = "삭제하지 못했어요. 잠시 후 다시 시도해주세요.";
// 게시 토스트를 잠깐 보여준 뒤 공유 화면으로 간다(프로토타입 v3)
const SHARE_DELAY_MS = 700;

// 기존 행을 같은 선수의 새 행으로 바꾼다
function merge(list: Slot[], rows: Slot[]): Slot[] {
  const byId = new Map(rows.map((r) => [r.attendeeId, r]));
  const next = list.map((s) => byId.get(s.attendeeId) ?? s);
  for (const r of rows) if (!list.some((s) => s.attendeeId === r.attendeeId)) next.push(r);
  return next;
}

export function LineupEditor(props: Props) {
  const { gameId, sport, periodMode, format, minutes, backHref, settingsHref, shareHref } = props;
  const toast = useToast();
  const router = useRouter();

  // 제외하면 그 선수를 바로 뺀다(서버 리비전이 바뀌면 서버 값으로 다시 맞춘다)
  const [attendees, setAttendees] = useState(props.attendees);
  const [matches, setMatches] = useState(props.matches);
  const [slots, setSlots] = useState(props.slots);
  const [cur, setCur] = useState(0);
  // 9인 이상 보기 선택. null이면 홈 팀(쿼터를 바꾸면 다시 홈 팀)
  const [viewPref, setViewPref] = useState<"all" | TeamLabel | null>(null);
  const [draftRev, setDraftRev] = useState(props.draftRev);
  const [save, setSave] = useState<SaveState>("saved");
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  // 경기장 아래 [🗑 {라벨} 삭제] → 삭제 확인 시트
  const [deleteOpen, setDeleteOpen] = useState(false);
  // 경기장 아래 [⇅ 순서] → "대진 순서 바꾸기" 시트
  const [orderOpen, setOrderOpen] = useState(false);
  // 선수 메뉴 [⊘ 이번 경기에서 제외] → 제외 확인 시트(제외할 참석자 id)
  const [excludeFor, setExcludeFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [publishedRev, setPublishedRev] = useState(props.publishedRev);
  const [everPublished, setEverPublished] = useState(props.everPublished);
  const [publishing, setPublishing] = useState(false);
  // 다른 사람이 게시해 published_rev가 올라와도 게시 바가 따라간다(draft_rev는 그대로일 수 있다)
  useServerRev(props.publishedRev, () => {
    setPublishedRev((r) => Math.max(r, props.publishedRev));
    if (props.everPublished) setEverPublished(true);
  });
  const inflight = useRef(0);
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 화면을 떠나면 공유 화면 이동 예약을 취소한다
  useEffect(() => () => {
    if (shareTimer.current) clearTimeout(shareTimer.current);
  }, []);
  const failedOp = useRef<Op | null>(null);
  const hintDismissed = useLineupHintDismissed();
  const versions = useLineupVersions(props.gameVersion, props.matchVersions);
  useServerRev(props.draftRev, () => {
    versions.resync(props.gameVersion, props.matchVersions);
    setAttendees(props.attendees);
    setMatches(props.matches);
    setSlots(props.slots);
    setCur((c) => Math.min(c, Math.max(0, props.matches.length - 1)));
    // 카운터는 큰 값을 쓴다(늦게 온 서버 값이 자기 저장보다 작을 수 있다)
    setDraftRev((r) => Math.max(r, props.draftRev));
    // 실패한 작업은 이전 서버 상태 기준이라 버린다(다시 보내면 새 서버 값을 덮어쓴다).
    // "error"는 저장이 모두 끝났을 때만 정해지므로, 저장 중("saving")이면 끝날 때 end()가 다시 정한다
    failedOp.current = null;
    setSave((s) => (s === "error" ? "saved" : s));
    // 열려 있던 시트는 옛 배치를 가리킬 수 있다
    setSheetFor(null);
    setDeleteOpen(false);
    setOrderOpen(false);
    setExcludeFor(null);
  });

  // 다른 화면으로 가서 이 화면이 숨겨지면(Activity) 열려 있던 시트를 닫는다
  useLayoutEffect(
    () => () => {
      setSheetFor(null);
      setDeleteOpen(false);
      setOrderOpen(false);
      setExcludeFor(null);
    },
    [],
  );

  const match = matches[cur];
  const curSlots = (match && slots[match.id]) ?? [];
  const info = new Map(attendees.map((a) => [a.id, a]));
  const big = isBigFormat(format);
  const view: "all" | TeamLabel =
    !big || !match ? "all" : viewPref && (viewPref === "all" || viewPref === match.home || viewPref === match.away) ? viewPref : match.home;
  const period = (i: number, total = matches.length) => periodLabel(periodMode, i, total);
  const unit = periodMode === "half" ? "하프" : "쿼터";
  // 이 경기의 팀 라벨(세 팀이면 순서 시트가 쉬는 팀을 보여준다)
  const teams = [...new Set<TeamLabel>([...attendees.map((a) => a.label), ...matches.flatMap((m) => [m.home, m.away])])].sort();
  const LAST_MATCH = `${unit}는 1개 이상 있어야 해요`;

  const begin = () => {
    inflight.current += 1;
    setSave("saving");
  };
  const end = () => {
    inflight.current -= 1;
    if (inflight.current === 0) setSave(failedOp.current ? "error" : "saved");
  };
  const bumpRev = (rev: number) => setDraftRev((r) => Math.max(r, rev));

  // 다른 멤버가 먼저 바꿨다(stale): 서버 값을 다시 받고 "방금 OO님이 바꿨어요" + [다시 적용].
  // [다시 적용]은 같은 변경을 새 version으로 한 번만 다시 보낸다(그것도 실패하면 보통 실패 문구)
  const conflict = (res: Stale, reapply: () => void) => {
    router.refresh();
    toast(staleCopy(res.editor), { action: { label: REAPPLY, onClick: reapply } });
  };
  // 토스트의 [다시 적용]은 나중에 눌리므로 그때의 최신 핸들러를 부른다(옛 렌더의 쿼터 목록을 쓰지 않도록)
  const latest = useRef<Handlers | null>(null);

  // 낙관적으로 바로 그리고 저장한다. 실패하면 그 작업만 되돌리고 [다시 시도]에 남긴다. 저장됐는지 돌려준다.
  // replay: [다시 적용]으로 다시 보내는 중(또 stale이면 보통 실패 문구)
  const run = async (op: Op, replay = false): Promise<boolean> => {
    const before = (slots[op.matchId] ?? []).filter((s) => op.rows.some((r) => r.attendeeId === s.attendeeId));
    setSlots((prev) => ({ ...prev, [op.matchId]: merge(prev[op.matchId] ?? [], op.rows) }));
    begin();
    // 저장은 한 줄로 보낸다: 앞 저장의 새 version을 받은 뒤 그 값으로 보낸다
    const res = await versions.enqueue((v) => saveSlots(op.matchId, op.rows, v.matches[op.matchId] ?? 0));
    if (res.ok) {
      bumpRev(res.data.draftRev);
      versions.setMatch(op.matchId, res.data.version);
    } else {
      setSlots((prev) => ({ ...prev, [op.matchId]: merge(prev[op.matchId] ?? [], before) }));
      if (isStale(res)) {
        versions.setMatch(op.matchId, res.version);
        if (replay) {
          toast(SAVE_FAILED);
          router.refresh();
        } else conflict(res, () => void latest.current?.run(op, true));
      } else if (STALE_REASONS.has(res.reason)) {
        // 화면이 서버와 어긋났다. 다시 시도하지 않고 서버 값을 받아 draftRev로 다시 맞춘다
        toast(SAVE_FAILED);
        router.refresh();
      } else {
        failedOp.current = op;
      }
    }
    end();
    return res.ok;
  };

  const retry = () => {
    const op = failedOp.current;
    if (!op) return;
    failedOp.current = null;
    void run(op);
  };

  const onMove = (id: string, x: number, d: number) => {
    const s = curSlots.find((p) => p.attendeeId === id);
    if (!match || !s) return;
    void run({ matchId: match.id, rows: [{ ...s, x, d }] }).then((ok) => {
      // 처음으로 끌어서 옮기는 데 성공하면 끌기 안내를 다시 보이지 않는다
      if (ok && !hintDismissed) dismissLineupHint();
    });
  };

  const sheetSlot = curSlots.find((s) => s.attendeeId === sheetFor);
  const sheetInfo = sheetFor ? info.get(sheetFor) : undefined;
  const sheetPlayer: SheetPlayer | null =
    sheetSlot && sheetInfo
      ? { attendeeId: sheetSlot.attendeeId, name: sheetInfo.name, label: sheetInfo.label, role: sheetSlot.role, pos: sheetSlot.pos }
      : null;
  const teammates: SheetPlayer[] = sheetPlayer
    ? attendees
        .filter((a) => a.label === sheetPlayer.label && a.id !== sheetPlayer.attendeeId)
        .flatMap((a) => {
          const s = curSlots.find((p) => p.attendeeId === a.id);
          return s ? [{ attendeeId: a.id, name: a.name, label: a.label, role: s.role, pos: s.pos }] : [];
        })
    : [];

  const onSwap = (other: string) => {
    if (!match || !sheetPlayer) return;
    const a = sheetPlayer.attendeeId;
    const rows = swapSlots(curSlots, a, other).filter((s) => s.attendeeId === a || s.attendeeId === other);
    setSheetFor(null);
    toast(`${sheetPlayer.name} ↔ ${info.get(other)?.name ?? ""}`);
    void run({ matchId: match.id, rows });
  };

  const onPos = (pos: string) => {
    if (!match || !sheetPlayer || !sheetSlot) return;
    setSheetFor(null);
    toast(`${sheetPlayer.name} · 이번만 ${pos}`);
    void run({ matchId: match.id, rows: [{ ...sheetSlot, pos }] });
  };

  // 쿼터(id)에 이전 배치를 복사한다(쿼터 version 검사)
  const copyTo = async (matchId: string, replay = false) => {
    if (busy) return;
    setBusy(true);
    begin();
    const res = await versions.enqueue((v) => copyPrevious(matchId, v.matches[matchId] ?? 0));
    if (res.ok) {
      setSlots((prev) => ({ ...prev, [matchId]: res.data.slots }));
      bumpRev(res.data.draftRev);
      versions.setMatch(matchId, res.data.version);
      toast("이전 배치를 복사했어요");
    } else if (isStale(res) && !replay) {
      versions.setMatch(matchId, res.version);
      conflict(res, () => void latest.current?.copyTo(matchId, true));
    } else {
      toast(res.reason === "nothing_to_copy" ? reasonCopy("nothing_to_copy") : SAVE_FAILED);
      if (res.reason === "stale") router.refresh();
    }
    end();
    setBusy(false);
  };
  const onCopy = () => {
    if (match) void copyTo(match.id);
  };

  const onAdd = async (replay = false) => {
    if (busy) return;
    setBusy(true);
    begin();
    const res = await versions.enqueue((v) => addMatch(gameId, v.game));
    if (res.ok) {
      const { match: m, slots: s, draftRev: rev, gameVersion } = res.data;
      const index = matches.length;
      versions.setGame(gameVersion);
      versions.setMatch(m.id, 0);
      setMatches((prev) => [...prev, m]);
      setSlots((prev) => ({ ...prev, [m.id]: s }));
      setCur(index);
      setViewPref(null);
      bumpRev(rev);
      toast(`${withObject(period(index, index + 1))} 추가했어요`);
    } else if (isStale(res) && !replay) {
      versions.setGame(res.version);
      conflict(res, () => void latest.current?.onAdd(true));
    } else {
      toast(res.reason === "too_many_matches" ? reasonCopy("too_many_matches") : SAVE_FAILED);
      if (res.reason === "stale") router.refresh();
    }
    end();
    setBusy(false);
  };

  // 쿼터(id)를 지운다. 성공하면 앞 쿼터(첫 쿼터였으면 같은 자리의 새 쿼터)를 고른다
  const deleteById = async (id: string, replay = false) => {
    if (busy) return;
    const index = Math.max(0, matches.findIndex((m) => m.id === id));
    const label = period(index);
    setBusy(true);
    begin();
    const res = await versions.enqueue((v) => deleteMatch(id, v.game));
    if (res.ok) {
      versions.setGame(res.data.gameVersion);
      setMatches((prev) => prev.filter((m) => m.id !== id));
      setSlots((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setCur(Math.max(0, index - 1));
      setViewPref(null);
      bumpRev(res.data.draftRev);
      toast(`${withObject(label)} 삭제했어요`);
    } else if (isStale(res) && !replay) {
      versions.setGame(res.version);
      conflict(res, () => void latest.current?.deleteById(id, true));
    } else {
      toast(res.reason === "last_match" ? LAST_MATCH : DELETE_FAILED);
      // 다른 사람이 먼저 지웠거나 쿼터가 바뀌었다. 서버 값을 다시 받는다
      router.refresh();
    }
    setDeleteOpen(false);
    end();
    setBusy(false);
  };
  const onDelete = () => {
    if (match) void deleteById(match.id);
  };

  // 쿼터 순서를 바꾼다. 배치는 쿼터(id)에 붙어 함께 움직이고, 고른 쿼터도 id로 계속 고른다.
  // 실패 문구를 돌려주면 시트에 보여준다(null이면 성공 또는 시트를 닫은 경우)
  const onReorder = async (ids: string[], replay = false): Promise<string | null> => {
    // 시트가 busy 동안 [저장]을 막는다(여기는 겹친 호출만 막는 안전장치)
    if (busy) return reasonCopy("unknown", { fallback: SAVE_FAILED });
    const selected = match?.id;
    setBusy(true);
    begin();
    const res = await versions.enqueue((v) => reorderMatches(gameId, ids, v.game));
    let message: string | null = null;
    if (res.ok) {
      versions.setGame(res.data.gameVersion);
      versions.bumpMatches(res.data.bumped);
      const byId = new Map(matches.map((m) => [m.id, m]));
      setMatches(ids.flatMap((id) => byId.get(id) ?? []));
      if (selected) setCur(Math.max(0, ids.indexOf(selected)));
      bumpRev(res.data.draftRev);
      setOrderOpen(false);
      toast("대진 순서를 바꿨어요");
    } else if (isStale(res) && !replay) {
      versions.setGame(res.version);
      setOrderOpen(false);
      conflict(res, () => void latest.current?.onReorder(ids, true));
    } else if (res.reason === "invalid_order" || res.reason === "not_found") {
      // 다른 사람이 쿼터를 더하거나 지웠다. 시트를 닫고 서버 값을 다시 받는다
      setOrderOpen(false);
      toast(reasonCopy("invalid_order"));
      router.refresh();
    } else if (replay) {
      // [다시 적용]은 시트 밖에서 보내므로 실패 문구를 토스트로 보인다
      toast(reasonCopy(res.reason, { fallback: SAVE_FAILED }));
      router.refresh();
    } else {
      message = reasonCopy(res.reason, { fallback: SAVE_FAILED });
    }
    end();
    setBusy(false);
    return message;
  };

  // 추첨 뒤 선수 제외. 성공하면 모든 쿼터에서 그 선수를 빼고 고른 벤치 선수를 빈자리로 올린다(고른 쿼터는 그대로)
  const excludeInfo = excludeFor ? info.get(excludeFor) : undefined;
  const exclude = async (id: string, name: string, fills: ExcludeFill[], replay = false) => {
    if (busy) return;
    setBusy(true);
    begin();
    const res = await versions.enqueue((v) => excludeAttendee(id, fills, v.game));
    if (res.ok) {
      versions.setGame(res.data.gameVersion);
      versions.bumpMatches(res.data.bumped);
      setSlots((prev) => applyExclusion(prev, id, fills));
      setAttendees((prev) => prev.filter((a) => a.id !== id));
      bumpRev(res.data.draftRev);
      toast(`${name}님을 제외했어요`);
    } else if (isStale(res) && !replay) {
      versions.setGame(res.version);
      conflict(res, () => void latest.current?.exclude(id, name, fills, true));
    } else {
      toast(reasonCopy(res.reason, { fallback: SAVE_FAILED }));
      if (res.reason === "stale" || EXCLUDE_STALE.has(res.reason)) router.refresh();
    }
    setExcludeFor(null);
    end();
    setBusy(false);
  };
  const onExclude = (fills: ExcludeFill[]) => {
    if (excludeInfo) void exclude(excludeInfo.id, excludeInfo.name, fills);
  };

  // [다시 적용]이 부를 최신 핸들러
  useEffect(() => {
    latest.current = { run, copyTo, onAdd, deleteById, onReorder, exclude };
  });

  const onPublish = async () => {
    // 저장 중이거나 실패한 편집이 있으면 게시하지 않는다(게시본이 화면과 달라진다)
    if (publishing || save !== "saved") return;
    setPublishing(true);
    const res = await publishGame(gameId);
    if (res.ok) {
      // 서버 응답을 기다리지 않고 게시 바를 바로 "게시됨"으로 바꾼다
      setPublishedRev((r) => Math.max(r, res.data.publishedRev));
      setEverPublished(true);
      toast("게시했어요 · 같은 링크에 바로 반영돼요");
      shareTimer.current = setTimeout(() => router.push(shareHref), SHARE_DELAY_MS);
    } else {
      toast(res.reason === "not_drawn" ? reasonCopy("not_drawn") : PUBLISH_FAILED);
    }
    setPublishing(false);
  };

  const tokens: PitchToken[] = curSlots.flatMap((s) => {
    const a = info.get(s.attendeeId);
    return a ? [{ attendeeId: s.attendeeId, name: a.name, label: a.label, role: s.role, pos: s.pos, x: s.x, d: s.d }] : [];
  });

  return (
    <>
      <Header
        title="라인업"
        backHref={backHref}
        right={
          <>
            <SaveBadge state={save} onRetry={retry} />
            <SettingsLink href={settingsHref} />
          </>
        }
      />
      <div className="flex-1 px-[18px] pb-[150px]">
        <QuarterBar
          matches={matches}
          current={cur}
          periodMode={periodMode}
          onSelect={(i) => {
            setCur(i);
            setViewPref(null);
          }}
          onAdd={() => void onAdd()}
          adding={busy}
        />

        {match && (
          <>
            <div className="mx-0.5 mb-2 mt-1 flex items-center justify-between text-sm font-extrabold">
              <span className="flex items-center gap-1.5">
                <TeamBadge label={match.home} />
                {match.home}팀
              </span>
              <span className="text-[13px] font-semibold text-sub">
                {period(cur)} · {minutes}분
              </span>
              <span className="flex items-center gap-1.5">
                {match.away}팀
                <TeamBadge label={match.away} />
              </span>
            </div>

            {!hintDismissed && (
              <p className="mb-2 flex gap-1.5 break-keep rounded-xl border border-line bg-card px-3 py-2 text-xs text-sub">
                <span aria-hidden="true">ⓘ</span>
                <span>선수를 끌어서 위치를 옮기고, 눌러서 교체·포지션을 바꿔요</span>
              </p>
            )}

            {big && <TeamViewToggle home={match.home} away={match.away} value={view} onChange={setViewPref} />}

            <Pitch
              sport={sport}
              view={view}
              home={match.home}
              away={match.away}
              tokens={tokens}
              editable
              onMove={onMove}
              onTap={setSheetFor}
            />

            {/* 쿼터 작업: 복사 · 순서 · 삭제. 삭제 경고는 색이 아니라 🗑 아이콘과 글자로 알린다.
                글자는 줄바꿈 없이 한 줄. 370px 미만이면 "⧉ 복사", 하프 모드는 390px 미만이면 "🗑 삭제"로 줄인다.
                접근성 이름(aria-label)은 화면 폭과 상관없이 전체 이름 그대로 */}
            <div className="mt-2.5 flex gap-2 [&>button]:gap-1.5 [&>button]:whitespace-nowrap [&>button]:px-2.5">
              <Button
                variant="secondary"
                size="sm"
                className="min-w-0 flex-[3]"
                aria-label="⧉ 이전 배치 복사"
                disabled={busy}
                onClick={onCopy}
              >
                {/* 한 덩어리(span)로 묶어 버튼의 flex gap이 단어 사이에 끼지 않게 한다 */}
                <span>
                  ⧉ <span className="max-[369px]:hidden">이전 배치 </span>복사
                </span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                aria-label="대진 순서 바꾸기"
                disabled={busy || matches.length <= 1}
                onClick={() => setOrderOpen(true)}
              >
                <span aria-hidden="true">⇅</span>
                순서
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="min-w-0 flex-[2]"
                aria-label={`${period(cur)} 삭제`}
                disabled={busy || matches.length <= 1}
                onClick={() => setDeleteOpen(true)}
              >
                <span aria-hidden="true">🗑</span>
                {/* 쿼터 라벨(1Q)은 짧아 그대로 두고, 하프 라벨(1경기 전반)은 390px 미만에서 숨긴다(375px에서도 여유를 둔다) */}
                {periodMode === "half" ? (
                  <span>
                    <span className="max-[389px]:hidden">{period(cur)} </span>삭제
                  </span>
                ) : (
                  `${period(cur)} 삭제`
                )}
              </Button>
            </div>
            {matches.length <= 1 && <p className="mt-1.5 text-center text-xs text-sub">{LAST_MATCH}</p>}
          </>
        )}
      </div>

      <PublishBar
        draftRev={draftRev}
        publishedRev={publishedRev}
        everPublished={everPublished}
        publishing={publishing || save !== "saved"}
        onPublish={onPublish}
        onShare={() => router.push(shareHref)}
      />

      <Sheet
        open={deleteOpen && !!match}
        onClose={() => setDeleteOpen(false)}
        title={match ? `${withObject(period(cur))} 삭제할까요?` : ""}
      >
        <p className="mb-4 break-keep text-[14px] text-sub">이 {unit} 배치도 함께 지워져요</p>
        <div className="flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={() => setDeleteOpen(false)}>
            취소
          </Button>
          <Button variant="primary" className="bg-danger! text-bg!" disabled={busy} onClick={onDelete}>
            삭제
          </Button>
        </div>
      </Sheet>

      {orderOpen && (
        <MatchOrderSheet
          matches={matches}
          periodMode={periodMode}
          teams={teams}
          busy={busy}
          onClose={() => setOrderOpen(false)}
          onSubmit={onReorder}
        />
      )}

      <PlayerActionSheet
        player={sheetPlayer}
        teammates={teammates}
        periodText={match ? period(cur) : ""}
        periodMode={periodMode}
        sport={sport}
        onClose={() => setSheetFor(null)}
        onSwap={onSwap}
        onPos={onPos}
        onExclude={() => {
          setExcludeFor(sheetFor);
          setSheetFor(null);
        }}
      />

      {excludeInfo && (
        <ExcludeSheet
          key={excludeInfo.id}
          name={excludeInfo.name}
          rows={excludeRows(excludeInfo.id, attendees, matches, slots, (i) => period(i))}
          busy={busy || save === "saving"}
          onClose={() => setExcludeFor(null)}
          onSubmit={onExclude}
        />
      )}
    </>
  );
}
