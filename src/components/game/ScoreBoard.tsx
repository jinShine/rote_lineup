"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Header } from "@/components/ui/Header";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { useToast } from "@/components/ui/Toast";
import { QuarterBar } from "@/components/game/QuarterBar";
import { SaveBadge, type SaveState } from "@/components/game/SaveBadge";
import { ScorerSheet } from "@/components/game/ScorerSheet";
import { addGoal, markDraw, voidGoal } from "@/features/games/score-actions";
import type { PeriodMode } from "@/lib/game/formats";
import { ago, chipScore, matchScore, type ScoredMatch } from "@/lib/game/score";
import { useServerRev } from "@/lib/game/useServerRev";
import { GoalQueue, type GoalSettled, type QueuedGoal } from "@/lib/offline/goalQueue";
import { openGoalStore } from "@/lib/offline/queue";
import { reasonCopy } from "@/lib/reason-copy";
import { subscribeGame } from "@/lib/realtime";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { TEAM_COLORS, type TeamLabel } from "@/lib/teamColors";
import type { SupabaseClient } from "@supabase/supabase-js";

export type GoalView = {
  id: string;
  matchId: string;
  side: TeamLabel;
  scorerName: string | null;
  recordedByName: string | null;
  createdAt: string;
  voided: boolean;
  maybeDuplicate: boolean;
  // 골 큐 작업 id(client_op_id). 큐에 남은 작업이 이미 서버에 반영됐는지 맞춰 보는 데 쓴다
  clientOpId: string;
};

type ScoreMatch = { id: string; home: TeamLabel; away: TeamLabel; homeSideId: string; awaySideId: string; drawMarked: boolean };

type Props = {
  gameId: string;
  teamId: string;
  periodMode: PeriodMode;
  matches: ScoreMatch[];
  // 추첨된 참석자(제외자 포함: 옛 골의 득점자일 수 있다)
  players: { id: string; name: string; label: TeamLabel; excluded: boolean }[];
  // 쿼터별 선수 역할(matchId → attendeeId → field·bench)
  roles: Record<string, Record<string, "field" | "bench">>;
  // 만든 순서(오래된 것 먼저)
  goals: GoalView[];
  // draft_rev + score_rev. 바뀌면 서버 골·무승부 표시로 다시 맞춘다
  serverRev: number;
  // draft_rev(라인업 리비전). 다시 읽은 값이 이것과 다르면 라인업이 바뀐 것이라 페이지를 새로 받는다
  draftRev: number;
  shareToken: string;
  resultHref: string;
};

type QueueView = { size: number; flushing: boolean; failedCount: number; ops: readonly QueuedGoal[] };

const OFFLINE = "연결이 끊겼어요. 다시 연결되면 해주세요";
const STASHED = "연결이 끊겨 기기에 보관했어요. 연결되면 다시 보내요";
const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해주세요.";
// "{기록자}님 기록 · {ago}"를 다시 그리는 간격
const TICK_MS = 30_000;
// 저장된 내 골을 서버 값에 아직 없어도 지키는 시간. 내 저장보다 먼저 시작한 새로고침이 늦게 도착해도
// 골이 잠깐 사라지지 않게 한다(그 뒤에도 서버에 없으면 다시 추첨 등으로 지워진 것으로 본다)
const KEEP_SAVED_MS = 15_000;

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

// 30초마다 바뀌는 지금 시각. 서버 렌더·하이드레이션에서는 null(시각이 달라 글자가 어긋나지 않게)
const subscribeTick = (cb: () => void) => {
  const id = setInterval(cb, TICK_MS);
  return () => clearInterval(id);
};
const tickBucket = () => Math.floor(Date.now() / TICK_MS);
function useNow(): Date | null {
  const bucket = useSyncExternalStore<number | null>(subscribeTick, tickBucket, () => null);
  return bucket === null ? null : new Date();
}

const drawnOf = (matches: ScoreMatch[]) => Object.fromEntries(matches.map((m) => [m.id, m.drawMarked]));

type GoalRow = {
  id: string;
  match_id: string;
  side_id: string;
  scorer_name_snapshot: string | null;
  recorded_by_name: string | null;
  maybe_duplicate: boolean;
  created_at: string;
  voided_at: string | null;
  client_op_id: string;
};
type ServerScores = { draftRev: number | null; goals: GoalRow[]; drawn: Record<string, boolean> };

// 골·무승부 표시·라인업 리비전을 브라우저 클라이언트로 읽는다(RLS: 멤버만). 읽지 못하면 null(화면은 지금 값을 둔다)
async function fetchScores(supabase: SupabaseClient, gameId: string): Promise<ServerScores | null> {
  try {
    const [game, goals, matches] = await Promise.all([
      supabase.from("games").select("draft_rev").eq("id", gameId).maybeSingle(),
      supabase
        .from("goals")
        .select("id, match_id, side_id, scorer_name_snapshot, recorded_by_name, maybe_duplicate, created_at, voided_at, client_op_id")
        .eq("game_id", gameId)
        .order("created_at")
        .order("id"),
      supabase.from("matches").select("id, draw_marked").eq("game_id", gameId),
    ]);
    if (game.error || goals.error || matches.error || !goals.data || !matches.data) return null;
    return {
      draftRev: (game.data as { draft_rev: number } | null)?.draft_rev ?? null,
      goals: goals.data as GoalRow[],
      drawn: Object.fromEntries((matches.data as { id: string; draw_marked: boolean }[]).map((m) => [m.id, m.draw_marked])),
    };
  } catch {
    return null;
  }
}

// 득점 기록 화면(설계 §5.2, 프로토타입 v3 goal). 골 추가는 항상 기기 큐를 거쳐 끊겨도 잃지 않는다
export function ScoreBoard(props: Props) {
  const { gameId, teamId, periodMode, matches, players, roles, shareToken, resultHref } = props;
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const now = useNow();

  const [cur, setCur] = useState(0);
  const [goals, setGoals] = useState(props.goals);
  const [drawn, setDrawn] = useState<Record<string, boolean>>(() => drawnOf(props.matches));
  const [team, setTeam] = useState<TeamLabel | null>(null);
  // 진행 중인 무효·복구·무승부 표시 수
  const [busyCount, setBusyCount] = useState(0);
  const setBusy = (on: boolean) => setBusyCount((c) => Math.max(0, c + (on ? 1 : -1)));
  const [queue, setQueue] = useState<QueueView>({ size: 0, flushing: false, failedCount: 0, ops: [] });

  // 다시 맞출 때 고른 쿼터를 id로 지킨다(지워졌으면 가까운 자리)
  const selectedId = matches[cur]?.id;
  // 이 화면에서 저장한 골 id → 저장한 시각
  const savedAt = useRef(new Map<string, number>());
  // 서버 골·무승부 표시로 맞춘다. 막 저장한 내 골은 서버 값에 아직 없어도 잠시 지킨다
  const applyServer = (serverGoals: GoalView[], serverDrawn: Record<string, boolean>) => {
    const known = new Set(serverGoals.map((g) => g.id));
    const t = Date.now();
    for (const [id, at] of savedAt.current) if (known.has(id) || t - at > KEEP_SAVED_MS) savedAt.current.delete(id);
    setGoals((prev) => [...serverGoals, ...prev.filter((g) => savedAt.current.has(g.id) && !known.has(g.id))]);
    setDrawn(serverDrawn);
  };
  useServerRev(props.serverRev, () => {
    applyServer(props.goals, drawnOf(props.matches));
    const kept = selectedId ? props.matches.findIndex((m) => m.id === selectedId) : -1;
    setCur((c) => (kept >= 0 ? kept : Math.min(c, Math.max(0, props.matches.length - 1))));
  });
  const match = matches[Math.min(cur, matches.length - 1)];

  // 다른 화면으로 가서 이 화면이 숨겨지면(Activity) 득점자 시트를 닫는다
  useLayoutEffect(() => () => setTeam(null), []);

  // 서버 골·무승부 표시를 다시 읽는다. router.refresh는 쓰지 않는다: 도는 중에 연결이 끊기면 Next가 브라우저 이동으로
  // 넘어가 오프라인 오류 화면이 뜬다. 브라우저 클라이언트로 읽고, 실패하면 지금 값을 둔다(다시 연결되면 큐 flush·구독
  // 재연결이 다시 부른다). 라인업이 바뀌었을 때(draft_rev)만 페이지를 새로 받는다(쿼터·선수가 달라졌다)
  const fetchSeq = useRef(0);
  const draftRevRef = useRef(props.draftRev);
  useEffect(() => {
    draftRevRef.current = props.draftRev;
  }, [props.draftRev]);
  const resync = async () => {
    if (!navigator.onLine) return;
    const mine = ++fetchSeq.current;
    const res = await fetchScores(createBrowserSupabase(), gameId);
    // 실패했거나 더 나중에 시작한 읽기가 있으면 버린다(늦게 도착한 옛 값이 새 값을 덮지 않게)
    if (!res || mine !== fetchSeq.current) return;
    applyServer(
      res.goals.flatMap((g) => {
        const side = labelOfSide(g.match_id, g.side_id);
        return side
          ? [
              {
                id: g.id,
                matchId: g.match_id,
                side,
                scorerName: g.scorer_name_snapshot,
                recordedByName: g.recorded_by_name,
                createdAt: g.created_at,
                voided: g.voided_at !== null,
                maybeDuplicate: g.maybe_duplicate,
                clientOpId: g.client_op_id,
              },
            ]
          : [];
      }),
      res.drawn,
    );
    if (res.draftRev !== null && res.draftRev !== draftRevRef.current && navigator.onLine) router.refresh();
  };
  const reread = () => void resync();

  // ───── 골 큐 ─────
  const queueRef = useRef<GoalQueue | null>(null);
  // 끊긴 동안 보관한 골(다시 보내지면 "보관해 둔 n건"으로 한 번에 알린다)
  const stashed = useRef(new Set<string>());
  const stashedSaved = useRef(0);
  const savedAny = useRef(false);
  const settled = useRef<(s: GoalSettled) => void>(() => {});
  const flushed = useRef<() => void>(() => {});
  const resynced = useRef<() => void>(() => {});
  const getQueue = () => {
    if (queueRef.current) return queueRef.current;
    const q = new GoalQueue({
      gameId,
      store: openGoalStore(),
      isOnline: () => navigator.onLine,
      send: (op) => addGoal({ matchId: op.matchId, sideId: op.sideId, scorerId: op.scorerId, clientOpId: op.clientOpId }),
      onSettled: (s) => settled.current(s),
      onChange: () => {
        setQueue({ size: q.size, flushing: q.flushing, failedCount: q.failedCount, ops: [...q.list()] });
        if (!q.flushing) flushed.current();
      },
    });
    queueRef.current = q;
    return q;
  };

  const labelOfSide = (matchId: string, sideId: string): TeamLabel | null => {
    const m = matches.find((x) => x.id === matchId);
    if (!m) return null;
    return sideId === m.homeSideId ? m.home : sideId === m.awaySideId ? m.away : null;
  };

  const onSettled = (s: GoalSettled) => {
    const { op } = s;
    const wasStashed = stashed.current.delete(op.clientOpId);
    if (s.kind === "rejected") {
      toast(reasonCopy(s.reason, { fallback: SAVE_FAILED }));
      savedAny.current = true;
      return;
    }
    savedAny.current = true;
    const side = labelOfSide(op.matchId, op.sideId);
    // 새로고침이 오기 전까지 목록·점수에서 사라지지 않게 서버 골로 옮겨 둔다
    if (side) {
      savedAt.current.set(s.goalId, Date.now());
      setGoals((prev) =>
        prev.some((g) => g.id === s.goalId)
          ? prev
          : [
              ...prev,
              {
                id: s.goalId,
                matchId: op.matchId,
                side,
                scorerName: op.scorerName,
                recordedByName: null,
                clientOpId: op.clientOpId,
                createdAt: new Date(op.createdAt).toISOString(),
                voided: false,
                maybeDuplicate: false,
              },
            ],
      );
    }
    if (wasStashed) stashedSaved.current += 1;
    else if (side) toast(`${side}팀 골${op.scorerName ? ` · ${op.scorerName}` : ""}`);
  };

  // 큐를 다 보냈다(또는 멈췄다): 보관했던 골을 한 번에 알리고, 서버 값(중복 표시·기록자)을 한 번 다시 받는다
  const onFlushed = () => {
    if (stashedSaved.current > 0) {
      toast(`보관해 둔 ${stashedSaved.current}건을 저장했어요`);
      stashedSaved.current = 0;
    }
    if (savedAny.current) {
      savedAny.current = false;
      reread();
    }
  };

  useEffect(() => {
    settled.current = onSettled;
    flushed.current = onFlushed;
    resynced.current = reread;
  });

  // 화면에 들어오면 남은 골을 불러와 보내고, 다시 연결되면 또 보낸다
  useEffect(() => {
    const q = getQueue();
    void q.restore().then((loaded) => {
      for (const op of loaded) stashed.current.add(op.clientOpId);
      void q.flush();
    });
    const onOnline = () => void q.flush();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // 큐는 화면마다 하나(getQueue는 처음 한 번 만든다). 화면에 들어올 때만 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 다른 멤버의 기록("scored" 신호)이 오면 서버 값을 다시 읽는다. 다시 연결되면 놓친 기록을 따라잡는다
  const subscribedBefore = useRef(false);
  useEffect(() => {
    // 최신 렌더의 reread를 부른다(효과는 토큰이 바뀔 때만 다시 구독한다)
    const again = () => resynced.current();
    const unsubscribe = subscribeGame(createBrowserSupabase(), shareToken, {
      onScored: again,
      onSubscribed: () => {
        if (subscribedBefore.current) again();
        subscribedBefore.current = true;
      },
    });
    return unsubscribe;
  }, [shareToken]);

  // ───── 화면 값 ─────
  // 큐에 남은 골 중 이미 서버 골로 보이는 것(반영됐는데 응답을 잃은 작업)은 빼고 서버 골로만 센다.
  // 큐는 다음에 같은 id로 다시 보내 서버가 같은 골 id를 돌려주면 그때 빠진다
  const serverOps = new Set(goals.map((g) => g.clientOpId));
  const pending = queue.ops.filter((op) => !serverOps.has(op.clientOpId));
  const scored = (m: ScoreMatch): ScoredMatch => ({
    home: m.home,
    away: m.away,
    drawMarked: drawn[m.id] ?? false,
    goals: [
      ...goals.filter((g) => g.matchId === m.id).map((g) => ({ side: g.side, scorerName: g.scorerName, voided: g.voided })),
      ...pending.flatMap((op) => {
        const side = op.matchId === m.id ? labelOfSide(op.matchId, op.sideId) : null;
        return side ? [{ side, scorerName: op.scorerName, voided: false }] : [];
      }),
    ],
  });
  const scores = matches.map((m) => chipScore(scored(m)));

  const busy = busyCount > 0;
  const save: SaveState =
    busy || queue.flushing ? "saving" : queue.size === 0 ? "saved" : !online ? "offline" : queue.failedCount > 0 ? "error" : "saving";

  // ───── 쓰기 ─────
  const pick = (scorer: { id: string; name: string } | null) => {
    if (!match || !team) return;
    const sideId = team === match.home ? match.homeSideId : match.awaySideId;
    setTeam(null);
    const q = getQueue();
    const op = q.add({ matchId: match.id, sideId, scorerId: scorer?.id ?? null, scorerName: scorer?.name ?? null });
    // 골이 생기면 서버가 무승부 표시를 지운다
    setDrawn((prev) => ({ ...prev, [match.id]: false }));
    if (!navigator.onLine) {
      stashed.current.add(op.clientOpId);
      toast(STASHED);
      return;
    }
    void q.flush().then(() => {
      // 연결은 있다는데 보내지 못했다(신호 약함 등): 보관했다고 알린다
      if (q.list().some((o) => o.clientOpId === op.clientOpId) && !stashed.current.has(op.clientOpId)) {
        stashed.current.add(op.clientOpId);
        toast(STASHED);
      }
    });
  };

  // 무효·복구·무승부 표시는 큐에 넣지 않는다: 바로 보내고, 실패하면 되돌린다
  const send = async (apply: () => void, revert: () => void, call: () => Promise<{ ok: boolean; reason?: string }>) => {
    if (!navigator.onLine) {
      toast(OFFLINE);
      return;
    }
    apply();
    setBusy(true);
    let res: { ok: boolean; reason?: string } | null;
    try {
      res = await call();
    } catch {
      res = null;
    }
    setBusy(false);
    if (res?.ok) {
      reread();
      return;
    }
    revert();
    toast(res ? reasonCopy(res.reason ?? "unknown", { fallback: SAVE_FAILED }) : OFFLINE);
    if (res) reread();
  };

  const toggleVoid = (g: GoalView) => {
    const setVoided = (v: boolean) => setGoals((prev) => prev.map((x) => (x.id === g.id ? { ...x, voided: v } : x)));
    void send(
      () => setVoided(!g.voided),
      () => setVoided(g.voided),
      () => voidGoal(g.id, !g.voided),
    );
  };

  const setDraw = (on: boolean) => {
    if (!match) return;
    const id = match.id;
    void send(
      () => setDrawn((prev) => ({ ...prev, [id]: on })),
      () => setDrawn((prev) => ({ ...prev, [id]: !on })),
      () => markDraw(id, on),
    );
  };

  // ───── 그리기 ─────
  const backHref = `/t/${teamId}/g/${gameId}/lineup`;
  const s = match ? matchScore(scored(match)) : null;
  const feed = match
    ? [
        // 아직 보내지 못한 골이 맨 위(새것 먼저)
        ...[...pending]
          .filter((op) => op.matchId === match.id)
          .reverse()
          .flatMap((op) => {
            const side = labelOfSide(op.matchId, op.sideId);
            return side ? [{ kind: "pending" as const, key: op.clientOpId, side, scorerName: op.scorerName, createdAt: new Date(op.createdAt).toISOString() }] : [];
          }),
        ...goals
          .filter((g) => g.matchId === match.id)
          .reverse()
          .map((g) => ({ kind: "server" as const, key: g.id, goal: g })),
      ]
    : [];
  const liveCount = match ? scored(match).goals.filter((g) => !g.voided).length : 0;
  const drawMarked = match ? (drawn[match.id] ?? false) : false;

  const sheetPlayers = (label: TeamLabel) => {
    const mine = players.filter((p) => p.label === label && !p.excluded);
    const r = match ? (roles[match.id] ?? {}) : {};
    return {
      field: mine.filter((p) => r[p.id] === "field").map(({ id, name }) => ({ id, name })),
      bench: mine.filter((p) => r[p.id] !== "field").map(({ id, name }) => ({ id, name })),
    };
  };
  const meta = (by: string | null, at: string) => {
    const when = now ? ago(at, now) : "";
    return by ? `${by}님 기록${when ? ` · ${when}` : ""}` : when;
  };

  return (
    <>
      <Header title="득점 기록" backHref={backHref} />
      <div className="flex-1 px-[18px] pb-[120px]">
        <QuarterBar matches={matches} current={cur} periodMode={periodMode} onSelect={setCur} scores={scores} />

        <div className="flex justify-center">
          <SaveBadge state={save} count={save === "error" ? queue.failedCount : queue.size} onRetry={() => void getQueue().flush()} />
        </div>

        {match && (
          <>
            <div className="py-[18px]">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-[18px] text-[13px] font-extrabold">
                <span className="flex items-center justify-center gap-1.5">
                  <TeamBadge label={match.home} />
                  {match.home}팀
                </span>
                <span aria-hidden="true" />
                <span className="flex items-center justify-center gap-1.5">
                  {match.away}팀
                  <TeamBadge label={match.away} />
                </span>
              </div>
              <p
                data-testid="score"
                className="m-0 grid grid-cols-[1fr_auto_1fr] items-center gap-x-[18px] text-center font-black tabular-nums leading-none"
              >
                <span className="text-[64px] tracking-[-3px]">{s?.home ?? 0}</span>{" "}
                <span className="text-[40px] font-extrabold text-mute">:</span>{" "}
                <span className="text-[64px] tracking-[-3px]">{s?.away ?? 0}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[match.home, match.away].map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setTeam(label)}
                  style={{ borderColor: TEAM_COLORS[label] }}
                  className="flex h-[88px] flex-col items-center justify-center gap-1 rounded-[20px] border-2 bg-card2 text-[17px] font-black active:scale-[0.98]"
                >
                  <span className="flex items-center gap-1.5">
                    ＋ <TeamBadge label={label} size="lg" /> 골
                  </span>
                  <small className="text-[11px] font-bold text-sub">득점자 고르기</small>
                </button>
              ))}
            </div>

            {liveCount === 0 &&
              (drawMarked ? (
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <Chip>0:0 무승부로 기록됨</Chip>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDraw(false)}>
                    취소
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" size="sm" className="mt-2.5 w-full" disabled={busy} onClick={() => setDraw(true)}>
                  0:0 무승부로 기록
                </Button>
              ))}

            <h2 className="mb-2 mt-[18px] text-xs font-bold text-sub">기록</h2>
            {feed.length === 0 ? (
              <p className="py-3.5 text-sm text-sub">아직 기록이 없어요</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {feed.map((row) => {
                  const g = row.kind === "server" ? row.goal : null;
                  const side = g ? g.side : row.kind === "pending" ? row.side : "A";
                  const scorer = g ? g.scorerName : row.kind === "pending" ? row.scorerName : null;
                  const voided = g?.voided ?? false;
                  return (
                    <li key={row.key} className="flex items-center gap-2.5 border-b border-line py-3 text-sm">
                      <div className={`flex min-w-0 flex-1 items-center gap-2.5 ${voided ? "opacity-50" : ""}`}>
                        <TeamBadge label={side} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <b className={voided ? "line-through" : ""}>{scorer ?? "득점자 모름"}</b>
                            <span className={`text-xs text-sub ${voided ? "line-through" : ""}`}>{side}팀</span>
                            {voided && <Tag tone="void">무효</Tag>}
                            {g?.maybeDuplicate && !voided && <Tag tone="warn">중복일 수 있어요</Tag>}
                            {row.kind === "pending" && <Tag tone="danger">전송 대기</Tag>}
                          </div>
                          <div className="mt-0.5 text-xs text-sub">
                            {g ? meta(g.recordedByName, g.createdAt) : row.kind === "pending" ? meta(null, row.createdAt) : ""}
                          </div>
                        </div>
                      </div>
                      {g && (
                        <Button variant="secondary" size="sm" className="shrink-0" disabled={busy} onClick={() => toggleVoid(g)}>
                          {g.voided ? "복구" : "무효"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        <Link
          href={resultHref}
          className="flex h-[54px] w-full items-center justify-center rounded-2xl border border-line bg-card2 text-base font-extrabold text-text transition-transform active:scale-[0.98]"
        >
          결과 보기 →
        </Link>
      </div>

      {team && match && <ScorerSheet team={team} {...sheetPlayers(team)} onPick={pick} onClose={() => setTeam(null)} />}
    </>
  );
}

const TAG_TONES = {
  warn: "bg-warn/15 text-warn",
  danger: "bg-danger/15 text-danger",
  void: "border border-line bg-card2 text-sub",
};

// 상태 글자(색만으로 상태를 알리지 않는다)
function Tag({ tone, children }: { tone: keyof typeof TAG_TONES; children: string }) {
  return <span className={`rounded-md px-[7px] py-[3px] text-[10px] font-extrabold ${TAG_TONES[tone]}`}>{children}</span>;
}
