import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const saveSlots = vi.fn();
const addMatch = vi.fn();
const copyPrevious = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: (...a: unknown[]) => saveSlots(...a),
  addMatch: (...a: unknown[]) => addMatch(...a),
  copyPrevious: (...a: unknown[]) => copyPrevious(...a),
  publishGame: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "a2", name: "이준호", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
  { id: "b2", name: "최유리", label: "B" as const },
];
const matches = [{ id: "m0", home: "A" as const, away: "B" as const }];
const field = (id: string, x: number): Slot => ({ attendeeId: id, role: "field", pos: "DF", x, d: 0.4 });
const allField = { m0: [field("a1", 30), field("a2", 70), field("b1", 30), field("b2", 70)] };
const oneBench = { m0: [field("a1", 30), { attendeeId: "a2", role: "bench" as const, pos: null, x: 0, d: 0 }, field("b1", 30), field("b2", 70)] };

type P = React.ComponentProps<typeof LineupEditor>;
const base: P = {
  gameId: "g1",
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches,
  slots: allField,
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
};

const benchCount = () => screen.queryByRole("group", { name: "벤치" })?.querySelectorAll("button").length ?? 0;

describe("LineupEditor 서버 값 다시 맞추기(Activity로 보존된 화면)", () => {
  it("더 새로운 draftRev가 오면 게시 바가 게시 안 된 변경을 보여준다", () => {
    const { rerender } = render(<LineupEditor {...base} />);
    expect(screen.getByText("✓ 최신 라인업이 게시됐어요")).toBeInTheDocument();
    rerender(<LineupEditor {...base} draftRev={4} />);
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("게시 안 된 변경 1개");
  });

  it("draftRev가 바뀌면 서버 배치로 다시 맞춘다", () => {
    const { rerender } = render(<LineupEditor {...base} />);
    expect(benchCount()).toBe(0);
    rerender(<LineupEditor {...base} slots={oneBench} draftRev={4} />);
    expect(benchCount()).toBe(1);
  });

  it("draftRev가 같으면 새 props 객체가 와도 화면 상태를 덮어쓰지 않는다", () => {
    const { rerender } = render(<LineupEditor {...base} />);
    rerender(<LineupEditor {...base} slots={oneBench} />);
    expect(benchCount()).toBe(0);
  });
});

describe("LineupEditor 저장 실패와 서버 값 다시 맞추기", () => {
  beforeEach(() => {
    saveSlots.mockReset();
    refresh.mockReset();
  });

  // 선수 원을 눌러 시트를 열고 '이 쿼터 포지션 변경'으로 저장을 일으킨다
  async function changePos(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "김민수, A팀, DF" }));
    await user.click(screen.getByRole("button", { name: /이 쿼터 포지션 변경/ }));
    await user.click(screen.getByRole("button", { name: "GK" }));
  }

  it("일시적 실패 뒤 다른 사람의 변경으로 서버 값이 와도 큐에 남은 내 변경은 서버 값 위에 남고 [재시도]도 남는다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "unknown" });
    const draft = { ...base, publishedRev: 0, everPublished: false };
    const { rerender } = render(<LineupEditor {...draft} />);
    const user = userEvent.setup();
    await changePos(user);
    expect(await screen.findByText("재시도 · 실패 1건")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();

    rerender(<LineupEditor {...draft} slots={oneBench} draftRev={4} />);
    // 서버 값(이준호 벤치)은 받고, 보내지 못한 내 변경(김민수 GK)은 그 위에 보인다
    expect(benchCount()).toBe(1);
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    expect(screen.getByText("재시도 · 실패 1건")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();
  });

  it("서버 값으로 다시 맞추면 열려 있던 선수 시트를 닫는다", async () => {
    const { rerender } = render(<LineupEditor {...base} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "김민수, A팀, DF" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(<LineupEditor {...base} slots={oneBench} draftRev={4} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["invalid_slot", "not_found"])("%s면 되돌리고 다시 시도를 띄우지 않고 서버 값을 다시 받는다", async (reason) => {
    saveSlots.mockResolvedValue({ ok: false, reason });
    render(<LineupEditor {...base} />);
    const user = userEvent.setup();
    await changePos(user);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/재시도/)).toBeNull();
    expect(screen.getByText("저장됨")).toBeInTheDocument();
    // 낙관적 변경은 되돌린다
    expect(screen.getByRole("button", { name: "김민수, A팀, DF" })).toBeInTheDocument();
  });

  it("일시적 실패(unknown)는 [재시도]를 남기고 새로고침하지 않는다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "unknown" });
    render(<LineupEditor {...base} />);
    await changePos(userEvent.setup());
    expect(await screen.findByText("재시도 · 실패 1건")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("LineupEditor 끌기 안내", () => {
  const HINT = "선수를 끌어서 위치를 옮기고, 눌러서 교체·포지션을 바꿔요";
  const KEY = "rote:lineup-hint-dismissed";
  const RECT = { left: 0, top: 0, width: 200, height: 400, right: 200, bottom: 400, x: 0, y: 0, toJSON: () => ({}) };

  beforeEach(() => {
    localStorage.clear();
    saveSlots.mockReset();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(RECT as DOMRect);
  });
  afterEach(() => vi.restoreAllMocks());

  const dragToken = (name: string) => {
    const el = screen.getByRole("button", { name: new RegExp(`^${name}`) });
    fireEvent.pointerDown(el, { pointerId: 1, clientX: 60, clientY: 300, button: 0 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 100, clientY: 320 });
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 100, clientY: 320 });
  };

  it("처음에는 경기장 위에 안내가 보인다", () => {
    render(<LineupEditor {...base} />);
    const hint = screen.getByText(HINT);
    expect(hint.compareDocumentPosition(screen.getByRole("button", { name: /^김민수/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("첫 끌기가 저장되면 안내를 숨기고 다시 보이지 않는다", async () => {
    saveSlots.mockResolvedValue({ ok: true, data: { draftRev: 4, version: 1 } });
    const { unmount } = render(<LineupEditor {...base} />);
    dragToken("김민수");
    await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
    expect(localStorage.getItem(KEY)).toBe("1");
    unmount();
    render(<LineupEditor {...base} />);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("끌기 저장에 실패하면 안내를 남긴다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "unknown" });
    render(<LineupEditor {...base} />);
    dragToken("김민수");
    await waitFor(() => expect(saveSlots).toHaveBeenCalled());
    await screen.findByText(HINT);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("이미 숨긴 적이 있으면 처음부터 보이지 않는다", () => {
    localStorage.setItem(KEY, "1");
    render(<LineupEditor {...base} />);
    expect(screen.queryByText(HINT)).toBeNull();
  });
});

describe("LineupEditor 동시 수정 충돌(낙관적 잠금 §9.10)", () => {
  const STALE_NAMED = "방금 박서진님이 바꿨어요";
  const STALE_ANON = "방금 다른 멤버가 바꿨어요";

  beforeEach(() => {
    saveSlots.mockReset();
    addMatch.mockReset();
    copyPrevious.mockReset();
    refresh.mockReset();
    localStorage.setItem("rote:lineup-hint-dismissed", "1");
  });

  function setup(props: Partial<P> = {}) {
    const view = render(
      <ToastProvider>
        <LineupEditor {...base} {...props} />
      </ToastProvider>,
    );
    return { user: userEvent.setup(), view };
  }

  async function setPos(user: ReturnType<typeof userEvent.setup>, name: string, pos: string) {
    await user.click(screen.getByRole("button", { name: new RegExp(`^${name}, `) }));
    await user.click(screen.getByRole("button", { name: /이 쿼터 포지션 변경/ }));
    await user.click(screen.getByRole("button", { name: pos }));
  }

  // 서버 흉내: 쿼터 version이 맞으면 +1, 아니면 stale. 응답은 flush()로 하나씩 보낸다
  function fakeServer(start = 0) {
    let version = start;
    const pending: (() => void)[] = [];
    saveSlots.mockImplementation(
      (_id: string, _rows: Slot[], v: number) =>
        new Promise((resolve) =>
          pending.push(() => {
            if (v !== version) resolve({ ok: false, reason: "stale", editor: "박서진", version });
            else {
              version += 1;
              resolve({ ok: true, data: { draftRev: 3 + version, version } });
            }
          }),
        ),
    );
    return {
      flush: async () => {
        await act(async () => {
          pending.splice(0).forEach((f) => f());
        });
      },
      bumpByOther: () => {
        version += 1;
      },
    };
  }

  it("한 쿼터를 빠르게 두 번 고치면 앞 저장의 새 version으로 다음 저장을 보낸다: 둘 다 성공, 충돌 토스트 없음", async () => {
    const server = fakeServer();
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await setPos(user, "이준호", "FW");
    // 앞 저장이 끝나기 전에는 다음 저장을 보내지 않는다
    expect(saveSlots).toHaveBeenCalledTimes(1);
    await server.flush();
    await vi.waitFor(() => expect(saveSlots).toHaveBeenCalledTimes(2));
    await server.flush();

    expect(saveSlots.mock.calls.map((c) => c[2])).toEqual([0, 1]);
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(screen.queryByText(STALE_NAMED)).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 적용" })).toBeNull();
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "이준호, A팀, FW" })).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("다른 멤버가 먼저 바꿨으면(stale) 되돌리고 서버 값을 다시 받고 '방금 박서진님이 바꿨어요' + [다시 적용]", async () => {
    const server = fakeServer();
    server.bumpByOther();
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await server.flush();

    expect(await screen.findByText(STALE_NAMED)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
    // 낙관적 변경은 되돌린다
    expect(screen.getByRole("button", { name: "김민수, A팀, DF" })).toBeInTheDocument();
    expect(screen.queryByText(/재시도/)).toBeNull();

    // [다시 적용]: 같은 변경을 새 version(서버가 알려준 1)으로 한 번 다시 보낸다
    await user.click(screen.getByRole("button", { name: "다시 적용" }));
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
    await server.flush();
    expect(saveSlots).toHaveBeenCalledTimes(2);
    expect(saveSlots.mock.calls[1][1]).toEqual(saveSlots.mock.calls[0][1]);
    expect(saveSlots.mock.calls[1][2]).toBe(1);
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
  });

  it("마지막으로 바꾼 사람 이름이 없으면 '방금 다른 멤버가 바꿨어요'", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: null, version: 2 });
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    expect(await screen.findByText(STALE_ANON)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 적용" })).toBeInTheDocument();
  });

  it("[다시 적용]도 stale이면 최신 배치를 불러왔다고 알리고 [다시 적용]을 다시 띄우지 않는다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: "박서진", version: 2 });
    const { user } = setup();
    await setPos(user, "김민수", "GK");
    await user.click(await screen.findByRole("button", { name: "다시 적용" }));
    expect(await screen.findByText("저장하지 못했어요. 최신 배치를 불러왔어요")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 적용" })).toBeNull();
    expect(saveSlots).toHaveBeenCalledTimes(2);
    expect(saveSlots.mock.calls[1][2]).toBe(2);
    expect(screen.getByRole("button", { name: "김민수, A팀, DF" })).toBeInTheDocument();
  });

  it("서버 값으로 다시 맞추면(draftRev 변경) version도 서버 props에서 받는다", async () => {
    saveSlots.mockResolvedValue({ ok: true, data: { draftRev: 9, version: 6 } });
    const { user, view } = setup();
    view.rerender(
      <ToastProvider>
        <LineupEditor {...base} draftRev={8} gameVersion={2} matchVersions={{ m0: 5 }} />
      </ToastProvider>,
    );
    await setPos(user, "김민수", "GK");
    await vi.waitFor(() => expect(saveSlots).toHaveBeenCalledTimes(1));
    expect(saveSlots.mock.calls[0][2]).toBe(5);
  });

  it("쿼터 추가는 경기 version을 보내고, stale이면 [다시 적용]으로 새 version으로 다시 보낸다", async () => {
    addMatch
      .mockResolvedValueOnce({ ok: false, reason: "stale", editor: "박서진", version: 4 })
      .mockResolvedValueOnce({
        ok: true,
        data: { match: { id: "m1", home: "A", away: "B" }, slots: [], draftRev: 6, gameVersion: 5 },
      });
    const { user } = setup({ gameVersion: 3 });
    await user.click(screen.getByRole("button", { name: /추가/ }));
    expect(await screen.findByText(STALE_NAMED)).toBeInTheDocument();
    expect(addMatch).toHaveBeenLastCalledWith("g1", 3);
    expect(refresh).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "다시 적용" }));
    expect(await screen.findByText("2Q를 추가했어요")).toBeInTheDocument();
    expect(addMatch).toHaveBeenLastCalledWith("g1", 4);
  });

  it("다른 작업이 진행 중일 때 [다시 적용]을 눌러도 버리지 않고 앞 작업이 끝난 뒤 보낸다", async () => {
    addMatch
      .mockResolvedValueOnce({ ok: false, reason: "stale", editor: "박서진", version: 4 })
      .mockResolvedValueOnce({
        ok: true,
        data: { match: { id: "m1", home: "A", away: "B" }, slots: [], draftRev: 6, gameVersion: 5 },
      });
    let finishCopy!: (v: unknown) => void;
    copyPrevious.mockReturnValue(new Promise((r) => (finishCopy = r)));
    const { user } = setup({ gameVersion: 3 });
    await user.click(screen.getByRole("button", { name: /추가/ }));
    const reapply = await screen.findByRole("button", { name: "다시 적용" });
    // 복사가 저장 중(busy)인 동안 [다시 적용]
    await user.click(screen.getByRole("button", { name: "⧉ 이전 배치 복사" }));
    await user.click(reapply);
    expect(addMatch).toHaveBeenCalledTimes(1);
    await act(async () => finishCopy({ ok: false, reason: "nothing_to_copy" }));
    expect(await screen.findByText("2Q를 추가했어요")).toBeInTheDocument();
    expect(addMatch).toHaveBeenCalledTimes(2);
    expect(addMatch).toHaveBeenLastCalledWith("g1", 4);
  });

  it("이전 배치 복사는 쿼터 version을 보내고 성공하면 새 version을 쓴다", async () => {
    copyPrevious.mockResolvedValue({ ok: true, data: { slots: allField.m0, draftRev: 4, version: 7 } });
    saveSlots.mockResolvedValue({ ok: true, data: { draftRev: 5, version: 8 } });
    const { user } = setup({ matchVersions: { m0: 6 } });
    await user.click(screen.getByRole("button", { name: "⧉ 이전 배치 복사" }));
    await screen.findByText("이전 배치를 복사했어요");
    expect(copyPrevious).toHaveBeenCalledWith("m0", 6);
    await setPos(user, "김민수", "GK");
    await vi.waitFor(() => expect(saveSlots).toHaveBeenCalledTimes(1));
    expect(saveSlots.mock.calls[0][2]).toBe(7);
  });
});
