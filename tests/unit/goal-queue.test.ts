import { describe, expect, it, vi } from "vitest";
import { GoalQueue, type GoalSettled, type QueuedGoal } from "@/lib/offline/goalQueue";
import { memoryStore, openGoalStore, openQueueStore, resetQueueStoreForTests, type QueueStore } from "@/lib/offline/queue";
import type { ActionResult } from "@/lib/action-result";

type GoalResult = ActionResult<{ goalId: string }>;

// 서버 흉내: client_op_id가 이미 반영됐으면 같은 goalId를 돌려준다. online=false면 TypeError
function fakeServer() {
  const applied = new Map<string, string>();
  const state = { online: true };
  const send = vi.fn(async (op: QueuedGoal): Promise<GoalResult> => {
    if (!state.online) throw new TypeError("Failed to fetch");
    const done = applied.get(op.clientOpId);
    if (done) return { ok: true, data: { goalId: done } };
    const goalId = `goal-${applied.size + 1}`;
    applied.set(op.clientOpId, goalId);
    return { ok: true, data: { goalId } };
  });
  return { send, applied, state };
}

let seq = 0;
function makeQueue(
  send: (op: QueuedGoal) => Promise<GoalResult>,
  opts: { store?: QueueStore<QueuedGoal>; online?: () => boolean; gameId?: string; now?: () => number } = {},
) {
  const settled: GoalSettled[] = [];
  const q = new GoalQueue({
    gameId: opts.gameId ?? "g1",
    store: opts.store ?? memoryStore<QueuedGoal>(),
    send,
    isOnline: opts.online ?? (() => true),
    onSettled: (s) => settled.push(s),
    newId: () => `op-${++seq}`,
    now: opts.now,
  });
  return { q, settled };
}

const goal = (matchId: string, scorerId: string | null = "a1") => ({
  matchId,
  sideId: "s1",
  scorerId,
  scorerName: scorerId ? "김민수" : null,
});

describe("GoalQueue", () => {
  it("GoalQueue sends FIFO one at a time", async () => {
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const send = vi.fn(async (op: QueuedGoal): Promise<GoalResult> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(op.matchId);
      await new Promise((r) => setTimeout(r, 0));
      inFlight--;
      return { ok: true, data: { goalId: `g-${op.clientOpId}` } };
    });
    const { q, settled } = makeQueue(send);
    q.add(goal("m0"));
    q.add(goal("m1"));
    q.add(goal("m0", null));
    await q.flush();
    expect(order).toEqual(["m0", "m1", "m0"]);
    expect(maxInFlight).toBe(1);
    expect(q.size).toBe(0);
    expect(settled.map((s) => s.kind)).toEqual(["saved", "saved", "saved"]);
  });

  it("GoalQueue does not merge goals for the same match", () => {
    const { q } = makeQueue(fakeServer().send, { online: () => false });
    const a = q.add(goal("m0"));
    const b = q.add(goal("m0"));
    expect(q.size).toBe(2);
    expect(a.clientOpId).not.toBe(b.clientOpId);
  });

  it("GoalQueue resends same id after network failure", async () => {
    const server = fakeServer();
    // 첫 전송: 서버에는 반영됐지만 응답을 잃었다
    server.send.mockImplementationOnce(async (op) => {
      server.applied.set(op.clientOpId, "goal-lost");
      throw new TypeError("Failed to fetch");
    });
    const { q, settled } = makeQueue(server.send);
    q.add(goal("m0"));
    await q.flush();
    expect(q.size).toBe(1);
    expect(q.failedCount).toBe(1);
    expect(q.list()[0].sent).toBe(true);
    await q.flush();
    expect(server.send).toHaveBeenCalledTimes(2);
    expect(server.send.mock.calls[1][0].clientOpId).toBe(server.send.mock.calls[0][0].clientOpId);
    expect(q.size).toBe(0);
    expect(q.failedCount).toBe(0);
    expect(settled).toEqual([expect.objectContaining({ kind: "saved", goalId: "goal-lost" })]);
  });

  it("GoalQueue keeps ops while offline", async () => {
    const server = fakeServer();
    const { q } = makeQueue(server.send, { online: () => false });
    q.add(goal("m0"));
    await q.flush();
    expect(server.send).toHaveBeenCalledTimes(0);
    expect(q.size).toBe(1);
  });

  it("GoalQueue keeps op on retryable unknown rejection", async () => {
    const send = vi.fn(async (): Promise<GoalResult> => ({ ok: false, reason: "unknown" }));
    const { q, settled } = makeQueue(send);
    q.add(goal("m0"));
    await q.flush();
    expect(q.size).toBe(1);
    expect(q.failedCount).toBe(1);
    expect(settled).toEqual([]);
  });

  it("GoalQueue drops rejected op and reports reason", async () => {
    const send = vi.fn(async (): Promise<GoalResult> => ({ ok: false, reason: "invalid_scorer" }));
    const { q, settled } = makeQueue(send);
    q.add(goal("m0"));
    q.add(goal("m1"));
    await q.flush();
    expect(settled).toEqual([
      expect.objectContaining({ kind: "rejected", reason: "invalid_scorer", op: expect.objectContaining({ matchId: "m0" }) }),
      expect.objectContaining({ kind: "rejected", reason: "invalid_scorer", op: expect.objectContaining({ matchId: "m1" }) }),
    ]);
    expect(q.size).toBe(0);
  });

  it("GoalQueue restore loads stored ops before new ones", async () => {
    const store = memoryStore<QueuedGoal>();
    let t = 0;
    const now = () => ++t;
    // 앞 화면: 오프라인에서 두 골을 남기고 닫혔다
    const first = makeQueue(fakeServer().send, { store, online: () => false, now });
    first.q.add(goal("m0"));
    first.q.add(goal("m1"));
    await first.q.idle();
    // 다른 경기의 골은 불러오지 않는다
    await store.put({ clientOpId: "other", gameId: "g2", matchId: "x", sideId: "s", scorerId: null, scorerName: null, createdAt: 0, sent: false });

    const server = fakeServer();
    const second = makeQueue(server.send, { store, now });
    const restoring = second.q.restore();
    second.q.add(goal("m2"));
    // 불러오는 동안 flush는 기다린다
    const flushing = second.q.flush();
    const restored = await restoring;
    expect(restored.map((g) => g.matchId)).toEqual(["m0", "m1"]);
    await flushing;
    expect(server.send.mock.calls.map((c) => c[0].matchId)).toEqual(["m0", "m1", "m2"]);
    // 같은 op는 저장소에 있던 같은 client_op_id로 보낸다
    expect(server.send.mock.calls[0][0].clientOpId).toBe(first.q.list()[0].clientOpId);
    await second.q.idle();
    expect(await store.load("g1")).toEqual([]);
    expect((await store.load("g2")).map((g) => g.clientOpId)).toEqual(["other"]);
  });

  it("GoalQueue persists sent flag before sending", async () => {
    const store = memoryStore<QueuedGoal>();
    let seen: QueuedGoal[] = [];
    const send = vi.fn(async (): Promise<GoalResult> => {
      seen = await store.load("g1");
      throw new TypeError("Failed to fetch");
    });
    const { q } = makeQueue(send, { store });
    q.add(goal("m0"));
    await q.flush();
    expect(seen.map((g) => g.sent)).toEqual([true]);
  });
});

describe("queue.ts stores", () => {
  it("queue.ts saves store unaffected by goals store", async () => {
    resetQueueStoreForTests();
    const saves = openQueueStore();
    const goals = openGoalStore();
    await saves.put({ clientOpId: "s1", gameId: "g1", matchId: "m0", slots: [], version: 0, createdAt: 1, sent: false });
    await goals.put({ clientOpId: "k1", gameId: "g1", matchId: "m0", sideId: "s", scorerId: null, scorerName: null, createdAt: 1, sent: false });
    expect((await saves.load("g1")).map((o) => o.clientOpId)).toEqual(["s1"]);
    expect((await goals.load("g1")).map((o) => o.clientOpId)).toEqual(["k1"]);
    await goals.remove("s1");
    expect((await saves.load("g1")).map((o) => o.clientOpId)).toEqual(["s1"]);
    // 같은 탭 안에서는 같은 저장소를 돌려준다
    expect(openGoalStore()).toBe(goals);
    // 테스트 초기화는 둘 다 비운다
    resetQueueStoreForTests();
    expect(await openQueueStore().load("g1")).toEqual([]);
    expect(await openGoalStore().load("g1")).toEqual([]);
  });
});
