import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const saveSlots = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: (...a: unknown[]) => saveSlots(...a),
  addMatch: vi.fn(),
  copyPrevious: vi.fn(),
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
  publishedRev: 3,
  everPublished: true,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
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

  it("일시적 실패 뒤 다른 사람의 변경으로 서버 값이 오면 '저장 실패'를 지우고 게시할 수 있다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "unknown" });
    const draft = { ...base, publishedRev: 0, everPublished: false };
    const { rerender } = render(<LineupEditor {...draft} />);
    const user = userEvent.setup();
    await changePos(user);
    expect(await screen.findByText("저장 실패 · 다시 시도")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();

    rerender(<LineupEditor {...draft} slots={oneBench} draftRev={4} />);
    expect(screen.queryByText("저장 실패 · 다시 시도")).toBeNull();
    expect(screen.getByText("저장됨")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeEnabled();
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
    expect(screen.queryByText("저장 실패 · 다시 시도")).toBeNull();
    expect(screen.getByText("저장됨")).toBeInTheDocument();
    // 낙관적 변경은 되돌린다
    expect(screen.getByRole("button", { name: "김민수, A팀, DF" })).toBeInTheDocument();
  });

  it("일시적 실패(unknown)는 [다시 시도]를 남기고 새로고침하지 않는다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "unknown" });
    render(<LineupEditor {...base} />);
    await changePos(userEvent.setup());
    expect(await screen.findByText("저장 실패 · 다시 시도")).toBeInTheDocument();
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
    saveSlots.mockResolvedValue({ ok: true, data: { draftRev: 4 } });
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
