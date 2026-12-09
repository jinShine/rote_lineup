import { useMemo, useRef } from "react";
import type { ActionResult } from "@/lib/action-result";

// 낙관적 잠금(스펙 §9.10). 라인업 쓰기는 쿼터 version(save_slots·복사)이나 경기 version(쿼터 추가·삭제·순서·제외)을 함께 보낸다.
// 서버의 version이 다르면 stale로 거절된다. 화면은 되돌리고 서버 값을 다시 받은 뒤 [다시 적용]을 보여준다.
// version을 들고 보내는 일은 모두 이 파일의 줄(enqueue)을 거친다. 저장 큐(src/lib/offline/queue.ts)도 이 줄로 보낸다.

// stale 실패: 마지막으로 바꾼 멤버 이름(없으면 null)과 지금 서버 version(대상이 없어졌으면 null)
export type Stale = { ok: false; reason: "stale"; editor: string | null; version: number | null };
export type Versioned<T> = ActionResult<T> | Stale;

export const isStale = (r: { ok: boolean; reason?: string }): r is Stale => !r.ok && r.reason === "stale";

export function staleCopy(editor: string | null): string {
  return editor ? `방금 ${editor}님이 바꿨어요` : "방금 다른 멤버가 바꿨어요";
}

export const REAPPLY = "다시 적용";

export type Versions = { game: number; matches: Record<string, number> };

// 내 쓰기가 쿼터 version을 from → to로 올렸다(저장 큐에 줄 선 같은 쿼터 작업이 따라 올린다)
export type Advanced = (matchId: string, from: number, to: number) => void;

// 화면이 들고 있는 version. 쓰기는 한 줄로 세워 보낸다: 각 작업은 보낼 차례의 version 사본(sent)으로 보내고,
// 응답의 새 version은 줄 안(apply)에서 반영한 뒤에야 다음 작업이 보내진다. 그래야 한 사람이 빠르게 연달아 고쳐도
// 자기 저장끼리 stale이 나지 않는다(Next는 서버 액션을 하나씩 보내지만 인자는 부를 때 정해진다).
// 반영은 모두 "보낸 값 기준의 절대값"을 큰 값으로 쓴다(멱등): 응답과 서버 props(router.refresh)가 어느 순서로
// 와도 같은 결과다. version은 늘기만 하므로 늦게 온 props가 작으면 무시된다.
export function useLineupVersions(game: number, matches: Record<string, number>) {
  const ref = useRef<Versions>({ game, matches: { ...matches } });
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const listener = useRef<Advanced | null>(null);

  return useMemo(() => {
    // 렌더 중에는 ref를 읽지 않는다(메서드가 불릴 때 읽는다)
    const v = () => ref.current;
    const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
    const setMatch = (id: string, version: number | null) => {
      if (valid(version)) v().matches[id] = Math.max(v().matches[id] ?? 0, version);
    };
    const advanced = (id: string, from: number | undefined, to: number) => {
      if (valid(from) && valid(to) && to > from) listener.current?.(id, from, to);
    };
    return {
      listen(fn: Advanced | null) {
        listener.current = fn;
      },
      // 지금 아는 쿼터 version(저장 큐가 새 작업의 바탕 version으로 쓴다)
      matchVersion: (id: string) => v().matches[id] ?? 0,
      // 앞 작업(반영까지)이 끝난 뒤 지금 version 사본으로 send를 보내고, 응답을 apply로 반영한 뒤 끝난다
      enqueue<T>(send: (sent: Versions) => Promise<T>, apply: (res: T, sent: Versions) => void): Promise<T> {
        const next = chain.current.then(async () => {
          const sent = structuredClone(v());
          const res = await send(sent);
          apply(res, sent);
          return res;
        });
        chain.current = next.catch(() => undefined);
        return next;
      },
      // 서버가 돌려준(또는 stale로 알려준) 새 version. 없거나 숫자가 아니면 무시한다
      setMatch,
      setGame(version: number | null) {
        if (valid(version)) v().game = Math.max(v().game, version);
      },
      // 내 작업(순서 바꾸기·제외)이 쿼터 version을 하나씩 올렸다: 보낸 값 + 1로 맞춘다.
      // 다른 사람이 먼저 올린 쿼터는 서버 값이 더 크므로 다음 저장이 stale로 알려준다
      bumpMatches(ids: string[], sent: Versions) {
        for (const id of ids) {
          if (!(id in sent.matches)) continue;
          setMatch(id, sent.matches[id] + 1);
          advanced(id, sent.matches[id], sent.matches[id] + 1);
        }
      },
      // 쿼터 version 작업(save_slots·복사)의 응답 반영: 성공이면 새 version, stale이면 지금 서버 version.
      // 성공이면 보낸 version에서 새 version으로 올렸다고 알린다(sent가 없으면 알리지 않는다)
      forMatch: (id: string) => (res: Versioned<{ version: number }>, sent?: Versions) => {
        setMatch(id, res.ok ? res.data.version : isStale(res) ? res.version : null);
        if (res.ok) advanced(id, sent?.matches[id], res.data.version);
      },
      // 경기 version 작업(쿼터 추가·삭제·순서·제외)의 응답 반영
      forGame(res: Versioned<{ gameVersion: number; bumped?: string[] }>, sent: Versions) {
        if (res.ok) {
          this.setGame(res.data.gameVersion);
          if (res.data.bumped) this.bumpMatches(res.data.bumped, sent);
        } else if (isStale(res)) this.setGame(res.version);
      },
      // 서버 props(draft_rev가 바뀌어 다시 맞출 때)
      resync(game: number, matches: Record<string, number>) {
        const now = v();
        if (valid(game)) now.game = Math.max(now.game, game);
        for (const [id, n] of Object.entries(matches)) setMatch(id, n);
      },
    };
  }, []);
}
