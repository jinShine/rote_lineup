import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const saveSlots = vi.fn();
const addMatch = vi.fn();
const copyPrevious = vi.fn();
const publishGame = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: (...a: unknown[]) => saveSlots(...a),
  addMatch: (...a: unknown[]) => addMatch(...a),
  copyPrevious: (...a: unknown[]) => copyPrevious(...a),
  publishGame: (...a: unknown[]) => publishGame(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const OFFLINE = "연결이 끊겼어요. 다시 연결되면 해주세요";
const UNSAVED = "저장 안 된 변경이 있어요. 저장된 뒤 다시 해주세요";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "a2", name: "이준호", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
  { id: "b2", name: "최유리", label: "B" as const },
];
const field = (id: string, x: number): Slot => ({ attendeeId: id, role: "field", pos: "DF", x, d: 0.4 });
type P = React.ComponentProps<typeof LineupEditor>;
let gameSeq = 0;
const props = (): P => ({
  // 테스트마다 다른 경기(같은 탭의 메모리 저장소를 나눠 쓰지 않게)
  gameId: `g-off-${++gameSeq}`,
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches: [{ id: "m0", home: "A", away: "B" }],
  slots: { m0: [field("a1", 30), field("a2", 70), field("b1", 30), field("b2", 70)] },
  draftRev: 3,
  gameVersion: 0,
  matchVersions: { m0: 0 },
  publishedRev: 3,
  everPublished: true,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
  scoreHref: "/score",
  recorded: [],
  goalCounts: {},
});

let online = true;
const goOnline = async () => {
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
};
const goOffline = async () => {
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
};

function setup(p: P = props()) {
  const view = render(
    <ToastProvider>
      <LineupEditor {...p} />
    </ToastProvider>,
  );
  return { user: userEvent.setup(), view, p };
}

async function setPos(user: ReturnType<typeof userEvent.setup>, name: string, pos: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`^${name}, `) }));
  await user.click(screen.getByRole("button", { name: /이 쿼터 포지션 변경/ }));
  await user.click(screen.getByRole("button", { name: pos }));
}

// 서버 흉내: 쿼터 version이 맞으면 +1, 같은 client_op_id는 한 번만 반영
function fakeServer(start = 0) {
  let version = start;
  const applied = new Map<string, number>();
  saveSlots.mockImplementation(async (_m: string, _rows: Slot[], v: number, id: string) => {
    if (!online) throw new TypeError("Failed to fetch");
    const done = applied.get(id);
    if (done !== undefined) return { ok: true, data: { draftRev: 3 + done, version: done } };
    if (v !== version) return { ok: false, reason: "stale", editor: "박서진", version };
    version += 1;
    applied.set(id, version);
    return { ok: true, data: { draftRev: 3 + version, version } };
  });
  return {
    get version() {
      return version;
    },
    bumpByOther: () => {
      version += 1;
    },
  };
}

beforeEach(() => {
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  saveSlots.mockReset();
  addMatch.mockReset();
  copyPrevious.mockReset();
  publishGame.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});
afterEach(() => vi.restoreAllMocks());

describe("LineupEditor 오프라인 저장 큐(§9.10)", () => {
  it("끊긴 동안 고치면 화면에 남기고 '오프라인 · 1건 대기', 다시 연결되면 한 번 보내고 '저장됨'", async () => {
    const server = fakeServer();
    const { user } = setup({ ...props(), publishedRev: 0, everPublished: false });
    await goOffline();
    await setPos(user, "김민수", "GK");
    expect(await screen.findByText("오프라인 · 1건 대기")).toBeInTheDocument();
    expect(saveSlots).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    // 저장되지 않은 편집이 있으면 게시하지 않는다
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();

    await goOnline();
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(1);
    expect(saveSlots.mock.calls[0][3]).toMatch(UUID);
    expect(server.version).toBe(1);
    // 다시 연결되면 큐를 비운 뒤 서버 값으로 맞춘다
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("끊긴 동안 한 쿼터를 3번 고치면 다시 연결됐을 때 한 번에 보내고 충돌 토스트가 없다", async () => {
    fakeServer();
    const { user } = setup();
    await goOffline();
    await setPos(user, "김민수", "GK");
    await setPos(user, "이준호", "FW");
    await setPos(user, "김민수", "MF");
    expect(screen.getByText("오프라인 · 1건 대기")).toBeInTheDocument();
    await goOnline();
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(1);
    expect((saveSlots.mock.calls[0][1] as Slot[]).map((s) => [s.attendeeId, s.pos])).toEqual([
      ["a1", "MF"],
      ["a2", "FW"],
    ]);
    expect(screen.queryByText(/방금 .*바꿨어요/)).toBeNull();
    expect(screen.getByRole("button", { name: "김민수, A팀, MF" })).toBeInTheDocument();
  });

  it("onLine인데 요청이 실패하면(서버에 닿지 않음) 되돌리지 않고 '재시도 · 실패 1건', 누르면 같은 작업을 다시 보낸다", async () => {
    fakeServer();
    saveSlots.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    const retry = await screen.findByRole("button", { name: "재시도 · 실패 1건" });
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    await user.click(retry);
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(2);
    expect(saveSlots.mock.calls[1][3]).toBe(saveSlots.mock.calls[0][3]);
  });

  it("화면을 다시 열면 남은 작업을 먼저 보내고 그다음 서버 값으로 맞춘다", async () => {
    fakeServer();
    const p = props();
    const first = setup(p);
    await goOffline();
    await setPos(first.user, "김민수", "GK");
    await screen.findByText("오프라인 · 1건 대기");
    first.view.unmount();

    online = true;
    setup(p);
    // 다시 연 화면에도 보내기 전 변경이 보인다
    expect(await screen.findByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("다시 열었을 때 그사이 다른 사람이 고쳤으면 stale 규칙: '방금 박서진님이 바꿨어요' + [다시 적용]", async () => {
    const server = fakeServer();
    const p = props();
    const first = setup(p);
    await goOffline();
    await setPos(first.user, "김민수", "GK");
    await screen.findByText("오프라인 · 1건 대기");
    first.view.unmount();

    server.bumpByOther();
    online = true;
    const { user } = setup({ ...p, matchVersions: { m0: 1 } });
    expect(await screen.findByText("방금 박서진님이 바꿨어요")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "다시 적용" }));
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenLastCalledWith("m0", expect.any(Array), 1, expect.stringMatching(UUID));
    expect(server.version).toBe(2);
  });

  it("실패한 작업을 되돌릴 때 그 뒤에 줄 선 내 변경은 덮어쓰지 않는다", async () => {
    let reject!: () => void;
    saveSlots
      .mockImplementationOnce(() => new Promise((r) => (reject = () => r({ ok: false, reason: "not_authenticated" }))))
      .mockResolvedValue({ ok: true, data: { draftRev: 4, version: 1 } });
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await setPos(user, "김민수", "FW");
    await act(async () => reject());
    expect(await screen.findByText("다시 로그인해주세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "김민수, A팀, FW" })).toBeInTheDocument();
  });

  it("끊긴 동안 다른 작업(쿼터 추가·복사·게시)은 하지 않고 안내한다", async () => {
    const { user } = setup();
    await goOffline();
    await user.click(screen.getByRole("button", { name: /추가/ }));
    expect(await screen.findByText(OFFLINE)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "⧉ 이전 배치 복사" }));
    expect(addMatch).not.toHaveBeenCalled();
    expect(copyPrevious).not.toHaveBeenCalled();
  });

  it("onLine인데 다른 작업의 요청이 실패하면 같은 안내를 하고 다시 누를 수 있다", async () => {
    addMatch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /추가/ }));
    expect(await screen.findByText(OFFLINE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /추가/ })).toBeEnabled();
    expect(screen.getByText("저장됨")).toBeInTheDocument();
  });
  it("저장 큐에 남은 작업이 있으면 복사는 먼저 큐를 보내고, 다 보내지 못하면 하지 않는다(복사를 덮어쓰지 않게)", async () => {
    fakeServer();
    saveSlots.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await screen.findByRole("button", { name: "재시도 · 실패 1건" });
    await user.click(screen.getByRole("button", { name: "⧉ 이전 배치 복사" }));
    expect(await screen.findByText(UNSAVED)).toBeInTheDocument();
    expect(copyPrevious).not.toHaveBeenCalled();
    expect(saveSlots).toHaveBeenCalledTimes(2);

    // 큐를 보낼 수 있으면 먼저 보내고(0 → 1) 복사는 그 뒤 version(1)으로 보낸다
    copyPrevious.mockResolvedValue({ ok: true, data: { slots: props().slots.m0, draftRev: 9, version: 2 } });
    await user.click(screen.getByRole("button", { name: "⧉ 이전 배치 복사" }));
    expect(await screen.findByText("이전 배치를 복사했어요")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(3);
    expect(copyPrevious).toHaveBeenCalledWith("m0", 1);
  });

  it("앞 저장이 가는 중에 줄 선 저장이 있어도 쿼터 추가는 큐가 빈 뒤에 보낸다", async () => {
    let finish!: () => void;
    saveSlots
      .mockImplementationOnce(() => new Promise((r) => (finish = () => r({ ok: true, data: { draftRev: 4, version: 1 } }))))
      .mockResolvedValue({ ok: true, data: { draftRev: 5, version: 2 } });
    addMatch.mockResolvedValue({ ok: true, data: { match: { id: "m1", home: "A", away: "B" }, slots: [], draftRev: 6, gameVersion: 1 } });
    const order: string[] = [];
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await setPos(user, "이준호", "FW");
    addMatch.mockImplementation(async () => {
      order.push(`add after ${saveSlots.mock.calls.length} saves`);
      return { ok: true, data: { match: { id: "m1", home: "A", away: "B" }, slots: [], draftRev: 6, gameVersion: 1 } };
    });
    await user.click(screen.getByRole("button", { name: /추가/ }));
    await act(async () => finish());
    expect(await screen.findByText("2Q를 추가했어요")).toBeInTheDocument();
    expect(order).toEqual(["add after 2 saves"]);
  });

  it("[다시 적용] 작업에 새 변경이 합쳐져도 [다시 적용]으로 다룬다(또 stale이면 최신 배치를 불러온다)", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: "박서진", version: 2 });
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    const reapply = await screen.findByRole("button", { name: "다시 적용" });
    await goOffline();
    await user.click(reapply);
    await setPos(user, "이준호", "FW");
    expect(screen.getByText("오프라인 · 1건 대기")).toBeInTheDocument();
    await goOnline();
    expect(await screen.findByText("저장하지 못했어요. 최신 배치를 불러왔어요")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 적용" })).toBeNull();
  });

  it("끊긴 동안 stale 응답이 와도 router.refresh를 부르지 않고, online 이벤트에서 한 번 부른다", async () => {
    // 끊긴 채 router.refresh가 돌면 Next가 브라우저 이동으로 넘어가 오프라인 오류 화면이 뜬다
    let respond!: () => void;
    saveSlots.mockImplementationOnce(
      () => new Promise((r) => (respond = () => r({ ok: false, reason: "stale", editor: "박서진", version: 1 }))),
    );
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    // 보낸 저장의 응답이 오기 전에 연결이 끊겼다
    online = false;
    await act(async () => respond());
    expect(await screen.findByText("방금 박서진님이 바꿨어요")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();

    await goOnline();
    expect(refresh).toHaveBeenCalledTimes(1);
    // 미뤄 둔 새로고침은 한 번만 쓴다. 다음 online은 원래의 재연결 맞추기(§9.10) 한 번만 더한다
    await goOnline();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("'재시도 · 실패 n건'의 n은 실패한 작업 수다(뒤에서 기다리는 작업은 세지 않는다)", async () => {
    saveSlots.mockRejectedValue(new TypeError("Failed to fetch"));
    const { user } = setup({ ...props(), matches: [{ id: "m0", home: "A", away: "B" }] });
    await setPos(user, "김민수", "GK");
    await screen.findByRole("button", { name: "재시도 · 실패 1건" });
    await setPos(user, "이준호", "FW");
    // 두 번째 변경은 새 작업(앞 작업은 이미 보냈다). 다시 보내도 앞 작업에서 멈춘다
    expect(await screen.findByRole("button", { name: "재시도 · 실패 1건" })).toBeInTheDocument();
  });
});
