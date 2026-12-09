import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useLineupVersions, type Versions } from "@/lib/game/lineupVersions";

// 손으로 푸는 promise
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const setup = (game = 0, matches: Record<string, number> = { m0: 0, m1: 0 }) =>
  renderHook(() => useLineupVersions(game, matches)).result.current;

describe("useLineupVersions", () => {
  it("순서 바꾸기 응답보다 서버 props(+1)가 먼저 와도 쿼터 version을 두 번 올리지 않는다", async () => {
    const v = setup();
    const res = deferred<{ bumped: string[]; gameVersion: number }>();
    const sentOut = deferred<void>();
    const done = v.enqueue(
      () => {
        sentOut.resolve();
        return res.promise;
      },
      (r, sent) => {
        v.setGame(r.gameVersion);
        v.bumpMatches(r.bumped, sent);
      },
    );
    // 보낸 뒤, 서버가 커밋하고 router.refresh 결과가 응답보다 먼저 온다
    await sentOut.promise;
    v.resync(1, { m0: 1, m1: 1 });
    res.resolve({ bumped: ["m0", "m1"], gameVersion: 1 });
    await done;

    const sent: Versions[] = [];
    await v.enqueue(
      async (now) => {
        sent.push(structuredClone(now));
      },
      () => {},
    );
    expect(sent[0]).toEqual({ game: 1, matches: { m0: 1, m1: 1 } });
  });

  it("다른 사람이 먼저 올린 쿼터는 따라 올리지 않는다(다음 저장이 stale로 알려준다)", async () => {
    const v = setup(0, { m0: 0 });
    // 보낼 때 m0 = 0. 서버는 다른 사람 때문에 m0 = 1이었고 내 작업으로 2가 됐다
    await v.enqueue(
      async () => ({ bumped: ["m0"] }),
      (r, sent) => v.bumpMatches(r.bumped, sent),
    );
    const now: Versions[] = [];
    await v.enqueue(async (s) => void now.push(structuredClone(s)), () => {});
    expect(now[0].matches.m0).toBe(1);
  });

  it("응답의 version 반영은 줄 안에서 끝난다: apply에 await가 더 있어도 다음 작업은 반영된 version으로 보낸다", async () => {
    const v = setup(0, { m0: 0 });
    const seen: number[] = [];
    const first = v.enqueue(
      async (s) => {
        seen.push(s.matches.m0);
        return 1;
      },
      (n) => v.setMatch("m0", n),
    );
    // 호출 측이 결과를 받기 전에 다음 작업을 줄 세운다
    const second = v.enqueue(
      async (s) => {
        seen.push(s.matches.m0);
        return 2;
      },
      (n) => v.setMatch("m0", n),
    );
    await Promise.resolve();
    await Promise.all([first, second]);
    expect(seen).toEqual([0, 1]);
  });

  it("version이 없거나 숫자가 아니면 무시한다(NaN이 되지 않는다)", () => {
    const v = setup(3, { m0: 2 });
    v.setGame(null);
    v.setGame(undefined as unknown as number);
    v.setGame(Number.NaN);
    v.setMatch("m0", undefined as unknown as number);
    v.setMatch("m0", Number.NaN);
    return v
      .enqueue(async (s) => structuredClone(s), () => {})
      .then((s) => expect(s).toEqual({ game: 3, matches: { m0: 2 } }));
  });

  it("앞 작업이 실패해도 다음 작업은 보낸다", async () => {
    const v = setup();
    const failed = v.enqueue(async () => Promise.reject(new Error("network")), () => {});
    await expect(failed).rejects.toThrow("network");
    await expect(v.enqueue(async () => "ok", () => {})).resolves.toBe("ok");
  });
});
