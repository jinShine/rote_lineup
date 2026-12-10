"use client";

import { reasonCopy } from "@/lib/reason-copy";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Header } from "@/components/ui/Header";
import { Sheet } from "@/components/ui/Sheet";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { LinkShareSheet } from "@/components/share/LinkShareSheet";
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
import { mergeRows, openQueueStore, SaveQueue, type QueuedSave, type Settled } from "@/lib/offline/queue";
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
  // 쿼터 작업 줄 아래 [득점 기록 →]
  scoreHref: string;
  // 득점 기록(유효 골 또는 무승부 표시)이 있는 쿼터 id. 상태로 복사하지 않아 서버 렌더마다 최신이다
  recorded: string[];
  // 쿼터별 유효 골 수(골이 없는 쿼터는 빠진다)
  goalCounts: Record<string, number>;
  // 짜보기 초안으로 방금 모임을 만들고 게시했을 때(?from=try): 보기 링크 시트를 한 번 연다
  imported?: { shareToken: string };
};

// 저장할 행 묶음. 값이 절대값이라 다시 보내도 결과가 같다(재시도에 쓴다)
type Op = { matchId: string; rows: Slot[] };

// 큐 작업마다 화면에만 두는 정보(저장소에는 남기지 않는다):
// before: 그 작업이 처음 바꾸기 전의 행(실패하면 되돌린다), waiters: 저장됐는지 기다리는 쪽, replay: [다시 적용]으로 보냈는지
type OpMeta = { before: Map<string, Slot>; waiters: ((ok: boolean) => void)[]; replay: boolean };
type QueueView = { size: number; flushing: boolean; failed: boolean; failedCount: number };
// 한 번 보내는(flush) 동안 모은 거부. 다 보낸 뒤 토스트 하나·새로고침 한 번으로 알린다.
// conflicts: stale이 난 쿼터마다 다시 보낼 행과, 그때 그 선수의 팀(다시 보낼 때 팀이 바뀌었으면 뺀다)
type Rejections = {
  conflicts: Map<string, { rows: Slot[]; labels: Map<string, TeamLabel> }>;
  editor: string | null;
  message: string | null;
  refresh: boolean;
};
const noRejections = (): Rejections => ({ conflicts: new Map(), editor: null, message: null, refresh: false });

// [다시 적용]으로 다시 부르는 작업들(replay = true)
type Handlers = {
  reapply: (matchId: string, rows: Slot[], labels: Map<string, TeamLabel>) => void;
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
// 화면이 서버와 어긋나 저장하지 못했고, 서버 값을 다시 불러온다(다시 시도할 일이 아니다)
const SAVE_RELOADED = "저장하지 못했어요. 최신 배치를 불러왔어요";
// 연결이 끊겨 큐에 넣지 않는 작업(쿼터 추가·삭제·순서·제외·복사·게시)
const OFFLINE = "연결이 끊겼어요. 다시 연결되면 해주세요";
// 큐에 남은 저장을 다 보내지 못해 다른 작업을 하지 않는다
const UNSAVED = "저장 안 된 변경이 있어요. 저장된 뒤 다시 해주세요";
const PUBLISH_FAILED = "게시하지 못했어요. 잠시 후 다시 시도해주세요.";
const DELETE_FAILED = "삭제하지 못했어요. 잠시 후 다시 시도해주세요.";
// 게시 토스트를 잠깐 보여준 뒤 공유 화면으로 간다(프로토타입 v3)
const SHARE_DELAY_MS = 700;

// 기존 행을 같은 선수의 새 행으로 바꾼다
const merge = mergeRows;

// 서버 배치 위에 아직 보내지 못한 큐 작업을 덧입힌다(다시 맞춰도 내 변경이 사라져 보이지 않게)
function withQueued(slots: Record<string, Slot[]>, ops: readonly QueuedSave[]): Record<string, Slot[]> {
  const next = { ...slots };
  for (const op of ops) if (next[op.matchId]) next[op.matchId] = merge(next[op.matchId], op.slots);
  return next;
}

// 브라우저 연결 상태(navigator.onLine). 서버 렌더는 연결된 것으로 본다
const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};
const useOnline = () =>
  useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

export function LineupEditor(props: Props) {
  const { gameId, sport, periodMode, format, minutes, backHref, settingsHref, shareHref, scoreHref, recorded, goalCounts } = props;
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
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  // 경기장 아래 [🗑 {라벨} 삭제] → 삭제 확인 시트
  const [deleteOpen, setDeleteOpen] = useState(false);
  // 경기장 아래 [⇅ 순서] → "대진 순서 바꾸기" 시트
  const [orderOpen, setOrderOpen] = useState(false);
  // 선수 메뉴 [⊘ 이번 경기에서 제외] → 제외 확인 시트(제외할 참석자 id)
  const [excludeFor, setExcludeFor] = useState<string | null>(null);
  // 진행 중인 작업 수([다시 적용]은 다른 작업 중에도 줄 서므로 겹칠 수 있다)
  const [busyCount, setBusyCount] = useState(0);
  const busy = busyCount > 0;
  const setBusy = (on: boolean) => setBusyCount((c) => Math.max(0, c + (on ? 1 : -1)));
  const [publishedRev, setPublishedRev] = useState(props.publishedRev);
  const [everPublished, setEverPublished] = useState(props.everPublished);
  const [publishing, setPublishing] = useState(false);
  // 다른 사람이 게시해 published_rev가 올라와도 게시 바가 따라간다(draft_rev는 그대로일 수 있다)
  useServerRev(props.publishedRev, () => {
    setPublishedRev((r) => Math.max(r, props.publishedRev));
    if (props.everPublished) setEverPublished(true);
  });
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 화면을 떠나면 공유 화면 이동 예약을 취소한다
  useEffect(() => () => {
    if (shareTimer.current) clearTimeout(shareTimer.current);
  }, []);
  // 짜보기에서 막 게시했으면 마운트 때 한 번 토스트 + 보기 링크 시트. 쿼리를 지워 새로고침해도 다시 열리지 않는다
  const [importedUrl, setImportedUrl] = useState<string | null>(null);
  const importedShown = useRef(false);
  const importedToken = props.imported?.shareToken;
  useEffect(() => {
    if (!importedToken || importedShown.current) return;
    importedShown.current = true;
    toast("모임을 만들고 게시했어요");
    // location은 마운트 뒤에만 읽을 수 있다
    setImportedUrl(`${location.origin}/s/${importedToken}`);
    window.history.replaceState(null, "", location.pathname);
  }, [importedToken, toast]);
  const hintDismissed = useLineupHintDismissed();
  const versions = useLineupVersions(props.gameVersion, props.matchVersions);

  // ───── 저장 큐(§9.10) ─────
  // 라인업 저장(save_slots)은 모두 큐를 거친다. 큐는 versions의 줄(enqueue)로 보내므로 다른 쓰기와도 한 줄이다
  const online = useOnline();
  const queueRef = useRef<SaveQueue | null>(null);
  const meta = useRef(new Map<string, OpMeta>());
  const [queue, setQueue] = useState<QueueView>({ size: 0, flushing: false, failed: false, failedCount: 0 });
  // 다시 연결됐거나 남은 작업을 불러왔다: 큐를 다 비운 뒤 서버 값으로 맞춘다
  const needsResync = useRef(false);
  const settled = useRef<(s: Settled) => void>(() => {});
  const rejections = useRef<Rejections>(noRejections());
  const flushed = useRef<() => void>(() => {});
  const getQueue = () => {
    if (queueRef.current) return queueRef.current;
    const q = new SaveQueue({
      gameId,
      store: openQueueStore(),
      isOnline: () => navigator.onLine,
      // 보낼 차례에 op.version을 읽는다(앞 작업의 응답으로 따라 올라갔을 수 있다)
      send: (op) =>
        versions.enqueue(
          () => saveSlots(op.matchId, op.slots, op.version, op.clientOpId),
          (res) => versions.forMatch(op.matchId)(res),
        ),
      onSettled: (s) => settled.current(s),
      onChange: () => {
        setQueue({ size: q.size, flushing: q.flushing, failed: q.failed, failedCount: q.failedCount });
        if (!q.flushing) flushed.current();
      },
    });
    // 복사·순서 바꾸기·제외가 쿼터 version을 올리면 같은 쿼터에 줄 선 작업도 따라 올린다
    versions.listen((id, from, to) => q.advance(id, from, to));
    queueRef.current = q;
    return q;
  };

  // 다시 맞출 때 고른 쿼터를 id로 지킨다(순서가 바뀌어도 같은 쿼터, 지워졌으면 가까운 자리)
  const selectedId = matches[cur]?.id;
  useServerRev(props.draftRev, () => {
    versions.resync(props.gameVersion, props.matchVersions);
    setAttendees(props.attendees);
    setMatches(props.matches);
    // 아직 보내지 못한 내 변경은 서버 값 위에 그대로 보인다(보내면 서버가 판단한다)
    setSlots(withQueued(props.slots, queueRef.current?.list() ?? []));
    const kept = selectedId ? props.matches.findIndex((m) => m.id === selectedId) : -1;
    setCur((c) => (kept >= 0 ? kept : Math.min(c, Math.max(0, props.matches.length - 1))));
    // 카운터는 큰 값을 쓴다(늦게 온 서버 값이 자기 저장보다 작을 수 있다)
    setDraftRev((r) => Math.max(r, props.draftRev));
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

  // 저장 상태: 보내는 중 → 저장 중, 큐가 비었으면 저장됨, 남았으면 끊김(오프라인)·실패(재시도)·차례 기다림
  const save: SaveState =
    busy || queue.flushing
      ? "saving"
      : queue.size === 0
        ? "saved"
        : !online
          ? "offline"
          : queue.failed
            ? "error"
            : "saving";

  // 큐에 넣지 않는 작업은 끊겼으면 하지 않는다
  const blockedOffline = () => {
    if (navigator.onLine) return false;
    toast(OFFLINE);
    return true;
  };
  // 큐에 넣지 않는 작업(복사·추가·삭제·순서·제외)은 큐가 빈 뒤에 보낸다. 남은 저장을 먼저 보내고, 다 보내지 못했으면
  // 하지 않는다: 그 작업이 쿼터 version을 앞질러 올리면 뒤에 나간 내 저장이 그 결과를 말없이 덮어쓴다
  const flushFirst = async (): Promise<boolean> => {
    if (blockedOffline()) return false;
    const q = getQueue();
    if (q.size > 0) await q.flush();
    if (q.size === 0) return true;
    toast(navigator.onLine ? UNSAVED : OFFLINE);
    return false;
  };
  // 서버 액션은 전달에 실패하면 던진다(ActionResult 거부는 값으로 온다). 던지면 끊김 안내 후 null
  const attempt = async <T,>(p: Promise<T>): Promise<T | null> => {
    try {
      return await p;
    } catch {
      toast(OFFLINE);
      return null;
    }
  };
  const bumpRev = (rev: number) => setDraftRev((r) => Math.max(r, rev));

  // 서버 값을 다시 받는다. 끊긴 채 router.refresh가 돌면 Next가 브라우저 이동으로 넘어가 오프라인 오류 화면이 뜨므로
  // 연결돼 있을 때만 바로 받고, 아니면 미뤄 두었다가 다시 연결될 때 한 번 받는다(ScoreBoard와 같은 판단)
  const pendingRefresh = useRef(false);
  const refreshWhenOnline = () => {
    if (!navigator.onLine) {
      pendingRefresh.current = true;
      return;
    }
    pendingRefresh.current = false;
    router.refresh();
  };

  // 다른 멤버가 먼저 바꿨다(stale): 서버 값을 다시 받고 "방금 OO님이 바꿨어요" + [다시 적용].
  // [다시 적용]은 같은 변경을 새 version으로 한 번만 다시 보낸다(그것도 실패하면 보통 실패 문구)
  const conflict = (res: Stale, reapply: () => void) => {
    refreshWhenOnline();
    toast(staleCopy(res.editor), { action: { label: REAPPLY, onClick: reapply } });
  };
  // 토스트의 [다시 적용]은 나중에 눌리므로 그때의 최신 핸들러를 부른다(옛 렌더의 쿼터 목록을 쓰지 않도록)
  const latest = useRef<Handlers | null>(null);

  // 낙관적으로 바로 그리고 큐에 넣는다. 저장됐는지 돌려준다(끊겨 있으면 다시 연결돼 보낼 때까지 기다린다).
  // replay: [다시 적용]으로 다시 보내는 중(또 stale이면 서버 값을 다시 불러온다)
  const run = (op: Op, replay = false): Promise<boolean> => {
    const before = (slots[op.matchId] ?? []).filter((s) => op.rows.some((r) => r.attendeeId === s.attendeeId));
    setSlots((prev) => ({ ...prev, [op.matchId]: merge(prev[op.matchId] ?? [], op.rows) }));
    const q = getQueue();
    const { op: queued, replaced } = q.add(op.matchId, op.rows, versions.matchVersion(op.matchId));
    // 합치면 id가 바뀐다: 화면 정보도 새 id로 옮긴다
    let m = meta.current.get(replaced ?? queued.clientOpId);
    if (replaced) meta.current.delete(replaced);
    if (!m) m = { before: new Map(), waiters: [], replay };
    // [다시 적용] 작업에 합친 변경도 [다시 적용]으로 다룬다(또 stale이면 서버 값을 다시 불러온다)
    m.replay ||= replay;
    meta.current.set(queued.clientOpId, m);
    // 합친 작업이면 처음 바꾸기 전 값을 지킨다
    for (const b of before) if (!m.before.has(b.attendeeId)) m.before.set(b.attendeeId, b);
    const waiters = m.waiters;
    const done = new Promise<boolean>((resolve) => waiters.push(resolve));
    void q.flush();
    return done;
  };

  // 큐에서 빠진 작업의 결과(Task 6 규칙). 거부된 작업은 되돌리되, 그 뒤에 줄 선 내 변경이 건드린 선수는 두고,
  // stale이면 함께 뺀 같은 쿼터 작업까지 합쳐 [다시 적용] 하나로 보여준다
  const onSettled = (s: Settled) => {
    const ops = s.kind === "saved" ? [s.op] : [s.op, ...s.dropped];
    const metas = ops.map((o) => meta.current.get(o.clientOpId));
    for (const o of ops) meta.current.delete(o.clientOpId);
    for (const m of metas) m?.waiters.forEach((w) => w(s.kind === "saved"));
    if (s.kind === "saved") {
      bumpRev(s.res.data.draftRev);
      return;
    }
    const matchId = s.op.matchId;
    const later = new Set(
      getQueue()
        .list()
        .filter((o) => o.matchId === matchId)
        .flatMap((o) => o.slots.map((r) => r.attendeeId)),
    );
    const before = new Map<string, Slot>();
    for (const m of metas) for (const [id, row] of m?.before ?? []) if (!before.has(id)) before.set(id, row);
    const restore = [...before.values()].filter((r) => !later.has(r.attendeeId));
    if (restore.length > 0) setSlots((prev) => ({ ...prev, [matchId]: merge(prev[matchId] ?? [], restore) }));

    // 알림은 다 보낸 뒤 한 번에 한다(flushed). 여러 쿼터가 한꺼번에 거부돼도 토스트가 서로 덮지 않는다
    const res = s.res;
    const r = rejections.current;
    // 다시 연 화면에서 불러온 작업은 되돌릴 값을 모르므로 서버 값을 다시 받는다
    const known = metas[0] !== undefined;
    if (isStale(res)) {
      r.refresh = true;
      if (metas[0]?.replay) {
        r.message = SAVE_RELOADED;
      } else {
        const prev = r.conflicts.get(matchId);
        const rows = ops.reduce<Slot[]>((acc, o) => merge(acc, o.slots), prev?.rows ?? []);
        // 지금(새로고침 전) 화면의 팀을 적어 둔다
        const labels = new Map(prev?.labels);
        for (const row of rows) {
          const label = info.get(row.attendeeId)?.label;
          if (label && !labels.has(row.attendeeId)) labels.set(row.attendeeId, label);
        }
        r.conflicts.set(matchId, { rows, labels });
        r.editor = res.editor ?? r.editor;
      }
    } else if (STALE_REASONS.has(res.reason)) {
      // 화면이 서버와 어긋났다. 다시 시도하지 않고 서버 값을 받아 draftRev로 다시 맞춘다
      r.message = SAVE_RELOADED;
      r.refresh = true;
    } else {
      r.message = reasonCopy(res.reason, { fallback: SAVE_FAILED });
      if (!known) r.refresh = true;
    }
  };

  // 큐를 다 보냈다(또는 멈췄다): 모은 거부를 토스트 하나로 알리고 새로고침은 한 번만 한다.
  // stale이 하나라도 있으면 "방금 OO님이 바꿨어요 · n개 쿼터" + [다시 적용](모은 쿼터를 모두 다시 보낸다)
  const onFlushed = () => {
    const r = rejections.current;
    rejections.current = noRejections();
    let refresh = r.refresh;
    if (getQueue().size === 0 && needsResync.current) {
      needsResync.current = false;
      refresh = true;
    }
    if (r.conflicts.size > 0) {
      const n = r.conflicts.size;
      const text = n > 1 ? `${staleCopy(r.editor)} · ${n}개 ${unit}` : staleCopy(r.editor);
      const all = [...r.conflicts];
      toast(text, {
        action: { label: REAPPLY, onClick: () => all.forEach(([id, c]) => latest.current?.reapply(id, c.rows, c.labels)) },
      });
    } else if (r.message) {
      toast(r.message);
    }
    if (refresh) refreshWhenOnline();
  };

  // [다시 적용]으로 저장을 다시 보낸다. 그사이 서버 값이 바뀌었으므로(다시 추첨·제외 등) 지금 화면에서
  // 그 쿼터에 있고, 제외되지 않았고, 거부될 때와 같은 팀인 선수의 행만 보낸다(옛 배치가 다시 섞이지 않게)
  const reapply = (matchId: string, rows: Slot[], labels: Map<string, TeamLabel>) => {
    const m = matches.find((x) => x.id === matchId);
    if (!m) return;
    const present = new Set((slots[matchId] ?? []).map((x) => x.attendeeId));
    const keep = rows.filter((row) => {
      const a = info.get(row.attendeeId);
      return !!a && present.has(row.attendeeId) && labels.get(row.attendeeId) === a.label && (a.label === m.home || a.label === m.away);
    });
    if (keep.length > 0) void run({ matchId, rows: keep }, true);
  };

  // 배지의 [재시도]: 큐를 바로 다시 보낸다
  const retry = () => void getQueue().flush();

  // 화면에 들어오면 남은 작업을 불러와 먼저 보내고(그다음 서버 값으로 맞춘다), 다시 연결되면 또 보낸다
  useEffect(() => {
    const q = getQueue();
    // 불러온 작업은 한 번만 돌려받으므로(개발 모드처럼 effect가 두 번 돌아도) 언마운트 여부와 상관없이 덧입힌다
    void q.restore().then((loaded) => {
      if (loaded.length > 0) {
        needsResync.current = true;
        setSlots((prev) => withQueued(prev, loaded));
      }
      void q.flush();
    });
    const onOnline = () => {
      needsResync.current = true;
      void q.flush();
      // 빈 큐면 위 flush가 바로 다시 맞추며(새로고침) 미뤄 둔 것도 함께 처리한다. 아직 남았으면 여기서 받는다
      if (pendingRefresh.current) refreshWhenOnline();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // 큐는 화면마다 하나(getQueue는 처음 한 번 만든다). 화면에 들어올 때만 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    if (busy && !replay) return;
    setBusy(true);
    if (!(await flushFirst())) {
      setBusy(false);
      return;
    }
    // 성공하면 보낸 version에서 올랐다고 알린다(같은 쿼터에 줄 선 저장이 따라 올린다)
    const res = await attempt(versions.enqueue((v) => copyPrevious(matchId, v.matches[matchId] ?? 0), versions.forMatch(matchId)));
    if (!res) {
      // 끊겨서 보내지 못했다(안내는 attempt가 했다)
    } else if (res.ok) {
      setSlots((prev) => ({ ...prev, [matchId]: res.data.slots }));
      bumpRev(res.data.draftRev);
      toast("이전 배치를 복사했어요");
    } else if (isStale(res) && !replay) {
      conflict(res, () => void latest.current?.copyTo(matchId, true));
    } else {
      toast(res.reason === "nothing_to_copy" ? reasonCopy("nothing_to_copy") : res.reason === "stale" ? SAVE_RELOADED : SAVE_FAILED);
      if (res.reason === "stale") refreshWhenOnline();
    }
    setBusy(false);
  };
  const onCopy = () => {
    if (match) void copyTo(match.id);
  };

  const onAdd = async (replay = false) => {
    if (busy && !replay) return;
    setBusy(true);
    if (!(await flushFirst())) {
      setBusy(false);
      return;
    }
    const res = await attempt(
      versions.enqueue(
        (v) => addMatch(gameId, v.game),
        (r, sent) => {
          versions.forGame(r, sent);
          if (r.ok) versions.setMatch(r.data.match.id, 0);
        },
      ),
    );
    if (!res) {
      // 끊겨서 보내지 못했다
    } else if (res.ok) {
      const { match: m, slots: s, draftRev: rev } = res.data;
      const index = matches.length;
      setMatches((prev) => [...prev, m]);
      setSlots((prev) => ({ ...prev, [m.id]: s }));
      setCur(index);
      setViewPref(null);
      bumpRev(rev);
      toast(`${withObject(period(index, index + 1))} 추가했어요`);
    } else if (isStale(res) && !replay) {
      conflict(res, () => void latest.current?.onAdd(true));
    } else {
      toast(res.reason === "too_many_matches" ? reasonCopy("too_many_matches", { unit }) : res.reason === "stale" ? SAVE_RELOADED : SAVE_FAILED);
      if (res.reason === "stale") refreshWhenOnline();
    }
    setBusy(false);
  };

  // 쿼터(id)를 지운다. 성공하면 앞 쿼터(첫 쿼터였으면 같은 자리의 새 쿼터)를 고른다
  const deleteById = async (id: string, replay = false) => {
    if (busy && !replay) return;
    const index = Math.max(0, matches.findIndex((m) => m.id === id));
    const label = period(index);
    setBusy(true);
    if (!(await flushFirst())) {
      setBusy(false);
      return;
    }
    const res = await attempt(versions.enqueue((v) => deleteMatch(id, v.game), (r, sent) => versions.forGame(r, sent)));
    if (!res) {
      // 끊겨서 보내지 못했다(시트는 닫지 않아 다시 누를 수 있다)
      setBusy(false);
      return;
    }
    if (res.ok) {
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
      conflict(res, () => void latest.current?.deleteById(id, true));
    } else {
      toast(res.reason === "last_match" ? LAST_MATCH : DELETE_FAILED);
      // 다른 사람이 먼저 지웠거나 쿼터가 바뀌었다. 서버 값을 다시 받는다
      refreshWhenOnline();
    }
    setDeleteOpen(false);
    setBusy(false);
  };
  const onDelete = () => {
    if (match) void deleteById(match.id);
  };

  // 쿼터 순서를 바꾼다. 배치는 쿼터(id)에 붙어 함께 움직이고, 고른 쿼터도 id로 계속 고른다.
  // 실패 문구를 돌려주면 시트에 보여준다(null이면 성공 또는 시트를 닫은 경우)
  const onReorder = async (ids: string[], replay = false): Promise<string | null> => {
    // 시트가 busy 동안 [저장]을 막는다(여기는 겹친 호출만 막는 안전장치)
    if (busy && !replay) return reasonCopy("unknown", { fallback: SAVE_FAILED });
    const selected = match?.id;
    setBusy(true);
    if (!(await flushFirst())) {
      setBusy(false);
      return null;
    }
    const res = await attempt(versions.enqueue((v) => reorderMatches(gameId, ids, v.game), (r, sent) => versions.forGame(r, sent)));
    let message: string | null = null;
    if (!res) {
      // 끊겨서 보내지 못했다(시트는 그대로 두어 다시 저장할 수 있다)
    } else if (res.ok) {
      const byId = new Map(matches.map((m) => [m.id, m]));
      setMatches(ids.flatMap((id) => byId.get(id) ?? []));
      if (selected) setCur(Math.max(0, ids.indexOf(selected)));
      bumpRev(res.data.draftRev);
      setOrderOpen(false);
      toast("대진 순서를 바꿨어요");
    } else if (isStale(res) && !replay) {
      setOrderOpen(false);
      conflict(res, () => void latest.current?.onReorder(ids, true));
    } else if (res.reason === "invalid_order" || res.reason === "not_found") {
      // 다른 사람이 쿼터를 더하거나 지웠다. 시트를 닫고 서버 값을 다시 받는다
      setOrderOpen(false);
      toast(reasonCopy("invalid_order", { unit }));
      refreshWhenOnline();
    } else if (replay) {
      // [다시 적용]은 시트 밖에서 보내므로 실패 문구를 토스트로 보인다
      toast(reasonCopy(res.reason, { unit, fallback: SAVE_FAILED }));
      refreshWhenOnline();
    } else {
      message = reasonCopy(res.reason, { unit, fallback: SAVE_FAILED });
    }
    setBusy(false);
    return message;
  };

  // 추첨 뒤 선수 제외. 성공하면 모든 쿼터에서 그 선수를 빼고 고른 벤치 선수를 빈자리로 올린다(고른 쿼터는 그대로)
  const excludeInfo = excludeFor ? info.get(excludeFor) : undefined;
  const exclude = async (id: string, name: string, fills: ExcludeFill[], replay = false) => {
    if (busy && !replay) return;
    setBusy(true);
    if (!(await flushFirst())) {
      setBusy(false);
      return;
    }
    const res = await attempt(versions.enqueue((v) => excludeAttendee(id, fills, v.game), (r, sent) => versions.forGame(r, sent)));
    if (!res) {
      // 끊겨서 보내지 못했다(시트는 그대로 두어 다시 누를 수 있다)
      setBusy(false);
      return;
    }
    if (res.ok) {
      setSlots((prev) => applyExclusion(prev, id, fills));
      setAttendees((prev) => prev.filter((a) => a.id !== id));
      bumpRev(res.data.draftRev);
      // 제외해도 골은 지우지 않는다(득점자 이름은 기록 그대로)
      toast(recorded.length > 0 ? `${name}님을 제외했어요 · 득점 기록은 그대로예요` : `${name}님을 제외했어요`);
    } else if (isStale(res) && !replay) {
      conflict(res, () => void latest.current?.exclude(id, name, fills, true));
    } else {
      toast(reasonCopy(res.reason, { fallback: SAVE_FAILED }));
      if (res.reason === "stale" || EXCLUDE_STALE.has(res.reason)) refreshWhenOnline();
    }
    setExcludeFor(null);
    setBusy(false);
  };
  const onExclude = (fills: ExcludeFill[]) => {
    if (excludeInfo) void exclude(excludeInfo.id, excludeInfo.name, fills);
  };

  // [다시 적용]이 부를 최신 핸들러
  useEffect(() => {
    latest.current = { reapply, copyTo, onAdd, deleteById, onReorder, exclude };
    settled.current = onSettled;
    flushed.current = onFlushed;
  });

  const onPublish = async () => {
    // 저장 중이거나 실패한 편집이 있으면 게시하지 않는다(게시본이 화면과 달라진다)
    if (publishing || save !== "saved" || blockedOffline()) return;
    setPublishing(true);
    const res = await attempt(publishGame(gameId));
    if (!res) {
      // 끊겨서 게시하지 못했다
    } else if (res.ok) {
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
            <SaveBadge state={save} count={save === "error" ? queue.failedCount : queue.size} onRetry={retry} />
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
            <Link
              href={scoreHref}
              className="mt-2 flex h-11 w-full items-center justify-center rounded-xl border border-line bg-card2 text-[13px] font-extrabold transition-transform active:scale-[0.98]"
            >
              득점 기록 →
            </Link>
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
        <div className="mb-4 break-keep text-[14px]">
          <p className="text-sub">이 {unit} 배치도 함께 지워져요</p>
          {match && (goalCounts[match.id] ?? 0) > 0 && (
            <p className="mt-1 font-bold">기록된 득점 {goalCounts[match.id]}개도 함께 지워져요</p>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={() => setDeleteOpen(false)}>
            취소
          </Button>
          <Button variant="primary" className="bg-danger! text-bg!" disabled={busy} onClick={onDelete}>
            삭제
          </Button>
        </div>
      </Sheet>

      {importedUrl && (
        <LinkShareSheet
          title="보기 링크"
          description="단톡방에 올리면 누구나 로그인 없이 라인업을 볼 수 있어요."
          url={importedUrl}
          onClose={() => setImportedUrl(null)}
        />
      )}

      {orderOpen && (
        <MatchOrderSheet
          matches={matches}
          periodMode={periodMode}
          teams={teams}
          busy={busy}
          recorded={recorded}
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
          rows={excludeRows(excludeInfo.id, attendees, matches, slots, (i) => period(i), new Set(recorded))}
          unit={unit}
          busy={busy || save === "saving"}
          onClose={() => setExcludeFor(null)}
          onSubmit={onExclude}
        />
      )}
    </>
  );
}
