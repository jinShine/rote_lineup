import { useMemo, useRef } from "react";
import type { ActionResult } from "@/lib/action-result";

// 낙관적 잠금(스펙 §9.10). 라인업 쓰기는 쿼터 version(save_slots·복사)이나 경기 version(쿼터 추가·삭제·순서·제외)을 함께 보낸다.
// 서버의 version이 다르면 stale로 거절된다. 화면은 되돌리고 서버 값을 다시 받은 뒤 [다시 적용]을 보여준다.
// version을 들고 보내는 일은 모두 이 파일에서 한다(다음 작업에서 client_op_id를 붙일 곳도 여기다).

// stale 실패: 마지막으로 바꾼 멤버 이름(없으면 null)과 지금 서버 version(대상이 없어졌으면 null)
export type Stale = { ok: false; reason: "stale"; editor: string | null; version: number | null };
export type Versioned<T> = ActionResult<T> | Stale;

export const isStale = (r: { ok: boolean; reason?: string }): r is Stale => !r.ok && r.reason === "stale";

export function staleCopy(editor: string | null): string {
  return editor ? `방금 ${editor}님이 바꿨어요` : "방금 다른 멤버가 바꿨어요";
}

export const REAPPLY = "다시 적용";

export type Versions = { game: number; matches: Record<string, number> };

// 화면이 들고 있는 version. 저장은 한 줄로 세워 보낸다: 앞 저장의 응답에서 새 version을 받은 뒤 다음 저장이
// 그 값을 읽어 보낸다. 그래야 한 사람이 빠르게 연달아 고쳐도 자기 저장끼리 stale이 나지 않는다.
// (Next는 서버 액션을 하나씩 보내지만 인자는 부를 때 정해지므로, version은 보낼 차례에 읽어야 한다)
// 모든 갱신은 큰 값을 쓴다: version은 늘기만 하고, 늦게 온 서버 props가 자기 저장보다 작을 수 있다.
export function useLineupVersions(game: number, matches: Record<string, number>) {
  const ref = useRef<Versions>({ game, matches: { ...matches } });
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  return useMemo(() => {
    // 렌더 중에는 ref를 읽지 않는다(메서드가 불릴 때 읽는다)
    const v = () => ref.current;
    return {
      // 앞 쓰기가 끝난 뒤 지금 version으로 task를 보낸다
      enqueue<T>(task: (now: Versions) => Promise<T>): Promise<T> {
        const next = chain.current.then(() => task(v()));
        chain.current = next.catch(() => undefined);
        return next;
      },
      // 서버가 돌려준(또는 stale로 알려준) 새 version
      setMatch(id: string, version: number | null) {
        if (version !== null) v().matches[id] = Math.max(v().matches[id] ?? 0, version);
      },
      setGame(version: number | null) {
        if (version !== null) v().game = Math.max(v().game, version);
      },
      // 내 작업이 쿼터 version을 하나씩 올렸다(순서 바꾸기·제외). 내가 알던 값에서만 따라 올린다:
      // 이미 뒤처져 있던 쿼터(다른 사람이 바꾼 쿼터)는 그대로 두어 다음 저장이 stale로 알려준다
      bumpMatches(ids: string[]) {
        for (const id of ids) if (id in v().matches) v().matches[id] += 1;
      },
      // 서버 props(draft_rev가 바뀌어 다시 맞출 때)
      resync(game: number, matches: Record<string, number>) {
        const now = v();
        now.game = Math.max(now.game, game);
        for (const [id, n] of Object.entries(matches)) now.matches[id] = Math.max(now.matches[id] ?? 0, n);
      },
    };
  }, []);
}
