import type { Slot } from "@/lib/game/placements";
import { isStale, type Versioned } from "@/lib/game/lineupVersions";
import type { QueuedGoal } from "@/lib/offline/goalQueue";

// 저장 큐(스펙 §9.10). 현장에서 연결이 끊겨도 라인업 저장(save_slots)을 잃지 않도록 큐에 두고 차례로 보낸다.
// - 작업마다 client_op_id를 붙인다. 서버는 이미 반영한 id를 다시 받으면 아무것도 하지 않고 성공으로 돌려준다.
// - FIFO로 하나씩 보낸다. 실제 전송(send)은 useLineupVersions의 enqueue 줄을 타므로 다른 라인업 쓰기와도 한 줄이다.
// - 아직 한 번도 보내지 않은 같은 쿼터 작업에는 새 변경을 합친다(행 값이 절대값이라 합쳐도 결과가 같다).
//   합칠 때마다 client_op_id를 새로 받는다: 같은 경기를 연 다른 탭이 옛 내용을 옛 id로 이미 보냈을 수 있어,
//   같은 id로 보내면 서버가 "이미 반영"으로 받고 합친 변경이 버려진다. 새 id면 최악이어도 stale로 알린다.
//   한 번이라도 보낸 작업(sent)에는 합치지 않는다: 서버에 반영됐는데 응답만 잃었을 수 있어, 같은 id로 다시 보내면
//   합친 변경이 버려진다. 그 뒤의 변경은 새 작업이 되고, 앞 작업이 성공하면 advance로 version을 따라 올린다.
// - version은 "이 변경이 바탕으로 한 쿼터 version"이고 저장소에 함께 남는다. 다시 열었을 때 그사이 다른 사람이
//   고쳤으면 서버 version과 달라 stale이 된다(Task 6 규칙으로 알린다).
// - 저장소는 인터페이스로 떼어 둔다(브라우저는 IndexedDB, 없거나 실패하면 메모리).

export type QueuedSave = {
  clientOpId: string;
  gameId: string;
  matchId: string;
  // 바꾼 행(선수별 절대값)
  slots: Slot[];
  version: number;
  createdAt: number;
  // 한 번이라도 보냈는지(반영 여부를 모른다)
  sent: boolean;
};

// 저장소에 넣는 작업의 공통 모양(키는 clientOpId, 경기별로 불러온다)
export type QueuedOp = { clientOpId: string; gameId: string };

export interface QueueStore<T extends QueuedOp = QueuedSave> {
  load(gameId: string): Promise<T[]>;
  put(op: T): Promise<void>;
  remove(clientOpId: string): Promise<void>;
}

export type SaveResult = Versioned<{ draftRev: number; version: number }>;

// 큐에서 빠진 작업의 결과. rejected의 dropped: stale이라 함께 뺀 같은 쿼터의 내 다음 작업들(같은 화면을 바탕으로 했다)
export type Settled =
  | { kind: "saved"; op: QueuedSave; res: Extract<SaveResult, { ok: true }> }
  | { kind: "rejected"; op: QueuedSave; res: Exclude<SaveResult, { ok: true }>; dropped: QueuedSave[] };

// 다시 보내면 될 수 있는 서버 거부(그 밖의 거부는 다시 보내도 같으므로 큐에서 뺀다)
const RETRYABLE = new Set(["unknown"]);

type Options = {
  gameId: string;
  store: QueueStore;
  // 던지면 전달 실패(네트워크)로 본다. ActionResult 거부는 값으로 온다
  send: (op: QueuedSave) => Promise<SaveResult>;
  isOnline: () => boolean;
  onSettled: (s: Settled) => void;
  // 큐 길이·전송 상태가 바뀌었다(화면 배지)
  onChange?: () => void;
  newId?: () => string;
  now?: () => number;
};

export function newClientOpId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  // 보안 컨텍스트가 아니어서 randomUUID가 없으면 v4 형식으로 만든다
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// 같은 선수의 행은 나중 값으로 바꾸고, 없던 선수는 뒤에 붙인다
export function mergeRows(base: Slot[], rows: Slot[]): Slot[] {
  const byId = new Map(rows.map((r) => [r.attendeeId, r]));
  const next = base.map((s) => byId.get(s.attendeeId) ?? s);
  for (const r of rows) if (!base.some((s) => s.attendeeId === r.attendeeId)) next.push(r);
  return next;
}

export class SaveQueue {
  private ops: QueuedSave[] = [];
  private running: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private lastFailed = false;
  // 보내다 실패한(네트워크·일시적 거부) 작업 id
  private failedIds = new Set<string>();
  // 불러오는 중이면 끝날 때까지 보내지 않는다(불러온 옛 작업을 새 작업보다 먼저 보내기 위해)
  private restoring: Promise<unknown> | null = null;

  constructor(private readonly o: Options) {}

  get size() {
    return this.ops.length;
  }
  get flushing() {
    return this.running !== null;
  }
  // 마지막 전송이 실패해서 멈춰 있다(다시 연결·[다시 시도]·새 변경에서 다시 보낸다)
  get failed() {
    return this.lastFailed;
  }
  // 보내다 실패한 작업 수(배지 "재시도 · 실패 n건")
  get failedCount() {
    return this.ops.filter((op) => this.failedIds.has(op.clientOpId)).length;
  }
  list(): readonly QueuedSave[] {
    return this.ops;
  }

  // 새 변경을 넣는다. 아직 보내지 않은 같은 쿼터 작업이 있으면 합치고(새 id) 그 작업과 바뀌기 전 id(replaced)를 돌려준다.
  // version: 지금 화면이 아는 그 쿼터 version(새 작업일 때만 쓴다)
  add(matchId: string, rows: Slot[], version: number): { op: QueuedSave; replaced?: string } {
    // 보내는 중인 작업은 보내기 직전에 sent가 켜지므로 합쳐지지 않는다
    const pending = this.ops.find((op) => op.matchId === matchId && !op.sent);
    if (pending) {
      const replaced = pending.clientOpId;
      pending.slots = mergeRows(pending.slots, rows);
      pending.clientOpId = (this.o.newId ?? newClientOpId)();
      // 새 작업으로 저장되므로 만든 시각도 새로 받는다(큐 자리는 그대로)
      pending.createdAt = (this.o.now ?? Date.now)();
      this.write(() => this.o.store.remove(replaced));
      this.persist(pending);
      this.changed();
      return { op: pending, replaced };
    }
    const op: QueuedSave = {
      clientOpId: (this.o.newId ?? newClientOpId)(),
      gameId: this.o.gameId,
      matchId,
      slots: rows,
      version,
      createdAt: (this.o.now ?? Date.now)(),
      sent: false,
    };
    this.ops.push(op);
    this.persist(op);
    this.changed();
    return { op };
  }

  // 내 쓰기가 그 쿼터 version을 from → to로 올렸다. from을 바탕으로 한 작업만 따라 올린다
  // (다른 사람이 올린 version은 따라가지 않아야 다음 전송이 stale로 알린다)
  advance(matchId: string, from: number, to: number) {
    for (const op of this.ops) {
      if (op.matchId === matchId && op.version === from && to > from) {
        op.version = to;
        this.persist(op);
      }
    }
  }

  // 저장소에 남은 이 경기 작업 중 아직 큐에 없는 것을 불러온다(만든 순서대로).
  // 이 화면에서 만든 작업보다 옛것이므로 아직 보내지 않은 작업들 앞에 넣는다. 불러오는 동안 flush는 기다린다
  restore(): Promise<QueuedSave[]> {
    const p = this.load();
    this.restoring = p;
    void p.finally(() => {
      if (this.restoring === p) this.restoring = null;
    });
    return p;
  }

  private async load(): Promise<QueuedSave[]> {
    let saved: QueuedSave[];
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

  // 큐를 비운다. 이미 비우는 중이면 그 작업을 기다린다(새로 들어온 작업도 같은 루프가 보낸다)
  flush(): Promise<void> {
    if (this.running) return this.running;
    // 보낼 작업이 없으면 "보내는 중"을 거치지 않는다. 화면에 들어올 때마다 빈 큐를 비우는데, 그때마다
    // 보내는 중으로 바뀌면 [게시하기]가 잠깐 비활성이 돼 그 틈에 누른 게시가 말없이 사라진다.
    // 변경 알림은 그대로 한 번 준다(다시 연결된 뒤 서버 값을 다시 받는 신호로 쓴다)
    // 불러오는 중이면 끝난 뒤에 정한다(그동안도 "보내는 중"으로 보이지 않는다)
    if (this.restoring) return this.restoring.then(() => this.flush());
    if (this.ops.length === 0) {
      this.lastFailed = false;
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
    this.lastFailed = false;
    while (this.ops.length > 0) {
      if (!this.o.isOnline()) return;
      const op = this.ops[0];
      if (!op.sent) {
        // 보내기 전에 "보냄"을 남긴다(응답 전에 화면이 닫혀도 다음에 합치지 않는다)
        op.sent = true;
        this.persist(op);
        await this.writes;
      }
      let res: SaveResult;
      try {
        res = await this.o.send(op);
      } catch {
        // 전달 실패(네트워크): 남겨 두고 멈춘다
        this.lastFailed = true;
        this.failedIds.add(op.clientOpId);
        return;
      }
      this.failedIds.delete(op.clientOpId);
      if (res.ok) {
        this.drop(op);
        this.advance(op.matchId, op.version, res.data.version);
        this.o.onSettled({ kind: "saved", op, res });
      } else if (RETRYABLE.has(res.reason)) {
        this.lastFailed = true;
        this.failedIds.add(op.clientOpId);
        return;
      } else {
        this.drop(op);
        // 같은 쿼터에 줄 선 내 다음 작업도 같은 옛 화면을 바탕으로 했으므로 함께 빼서 한 번에 알린다
        const dropped = isStale(res) ? this.ops.filter((o) => o.matchId === op.matchId) : [];
        for (const d of dropped) this.drop(d);
        this.o.onSettled({ kind: "rejected", op, res, dropped });
      }
      this.changed();
    }
  }

  private drop(op: QueuedSave) {
    this.ops = this.ops.filter((o) => o !== op);
    this.write(() => this.o.store.remove(op.clientOpId));
  }

  private persist(op: QueuedSave) {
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

// ───────── 저장소 ─────────

export function memoryStore<T extends QueuedOp = QueuedSave>(): QueueStore<T> {
  const map = new Map<string, T>();
  return {
    load: async (gameId) => [...map.values()].filter((op) => op.gameId === gameId).map((op) => structuredClone(op)),
    put: async (op) => {
      map.set(op.clientOpId, structuredClone(op));
    },
    remove: async (id) => {
      map.delete(id);
    },
  };
}

const DB_NAME = "rote-offline";
// v1: saves(라인업 저장). v2: goals(골 기록) 추가
const DB_VERSION = 2;
const STORES = ["saves", "goals"] as const;
type StoreName = (typeof STORES)[number];

// 한 DB를 저장소들이 같이 연다. 옛 버전에서 올라오면 없는 저장소만 만든다(있던 saves의 대기 작업은 그대로)
let idb: { factory: IDBFactory; db: Promise<IDBDatabase> } | null = null;
function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  if (idb?.factory === factory) return idb.db;
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) {
          req.result.createObjectStore(name, { keyPath: "clientOpId" }).createIndex("gameId", "gameId");
        }
      }
    };
    req.onsuccess = () => {
      // 다른 탭이 더 새 버전으로 올리려 하면 닫아 막지 않는다(이 탭은 다음 쓰기에서 실패해 메모리로 바뀐다)
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
  idb = { factory, db };
  return db;
}

function idbStore<T extends QueuedOp>(factory: IDBFactory, store: StoreName): QueueStore<T> {
  const run = async <R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> => {
    const d = await openDb(factory);
    return new Promise<R>((resolve, reject) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    load: (gameId) => run("readonly", (s) => s.index("gameId").getAll(gameId) as IDBRequest<T[]>),
    put: async (op) => {
      await run("readwrite", (s) => s.put(op));
    },
    remove: async (id) => {
      await run("readwrite", (s) => s.delete(id));
    },
  };
}

// 저장소가 한 번이라도 실패하면(사생활 보호 모드·인앱 브라우저·용량) 조용히 메모리로 바꾼다.
// 바꾼 뒤에도 삭제는 옛 저장소에 한 번 더 해 본다: 이 큐가 끝낸 작업만 지워, 다시 열 때 또 보내지 않게 한다.
// 옛 저장소를 통째로 비우지 않는다(다른 경기·다른 탭의 대기 작업이 있다). 지우지 못하면 그대로 둔다
// (서버가 client_op_id로 한 번만 반영한다)
export function guardedStore<T extends QueuedOp = QueuedSave>(
  primary: QueueStore<T>,
  fallback: QueueStore<T> = memoryStore<T>(),
): QueueStore<T> {
  let broken = false;
  const call = async <R>(f: (s: QueueStore<T>) => Promise<R>): Promise<R> => {
    if (!broken) {
      try {
        return await f(primary);
      } catch {
        broken = true;
      }
    }
    return f(fallback);
  };
  return {
    load: (gameId) => call((s) => s.load(gameId)),
    put: (op) => call((s) => s.put(op)),
    remove: async (id) => {
      const wasBroken = broken;
      await call((s) => s.remove(id));
      if (wasBroken) await primary.remove(id).catch(() => undefined);
    },
  };
}

let shared: QueueStore | null = null;
let sharedGoals: QueueStore<QueuedGoal> | null = null;

function idbFactory(): IDBFactory | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.indexedDB;
  } catch {
    // 일부 인앱 브라우저는 indexedDB에 접근하기만 해도 던진다
    return undefined;
  }
}

function openStore<T extends QueuedOp>(name: StoreName): QueueStore<T> {
  const factory = idbFactory();
  return factory ? guardedStore(idbStore<T>(factory, name)) : memoryStore<T>();
}

// 화면들이 같이 쓰는 저장소. 서버 렌더·IndexedDB가 없는 환경은 메모리(같은 탭 안에서만 남는다)
export function openQueueStore(): QueueStore {
  return (shared ??= openStore<QueuedSave>("saves"));
}

// 골 기록 큐의 저장소(같은 DB의 goals). 라인업 저장과 따로 둔다
export function openGoalStore(): QueueStore<QueuedGoal> {
  return (sharedGoals ??= openStore<QueuedGoal>("goals"));
}

// 테스트에서 같은 탭(메모리 저장소)을 테스트마다 비운다
export function resetQueueStoreForTests() {
  shared = null;
  sharedGoals = null;
  idb = null;
}
