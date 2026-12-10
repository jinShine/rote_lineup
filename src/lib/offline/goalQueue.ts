import type { ActionResult } from "@/lib/action-result";
import { newClientOpId, type QueueStore } from "@/lib/offline/queue";

// 골 기록 큐. 현장에서 연결이 끊겨도 골을 잃지 않도록 큐에 두고 차례로 보낸다(add_goal).
// - 골은 매번 새 행이라 합치지 않는다. 작업마다 client_op_id를 붙이고, 같은 작업은 언제나 같은 id로 다시 보낸다
//   (서버는 이미 반영한 id를 다시 받으면 그 골 id를 돌려준다: 응답을 잃고 다시 보내도 골은 하나).
// - FIFO로 하나씩 보낸다. 보내기 전에 sent를 저장소에 남긴다(응답 전에 화면이 닫혀도 "반영됐을 수 있음"을 안다).
// - 저장소는 라인업 저장 큐와 같은 인터페이스(브라우저는 IndexedDB goals, 없거나 실패하면 메모리).

export type QueuedGoal = {
  clientOpId: string;
  gameId: string;
  matchId: string;
  sideId: string;
  scorerId: string | null;
  // 화면에 "전송 대기"로 보여 줄 득점자 이름(서버는 참석자 이름을 따로 남긴다)
  scorerName: string | null;
  createdAt: number;
  // 한 번이라도 보냈는지(반영 여부를 모른다)
  sent: boolean;
};

export type GoalSettled = { kind: "saved"; op: QueuedGoal; goalId: string } | { kind: "rejected"; op: QueuedGoal; reason: string };

type GoalResult = ActionResult<{ goalId: string }>;

// 다시 보내면 될 수 있는 서버 거부(그 밖의 거부는 다시 보내도 같으므로 큐에서 뺀다)
const RETRYABLE = new Set(["unknown"]);

type Options = {
  gameId: string;
  store: QueueStore<QueuedGoal>;
  // 던지면 전달 실패(네트워크)로 본다. ActionResult 거부는 값으로 온다
  send: (op: QueuedGoal) => Promise<GoalResult>;
  isOnline: () => boolean;
  onSettled: (s: GoalSettled) => void;
  // 큐 길이·전송 상태가 바뀌었다(화면 배지)
  onChange?: () => void;
  newId?: () => string;
  now?: () => number;
};

export class GoalQueue {
  private ops: QueuedGoal[] = [];
  private running: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  // 보내다 실패한(네트워크·일시적 거부) 작업 id
  private failedIds = new Set<string>();
  // 불러오는 중이면 끝날 때까지 보내지 않는다(불러온 옛 골을 새 골보다 먼저 보내기 위해)
  private restoring: Promise<unknown> | null = null;

  constructor(private readonly o: Options) {}

  get size() {
    return this.ops.length;
  }
  get flushing() {
    return this.running !== null;
  }
  // 보내다 실패한 작업 수
  get failedCount() {
    return this.ops.filter((op) => this.failedIds.has(op.clientOpId)).length;
  }
  list(): readonly QueuedGoal[] {
    return this.ops;
  }

  // 새 골을 큐 뒤에 넣는다(보내기는 flush)
  add(g: Omit<QueuedGoal, "clientOpId" | "gameId" | "createdAt" | "sent">): QueuedGoal {
    const op: QueuedGoal = {
      clientOpId: (this.o.newId ?? newClientOpId)(),
      gameId: this.o.gameId,
      matchId: g.matchId,
      sideId: g.sideId,
      scorerId: g.scorerId,
      scorerName: g.scorerName,
      createdAt: (this.o.now ?? Date.now)(),
      sent: false,
    };
    this.ops.push(op);
    this.persist(op);
    this.changed();
    return op;
  }

  // 저장소에 남은 이 경기 골 중 아직 큐에 없는 것을 불러온다(만든 순서대로).
  // 이 화면에서 만든 골보다 옛것이므로 아직 보내지 않은 골들 앞에 넣는다. 불러오는 동안 flush는 기다린다
  restore(): Promise<QueuedGoal[]> {
    const p = this.load();
    this.restoring = p;
    void p.finally(() => {
      if (this.restoring === p) this.restoring = null;
    });
    return p;
  }

  private async load(): Promise<QueuedGoal[]> {
    let saved: QueuedGoal[];
    try {
      saved = await this.o.store.load(this.o.gameId);
    } catch {
      return [];
    }
    const known = new Set(this.ops.map((op) => op.clientOpId));
    const fresh = saved
      .filter((op) => op.gameId === this.o.gameId && !known.has(op.clientOpId))
      .sort((a, b) => a.createdAt - b.createdAt || (a.clientOpId < b.clientOpId ? -1 : a.clientOpId > b.clientOpId ? 1 : 0));
    if (fresh.length > 0) {
      const at = this.ops.findIndex((op) => !op.sent);
      this.ops.splice(at < 0 ? this.ops.length : at, 0, ...fresh);
      this.changed();
    }
    return fresh;
  }

  // 큐를 비운다. 이미 비우는 중이면 그 작업을 기다린다(새로 들어온 골도 같은 루프가 보낸다)
  flush(): Promise<void> {
    if (this.running) return this.running;
    if (this.restoring) return this.restoring.then(() => this.flush());
    if (this.ops.length === 0) {
      this.changed();
      return Promise.resolve();
    }
    this.running = this.drain().finally(() => {
      this.running = null;
      this.changed();
    });
    this.changed();
    return this.running;
  }

  // 저장소 쓰기가 모두 끝날 때까지
  idle(): Promise<void> {
    return this.writes.then(() => undefined);
  }

  private async drain() {
    if (this.restoring) await this.restoring;
    while (this.ops.length > 0) {
      if (!this.o.isOnline()) return;
      const op = this.ops[0];
      if (!op.sent) {
        // 보내기 전에 "보냄"을 남긴다
        op.sent = true;
        this.persist(op);
        await this.writes;
      }
      let res: GoalResult;
      try {
        res = await this.o.send(op);
      } catch {
        // 전달 실패(네트워크): 남겨 두고 멈춘다. 다음에 같은 id로 다시 보낸다
        this.failedIds.add(op.clientOpId);
        return;
      }
      if (res.ok) {
        this.failedIds.delete(op.clientOpId);
        this.drop(op);
        this.o.onSettled({ kind: "saved", op, goalId: res.data.goalId });
      } else if (RETRYABLE.has(res.reason)) {
        this.failedIds.add(op.clientOpId);
        return;
      } else {
        this.failedIds.delete(op.clientOpId);
        this.drop(op);
        this.o.onSettled({ kind: "rejected", op, reason: res.reason });
      }
      this.changed();
    }
  }

  private drop(op: QueuedGoal) {
    this.ops = this.ops.filter((o) => o !== op);
    this.write(() => this.o.store.remove(op.clientOpId));
  }

  private persist(op: QueuedGoal) {
    const copy = structuredClone(op);
    this.write(() => this.o.store.put(copy));
  }

  // 저장소 쓰기는 순서대로 하고, 실패해도 큐는 계속 돈다(저장소는 다시 열 때를 위한 사본일 뿐이다)
  private write(fn: () => Promise<void>) {
    this.writes = this.writes.then(fn).catch(() => undefined);
  }

  private changed() {
    this.o.onChange?.();
  }
}
