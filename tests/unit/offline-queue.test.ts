import { describe, expect, it, vi } from "vitest";
import { guardedStore, memoryStore, openQueueStore, SaveQueue, type QueueStore, type QueuedSave, type SaveResult, type Settled } from "@/lib/offline/queue";
import type { Slot } from "@/lib/game/placements";

const row = (id: string, x: number, pos = "DF"): Slot => ({ attendeeId: id, role: "field", pos, x, d: 0.4 });

// 서버 흉내: 쿼터마다 version. client_op_id가 이미 반영됐으면 그 작업의 version을 돌려준다.
// online=false면 서버 액션처럼 TypeError를 던진다. hold()면 응답을 release()까지 붙잡는다
function fakeServer(start: Record<string, number> = {}) {
  const version: Record<string, number> = { ...start };
  const applied = new Map<string, number>();
  const calls: { matchId: string; slots: Slot[]; version: number; clientOpId: string }[] = [];
  const state = { online: true, holding: false };
  const held: (() => void)[] = [];
  const handle = (op: QueuedSave): SaveResult => {
    if (!state.online) throw new TypeError("Failed to fetch");
    const v = version[op.matchId] ?? 0;
    const done = applied.get(op.clientOpId);
    if (done !== undefined) return { ok: true as const, data: { draftRev: 0, version: done } };
    if (op.version !== v) return { ok: false as const, reason: "stale", editor: "박서진", version: v };
    version[op.matchId] = v + 1;
    applied.set(op.clientOpId, v + 1);
    return { ok: true as const, data: { draftRev: v + 1, version: v + 1 } };
  };
  const send = vi.fn(async (op: QueuedSave): Promise<SaveResult> => {
    calls.push({ matchId: op.matchId, slots: op.slots, version: op.version, clientOpId: op.clientOpId });
    if (state.holding) await new Promise<void>((r) => held.push(r));
    return handle(op);
  });
  return {
    send,
    calls,
    version,
    applied,
    state,
    hold: () => (state.holding = true),
    release: async () => {
      state.holding = false;
      held.splice(0).forEach((r) => r());
      await new Promise((r) => setTimeout(r, 0));
    },
    // 응답만 잃는다: 서버에는 반영되지만 클라이언트는 네트워크 오류를 받는다
    loseResponse: () => {
      send.mockImplementationOnce(async (op: QueuedSave) => {
        calls.push({ matchId: op.matchId, slots: op.slots, version: op.version, clientOpId: op.clientOpId });
        handle(op);
        throw new TypeError("Failed to fetch");
      });
    },
  };
}

let seq = 0;
function makeQueue(server: ReturnType<typeof fakeServer>, opts: { store?: QueueStore; online?: () => boolean; gameId?: string } = {}) {
  const settled: Settled[] = [];
  const q = new SaveQueue({
    gameId: opts.gameId ?? "g1",
    store: opts.store ?? memoryStore(),
    send: server.send,
    isOnline: opts.online ?? (() => server.state.online),
    onSettled: (s) => settled.push(s),
    newId: () => `op-${++seq}`,
  });
  return { q, settled };
}

describe("SaveQueue 순서·중복·실패", () => {
  it("FIFO로 하나씩 보낸다: 앞 작업의 응답이 오기 전에는 다음 작업을 보내지 않는다", async () => {
    const server = fakeServer();
    const { q, settled } = makeQueue(server);
    server.hold();
    q.add("m0", [row("a1", 10)], 0);
    q.add("m1", [row("b1", 20)], 0);
    const done = q.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(server.calls.map((c) => c.matchId)).toEqual(["m0"]);
    await server.release();
    await server.release();
    await done;
    expect(server.calls.map((c) => c.matchId)).toEqual(["m0", "m1"]);
    expect(settled.map((s) => s.kind)).toEqual(["saved", "saved"]);
    expect(q.size).toBe(0);
  });

  it("flush를 여러 번 불러도 같은 작업을 두 번 보내지 않는다", async () => {
    const server = fakeServer();
    const { q } = makeQueue(server);
    q.add("m0", [row("a1", 10)], 0);
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    expect(server.calls).toHaveLength(1);
    expect(server.version.m0).toBe(1);
  });

  it("오프라인에서 한 쿼터를 3번 고치면 한 작업으로 합치고, 다시 연결되면 한 번에 성공한다(충돌 없음)", async () => {
    const server = fakeServer();
    server.state.online = false;
    const { q, settled } = makeQueue(server);
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    q.add("m0", [row("a2", 20)], 0);
    await q.flush();
    q.add("m0", [row("a1", 30, "GK")], 0);
    await q.flush();
    // 오프라인이면 보내 보지도 않는다
    expect(server.calls).toHaveLength(0);
    expect(q.size).toBe(1);
    expect(q.list()[0].slots).toEqual([row("a1", 30, "GK"), row("a2", 20)]);

    server.state.online = true;
    await q.flush();
    expect(server.calls).toHaveLength(1);
    expect(settled.map((s) => s.kind)).toEqual(["saved"]);
    expect(server.version.m0).toBe(1);
    expect(q.size).toBe(0);
  });

  it("보내다 끊긴 작업에는 합치지 않는다: 3번 고쳐도 차례로 보내 모두 성공(자기 저장끼리 stale 없음)", async () => {
    const server = fakeServer();
    const { q, settled } = makeQueue(server, { online: () => true });
    server.state.online = false; // navigator.onLine은 true인데 요청이 실패한다
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    expect(q.failed).toBe(true);
    expect(q.list()[0].sent).toBe(true);
    q.add("m0", [row("a2", 20)], 0);
    q.add("m0", [row("a1", 30)], 0);
    await q.flush();
    expect(q.size).toBe(2);

    server.state.online = true;
    await q.flush();
    expect(settled.map((s) => s.kind)).toEqual(["saved", "saved"]);
    expect(server.calls.slice(-2).map((c) => c.version)).toEqual([0, 1]);
    expect(server.version.m0).toBe(2);
    expect(q.failed).toBe(false);
  });

  it("첫 시도가 반영되고 응답만 잃었으면 다시 보내도 한 번만 반영되고 성공으로 끝난다", async () => {
    const server = fakeServer();
    const { q, settled } = makeQueue(server);
    server.loseResponse();
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    expect(q.size).toBe(1);
    expect(server.version.m0).toBe(1);
    q.add("m0", [row("a2", 20)], 0);
    await q.flush();
    expect(server.calls.map((c) => c.clientOpId)).toEqual(["op-" + (seq - 1), "op-" + (seq - 1), "op-" + seq]);
    expect(settled.map((s) => s.kind)).toEqual(["saved", "saved"]);
    expect(server.version.m0).toBe(2);
  });

  it("서버 거부(stale)는 큐에서 빼고, 같은 쿼터에 줄 선 내 작업도 함께 빼서 알려준다", async () => {
    const server = fakeServer({ m0: 5 });
    server.state.online = false;
    const { q, settled } = makeQueue(server, { online: () => true });
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    q.add("m0", [row("a2", 20)], 0);
    q.add("m1", [row("b1", 20)], 0);
    server.state.online = true;
    await q.flush();
    expect(settled[0]).toMatchObject({ kind: "rejected", res: { reason: "stale", version: 5 } });
    expect(settled[0].kind === "rejected" && settled[0].dropped.map((o) => o.matchId)).toEqual(["m0"]);
    // 다른 쿼터 작업은 그대로 보낸다
    expect(settled[1]).toMatchObject({ kind: "saved", op: { matchId: "m1" } });
    expect(q.size).toBe(0);
  });

  it("일시적 실패(unknown)는 큐에 남기고 멈춘다", async () => {
    const server = fakeServer();
    server.send.mockResolvedValueOnce({ ok: false, reason: "unknown" });
    const { q, settled } = makeQueue(server);
    q.add("m0", [row("a1", 10)], 0);
    q.add("m1", [row("b1", 10)], 0);
    await q.flush();
    expect(q.size).toBe(2);
    expect(q.failed).toBe(true);
    expect(settled).toEqual([]);
    await q.flush();
    expect(q.size).toBe(0);
  });

  it("그 밖의 거부(invalid_slot 등)는 큐에서 뺀다", async () => {
    const server = fakeServer();
    server.send.mockResolvedValueOnce({ ok: false, reason: "invalid_slot" });
    const { q, settled } = makeQueue(server);
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    expect(q.size).toBe(0);
    expect(settled[0]).toMatchObject({ kind: "rejected", res: { reason: "invalid_slot" }, dropped: [] });
  });

  it("advance: 내 다른 쓰기(복사 등)가 올린 version을 같은 version에서 시작한 작업에만 따라 올린다", () => {
    const server = fakeServer();
    const { q } = makeQueue(server, { online: () => false });
    q.add("m0", [row("a1", 10)], 3);
    q.add("m1", [row("b1", 10)], 7);
    q.advance("m0", 3, 4);
    q.advance("m1", 6, 7);
    expect(q.list().map((o) => o.version)).toEqual([4, 7]);
  });
});

describe("SaveQueue 빈 큐 비우기", () => {
  // 화면에 들어올 때마다 빈 큐를 flush한다. 그때 "보내는 중"을 거치면 [게시하기]가 잠깐 비활성이 돼
  // 그 틈에 누른 게시가 말없이 사라졌다(e2e game-publish가 부하 중에 가끔 실패한 원인)
  it("보낼 작업이 없으면 flushing을 거치지 않고, 변경 알림은 한 번(보내기를 마쳤다는 신호)만 준다", async () => {
    const server = fakeServer();
    const seen: boolean[] = [];
    const q = new SaveQueue({
      gameId: "g1",
      store: memoryStore(),
      send: server.send,
      isOnline: () => true,
      onSettled: () => {},
      onChange: () => seen.push(q.flushing),
    });
    await q.restore();
    await q.flush();
    expect(seen).toEqual([false]);
    expect(server.send).not.toHaveBeenCalled();
  });

  it("개발 모드처럼 불러오기가 두 번 겹쳐도(앞 불러오기 끝에 flush) 빈 큐면 flushing을 거치지 않는다", async () => {
    const server = fakeServer();
    const seen: boolean[] = [];
    const q = new SaveQueue({
      gameId: "g1",
      store: memoryStore(),
      send: server.send,
      isOnline: () => true,
      onSettled: () => {},
      onChange: () => seen.push(q.flushing),
    });
    const first = q.restore();
    const second = q.restore();
    await first.then(() => q.flush());
    await second;
    expect(seen).not.toContain(true);
    expect(q.flushing).toBe(false);
  });

  it("불러오는 중이면 빈 큐라도 불러오기를 기다린 뒤 보낸다", async () => {
    const server = fakeServer();
    const store = memoryStore();
    await store.put({ clientOpId: "old", gameId: "g1", matchId: "m0", slots: [row("a", 10)], version: 0, createdAt: 1, sent: false });
    const { q } = makeQueue(server, { store });
    const restoring = q.restore();
    await q.flush();
    await restoring;
    expect(server.calls.map((c) => c.clientOpId)).toEqual(["old"]);
    expect(q.size).toBe(0);
  });
});

describe("SaveQueue 탭 둘·복원 순서·실패 수 (fix round 1)", () => {
  it("합칠 때마다 client_op_id를 새로 받는다(다른 탭이 옛 id로 보낸 뒤 합친 변경이 '이미 반영'으로 버려지지 않는다)", async () => {
    const store = memoryStore();
    const server = fakeServer();
    server.state.online = false;
    const a = makeQueue(server, { store });
    a.q.add("m0", [row("a1", 10)], 0);
    await a.q.flush();
    await a.q.idle();
    // 탭 B가 같은 경기를 열어 A의 작업 X를 불러온다
    const b = makeQueue(server, { store });
    const [x] = await b.q.restore();
    // A는 끊긴 채 같은 쿼터를 또 고친다 → X에 합치되 새 id(X')
    const { op: merged, replaced } = a.q.add("m0", [row("a2", 20)], 0);
    expect(replaced).toBe(x.clientOpId);
    expect(merged.clientOpId).not.toBe(x.clientOpId);
    await a.q.idle();
    expect((await store.load("g1")).map((o) => o.clientOpId)).toEqual([merged.clientOpId]);

    // 다시 연결: B가 옛 X를 먼저 보내고, A의 X'는 "이미 반영"이 아니라 stale로 알린다(말없이 버려지지 않는다)
    server.state.online = true;
    await b.q.flush();
    await a.q.flush();
    expect(b.settled.map((s) => s.kind)).toEqual(["saved"]);
    expect(a.settled).toHaveLength(1);
    expect(a.settled[0]).toMatchObject({ kind: "rejected", res: { reason: "stale" } });
    expect(a.settled[0].op.slots.map((r) => r.attendeeId)).toEqual(["a1", "a2"]);
  });

  it("불러온 작업은 이 화면에서 새로 만든(아직 안 보낸) 작업보다 먼저 보낸다. 불러오는 동안은 보내지 않는다", async () => {
    const store = memoryStore();
    const server = fakeServer();
    await store.put({ clientOpId: "old", gameId: "g1", matchId: "m0", slots: [row("a1", 10)], version: 0, createdAt: 1, sent: false });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: QueueStore = { ...store, load: async (g) => (await gate, store.load(g)) };
    const { q } = makeQueue(server, { store: slow });
    const restoring = q.restore();
    q.add("m1", [row("b1", 20)], 0);
    const flushing = q.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(server.calls).toHaveLength(0);
    release();
    await restoring;
    await flushing;
    expect(server.calls.map((c) => c.clientOpId)[0]).toBe("old");
    expect(server.calls).toHaveLength(2);
  });

  it("failedCount는 보내다 실패한 작업 수다(뒤에서 기다리는 작업은 세지 않는다)", async () => {
    const server = fakeServer();
    const { q } = makeQueue(server, { online: () => true });
    server.state.online = false;
    q.add("m0", [row("a1", 10)], 0);
    q.add("m1", [row("b1", 10)], 0);
    await q.flush();
    expect(q.size).toBe(2);
    expect(q.failedCount).toBe(1);
    server.state.online = true;
    await q.flush();
    expect(q.failedCount).toBe(0);
  });

  it("저장소가 깨져 메모리로 바꿔도 이 큐가 지우는 작업만 옛 저장소에서 지운다(다른 경기 작업은 남는다)", async () => {
    const disk = memoryStore();
    // 다른 경기(g2)의 대기 작업과, 이 경기(g1)의 지난 작업
    await disk.put({ clientOpId: "g2-op", gameId: "g2", matchId: "x0", slots: [row("a1", 1)], version: 0, createdAt: 1, sent: false });
    await disk.put({ clientOpId: "g1-old", gameId: "g1", matchId: "m0", slots: [row("a1", 2)], version: 0, createdAt: 2, sent: false });
    // g1 쓰기만 실패한다(용량 등)
    const flaky: QueueStore = {
      ...disk,
      put: (op) => (op.gameId === "g1" ? Promise.reject(new Error("QuotaExceededError")) : disk.put(op)),
    };
    const store = guardedStore(flaky);
    const server = fakeServer();
    const { q, settled } = makeQueue(server, { store });
    expect((await q.restore()).map((o) => o.clientOpId)).toEqual(["g1-old"]);
    q.add("m1", [row("b1", 3)], 0);
    await q.flush();
    await q.idle();
    expect(settled.map((x) => x.kind)).toEqual(["saved", "saved"]);
    // 보낸 g1 작업은 옛 저장소에서도 지워져 다시 열 때 또 보내지 않고, g2 작업은 그대로다
    expect((await disk.load("g1")).map((o) => o.clientOpId)).toEqual([]);
    expect((await disk.load("g2")).map((o) => o.clientOpId)).toEqual(["g2-op"]);
  });

  it("합친 작업은 새 createdAt을 받고 큐 자리는 그대로다. 불러올 때는 createdAt, 같으면 id 순서", async () => {
    const store = memoryStore();
    const server = fakeServer();
    let t = 100;
    const q = new SaveQueue({
      gameId: "g1",
      store,
      send: server.send,
      isOnline: () => false,
      onSettled: () => {},
      newId: () => `op-${++seq}`,
      now: () => ++t,
    });
    const x = q.add("m0", [row("a1", 1)], 0).op;
    q.add("m1", [row("b1", 1)], 0);
    const merged = q.add("m0", [row("a2", 2)], 0).op;
    expect(merged.createdAt).toBe(103);
    expect(q.list().map((o) => o.matchId)).toEqual(["m0", "m1"]);
    expect(x).toBe(merged);
    await q.idle();

    await store.put({ clientOpId: "b", gameId: "g9", matchId: "m0", slots: [], version: 0, createdAt: 5, sent: false });
    await store.put({ clientOpId: "a", gameId: "g9", matchId: "m1", slots: [], version: 0, createdAt: 5, sent: false });
    await store.put({ clientOpId: "c", gameId: "g9", matchId: "m2", slots: [], version: 0, createdAt: 4, sent: false });
    const other = new SaveQueue({ gameId: "g9", store, send: server.send, isOnline: () => false, onSettled: () => {} });
    expect((await other.restore()).map((o) => o.clientOpId)).toEqual(["c", "a", "b"]);
  });
});

describe("SaveQueue 저장소(다시 열어도 남는다)", () => {
  it("남은 작업은 저장소에 남고, 새 큐가 restore로 불러와 같은 client_op_id로 보낸다", async () => {
    const store = memoryStore();
    const server = fakeServer();
    server.state.online = false;
    const first = makeQueue(server, { store });
    first.q.add("m0", [row("a1", 10)], 0);
    await first.q.flush();
    await first.q.idle();
    const id = first.q.list()[0].clientOpId;

    server.state.online = true;
    const second = makeQueue(server, { store });
    const loaded = await second.q.restore();
    expect(loaded.map((o) => o.clientOpId)).toEqual([id]);
    await second.q.flush();
    expect(server.calls.map((c) => c.clientOpId)).toEqual([id]);
    await second.q.idle();
    expect(await store.load("g1")).toEqual([]);
  });

  it("다른 경기의 작업은 불러오지 않고, 이미 있는 작업은 두 번 넣지 않는다", async () => {
    const store = memoryStore();
    const server = fakeServer();
    const other = makeQueue(server, { store, gameId: "g2", online: () => false });
    other.q.add("x0", [row("a1", 10)], 0);
    const mine = makeQueue(server, { store, online: () => false });
    mine.q.add("m0", [row("a1", 10)], 0);
    await mine.q.idle();
    await other.q.idle();
    expect(await mine.q.restore()).toEqual([]);
    expect(mine.q.list().map((o) => o.matchId)).toEqual(["m0"]);
  });

  it("저장소가 실패하면(사생활 보호 모드 등) 조용히 메모리로 바꾼다", async () => {
    const broken: QueueStore = {
      load: () => Promise.reject(new Error("SecurityError")),
      put: () => {
        throw new Error("QuotaExceededError");
      },
      remove: () => Promise.reject(new Error("x")),
    };
    const store = guardedStore(broken);
    const server = fakeServer();
    const { q, settled } = makeQueue(server, { store });
    q.add("m0", [row("a1", 10)], 0);
    await q.flush();
    expect(settled.map((s) => s.kind)).toEqual(["saved"]);
    await store.put({ clientOpId: "z", gameId: "g1", matchId: "m0", slots: [], version: 0, createdAt: 1, sent: false });
    expect((await store.load("g1")).map((o) => o.clientOpId)).toEqual(["z"]);
  });

  it("IndexedDB가 없으면(서버 렌더·jsdom) 메모리 저장소를 쓴다", async () => {
    const store = openQueueStore();
    await store.put({ clientOpId: "y", gameId: "g9", matchId: "m0", slots: [], version: 0, createdAt: 1, sent: false });
    expect((await store.load("g9")).map((o) => o.clientOpId)).toEqual(["y"]);
    await store.remove("y");
  });
});
