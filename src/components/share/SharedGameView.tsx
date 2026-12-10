"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SharedLineup, type LineupNews, type ScoreNews } from "@/components/share/SharedLineup";
import { changedKeys, parseSharedGoals, type SharedGoals } from "@/lib/game/sharedGoals";
import { sharedFromRpc, type SharedResult } from "@/lib/game/snapshot";
import { snapshotDiff } from "@/lib/game/snapshot-diff";
import { logShareView } from "@/lib/metrics";
import { subscribeGame } from "@/lib/realtime";
import { createBrowserSupabase } from "@/lib/supabase/browser";

// 다시 읽기 사이 최소 간격(ms). 신호가 몰려도(가짜 신호 포함) 이보다 자주 읽지 않는다
const REFETCH_GAP = 1000;

type Live = { shared: SharedResult; news: LineupNews | null };
type LiveGoals = { goals: SharedGoals; news: ScoreNews | null };

// 다시 읽은 점수를 반영한다. 읽기 실패·닫힘이면 이전 점수를 둔다. 바뀐 쿼터만 "새로"(배너 없음)
function applyGoals(prev: LiveGoals, next: SharedGoals | null): LiveGoals {
  if (!next) return prev;
  const keys = changedKeys(prev.goals, next);
  if (keys.length === 0) return { goals: next, news: prev.news };
  return { goals: next, news: { id: (prev.news?.id ?? 0) + 1, keys } };
}

// 신호가 몰려도 REFETCH_GAP 간격으로 한 번씩만 run을 부른다. 도는 중에 온 요청은 끝난 뒤 한 번으로 모은다
function throttled(run: () => Promise<void>) {
  let busy = false;
  let queued = false;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pump = () => {
    if (!queued || busy || timer) return;
    const wait = last + REFETCH_GAP - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        pump();
      }, wait);
      return;
    }
    queued = false;
    busy = true;
    last = Date.now();
    void run().finally(() => {
      busy = false;
      pump();
    });
  };
  return {
    request: () => {
      queued = true;
      pump();
    },
    stop: () => {
      queued = false;
      if (timer) clearTimeout(timer);
    },
  };
}

// 지금 화면의 게시 리비전. 게시본이 없으면 -1(어떤 게시든 새것)
const revOf = (s: SharedResult) => (s.kind === "ok" ? s.rev : -1);

// 다시 읽은 결과를 지금 화면에 반영한다. 스냅샷은 통째로 바꾼다(부분·빈 스냅샷을 그리지 않는다).
// 오류·없는 링크면 이전 게시본을 그대로 둔다(저장된 "나"도 그대로 남는다). 공유 종료는 그대로 보여준다
function applyFetched(prev: Live, next: SharedResult): Live {
  const cur = prev.shared;
  if (next.kind === "ok") {
    if (cur.kind === "ok" && next.rev <= cur.rev) return prev;
    if (cur.kind !== "ok") return { shared: next, news: null };
    const { text, changed } = snapshotDiff(cur.snapshot, next.snapshot);
    // 같은 내용을 다시 게시했다: 새 게시본은 받되 배너는 띄우지 않는다(떠 있던 배너는 그대로)
    if (!text) return { shared: next, news: prev.news };
    return { shared: next, news: { id: next.rev, text, changed, by: next.snapshot.game.published_by_name ?? null } };
  }
  if (next.kind === "closed") return { shared: next, news: null };
  return prev;
}

// 보기 링크를 게시 채널(game:{token})에 붙여 둔다(스펙 §9.7).
//   * 신호 rev가 지금 리비전 이하면 무시하고, 아니면 get_shared_game으로 다시 읽는다
//   * 읽는 중에 온 신호는 모아서 끝난 뒤 한 번만, REFETCH_GAP 간격으로 읽는다
//   * 탭이 다시 보이거나 구독이 다시 연결되면(처음 연결 제외) 한 번 따라잡는다
//   * <Activity>로 숨겨지면 effect 정리로 구독을 끊고, 다시 보이면 다시 구독한다
//   * 같은 채널의 "점수 바뀜" 신호에는 get_shared_goals만 다시 읽는다(게시본은 그대로, 배너 없음)
function useLiveShared(token: string, initial: SharedResult, initialGoals: SharedGoals) {
  const [live, setLive] = useState<Live>({ shared: initial, news: null });
  const [liveGoals, setLiveGoals] = useState<LiveGoals>({ goals: initialGoals, news: null });
  // 서버가 새 props를 주면(다시 열기·돌아오기) 더 오래된 게시본이 아닐 때만 받는다
  const [seen, setSeen] = useState(initial);
  if (initial !== seen) {
    setSeen(initial);
    if (!(initial.kind === "ok" && live.shared.kind === "ok" && initial.rev <= live.shared.rev)) setLive({ shared: initial, news: null });
  }
  // 서버가 준 점수는 그대로 받는다(점수는 리비전이 없다. 바뀐 쿼터는 "새로")
  const [seenGoals, setSeenGoals] = useState(initialGoals);
  if (initialGoals !== seenGoals) {
    setSeenGoals(initialGoals);
    setLiveGoals((prev) => applyGoals(prev, initialGoals));
  }

  const revRef = useRef(revOf(initial));
  useEffect(() => {
    revRef.current = Math.max(revRef.current, revOf(live.shared));
  }, [live.shared]);
  // 한 번이라도 구독된 적이 있는지(Activity로 숨겼다 다시 보일 때도 유지된다)
  const subscribedBefore = useRef(false);

  const listening = live.shared.kind === "ok" || live.shared.kind === "unpublished";
  useEffect(() => {
    if (!listening) return;
    const supabase = createBrowserSupabase();
    let alive = true;
    let busy = false;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 기다리는 요청. rev null은 "무조건 한 번"
    let queued: { rev: number | null } | null = null;

    const load = async (): Promise<SharedResult> => {
      try {
        return sharedFromRpc(await supabase.rpc("get_shared_game", { p_token: token }));
      } catch {
        return { kind: "error" };
      }
    };

    // 점수 다시 읽기(게시본과 따로 간격을 둔다)
    const goals = throttled(async () => {
      let next: SharedGoals | null = null;
      try {
        const { data, error } = await supabase.rpc("get_shared_goals", { p_token: token });
        if (!error) next = parseSharedGoals(data);
      } catch {
        // 연결 오류: 이전 점수를 둔다
      }
      if (alive) setLiveGoals((prev) => applyGoals(prev, next));
    });

    const pump = () => {
      if (!queued || busy || timer) return;
      if (queued.rev !== null && queued.rev <= revRef.current) {
        queued = null;
        return;
      }
      const wait = last + REFETCH_GAP - Date.now();
      if (wait > 0) {
        timer = setTimeout(() => {
          timer = undefined;
          pump();
        }, wait);
        return;
      }
      queued = null;
      busy = true;
      last = Date.now();
      void load().then((res) => {
        busy = false;
        if (!alive) return;
        if (res.kind === "ok") {
          revRef.current = Math.max(revRef.current, res.rev);
          // 새 게시본(다시 추첨 등)이면 쿼터 key가 바뀌었을 수 있어 점수도 맞춘다
          goals.request();
        }
        setLive((prev) => applyFetched(prev, res));
        pump();
      });
    };

    const request = (rev: number | null) => {
      if (rev !== null && rev <= revRef.current) return;
      queued = queued === null ? { rev } : { rev: rev === null || queued.rev === null ? null : Math.max(rev, queued.rev) };
      pump();
    };

    const unsubscribe = subscribeGame(supabase, token, {
      onPublished: (rev) => request(rev),
      onScored: () => goals.request(),
      onSubscribed: () => {
        if (subscribedBefore.current) {
          request(null);
          goals.request();
        }
        subscribedBefore.current = true;
      },
    });
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      request(null);
      goals.request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      goals.stop();
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token, listening]);

  const dismiss = () => setLive((prev) => ({ ...prev, news: null }));
  return { shared: live.shared, news: live.news, dismiss, goals: liveGoals.goals, scoreNews: liveGoals.news };
}

const NO_GOALS: SharedGoals = {};

// 보기 링크 화면: get_shared_game 결과 상태별로 그린다. 게시되면 새로고침 없이 바뀐다
// goals: 서버에서 읽은 첫 점수(get_shared_goals). 골은 게시 없이 바로 반영된다
export function SharedGameView({
  token,
  shared: initial,
  goals: initialGoals = NO_GOALS,
}: {
  token: string;
  shared: SharedResult;
  goals?: SharedGoals;
}) {
  const { shared, news, dismiss, goals, scoreNews } = useLiveShared(token, initial, initialGoals);
  // 게시된 링크를 열었을 때만 열람을 기록한다(같은 기기·날짜 중복은 logShareView가 거른다). 렌더를 기다리지 않는다
  const published = shared.kind === "ok";
  useEffect(() => {
    if (published) void logShareView(token);
  }, [published, token]);
  if (shared.kind === "ok") {
    return (
      <SharedLineup
        token={token}
        teamName={shared.teamName}
        snapshot={shared.snapshot}
        news={news}
        onDismissNews={dismiss}
        goals={goals}
        scoreNews={scoreNews}
      />
    );
  }
  if (shared.kind === "closed") return <Notice title="운영자가 공유를 종료했어요" />;
  if (shared.kind === "unpublished") return <Notice title="아직 게시된 라인업이 없어요" body="운영자가 게시하면 이 링크에서 볼 수 있어요." />;
  if (shared.kind === "error") return <Notice title="잠시 연결이 어려워요" body="잠시 후 다시 열어주세요" retry />;
  return <Notice title="링크를 찾을 수 없어요" body="주소가 맞는지 운영자에게 확인해주세요." />;
}

function Notice({ title, body, retry = false }: { title: string; body?: string; retry?: boolean }) {
  const router = useRouter();
  return (
    <div className="flex flex-1 flex-col px-[22px] pb-[30px] pt-16 text-center">
      <h1 className="text-[22px] font-extrabold leading-[1.35] tracking-[-0.5px]">{title}</h1>
      {body && <p className="mt-2.5 text-sm leading-[1.6] text-sub">{body}</p>}
      {retry ? (
        // 서버에서 게시본을 다시 읽는다
        <button
          type="button"
          onClick={() => router.refresh()}
          className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] bg-lime px-6 text-sm font-extrabold text-bg"
        >
          다시 열기
        </button>
      ) : (
        <Link
          href="/"
          className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] border border-line bg-card2 px-6 text-sm font-extrabold"
        >
          로테 홈으로
        </Link>
      )}
    </div>
  );
}
