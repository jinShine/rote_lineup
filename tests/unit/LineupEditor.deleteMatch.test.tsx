import { Activity } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const deleteMatch = vi.fn();
const addMatch = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: vi.fn(),
  addMatch: (...a: unknown[]) => addMatch(...a),
  copyPrevious: vi.fn(),
  publishGame: vi.fn(),
  deleteMatch: (...a: unknown[]) => deleteMatch(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
];
const field = (id: string): Slot => ({ attendeeId: id, role: "field", pos: "FW", x: 50, d: 0.5 });
const three = [
  { id: "m0", home: "A" as const, away: "B" as const },
  { id: "m1", home: "A" as const, away: "B" as const },
  { id: "m2", home: "A" as const, away: "B" as const },
];
const slotsFor = (ms: { id: string }[]) => Object.fromEntries(ms.map((m) => [m.id, [field("a1"), field("b1")]]));

type P = React.ComponentProps<typeof LineupEditor>;
const base: P = {
  gameId: "g1",
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches: three,
  slots: slotsFor(three),
  draftRev: 3,
  publishedRev: 3,
  everPublished: true,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
};

function setup(props: Partial<P> = {}) {
  render(
    <ToastProvider>
      <LineupEditor {...base} {...props} />
    </ToastProvider>,
  );
  return userEvent.setup();
}

const chips = () => within(screen.getByRole("navigation", { name: /목록/ })).getAllByRole("button", { name: /^\d+Q|전반|후반/ });
const currentChip = () => chips().find((c) => c.getAttribute("aria-current") === "true");

beforeEach(() => {
  deleteMatch.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});

describe("LineupEditor 쿼터 삭제", () => {
  it("쿼터 줄의 [⋯]는 44px 이상이고 '{라벨} 삭제' 하나를 가진 시트를 연다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    const menu = screen.getByRole("button", { name: "쿼터 메뉴" });
    expect(menu.className).toMatch(/min-h-11/);
    expect(menu.className).toMatch(/min-w-11/);
    await user.click(menu);
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getAllByRole("button").map((b) => b.textContent)).toEqual(["2Q 삭제"]);
  });

  it("확인 시트(제목·본문·[삭제][취소])를 거쳐 지우고, 앞 쿼터를 고르고 알린다", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4 } });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    await user.click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    await user.click(screen.getByRole("button", { name: "2Q 삭제" }));
    const confirm = screen.getByRole("dialog", { name: "2Q를 삭제할까요?" });
    expect(within(confirm).getByText("이 쿼터 배치도 함께 지워져요")).toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "취소" })).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "삭제" }));

    expect(deleteMatch).toHaveBeenCalledWith("m1");
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(currentChip()).toHaveTextContent("1Q");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText("2Q를 삭제했어요")).toBeInTheDocument();
    // 게시 바: draft_rev가 올라 게시 안 된 변경 1개
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("게시 안 된 변경 1개");
  });

  it("첫 쿼터를 지우면 같은 자리의 새 1Q를 고른다", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4 } });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));
    expect(deleteMatch).toHaveBeenCalledWith("m0");
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(currentChip()).toHaveTextContent("1Q");
  });

  it("[취소]하면 아무것도 하지 않는다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(deleteMatch).not.toHaveBeenCalled();
    expect(chips()).toHaveLength(3);
  });

  it("쿼터가 하나뿐이면 삭제를 막고 이유를 글로 보여준다", async () => {
    const user = setup({ matches: three.slice(0, 1), slots: slotsFor(three.slice(0, 1)) });
    await user.click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "1Q 삭제" })).toBeDisabled();
    expect(within(sheet).getByText("쿼터는 1개 이상 있어야 해요")).toBeInTheDocument();
  });

  it("전후반이면 '전반을 삭제할까요?'와 '이 하프 배치도 함께 지워져요'", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4 } });
    const two = three.slice(0, 2);
    const user = setup({ periodMode: "half", matches: two, slots: slotsFor(two) });
    await user.click(screen.getByRole("button", { name: "경기 메뉴" }));
    await user.click(screen.getByRole("button", { name: "전반 삭제" }));
    const confirm = screen.getByRole("dialog", { name: "전반을 삭제할까요?" });
    expect(within(confirm).getByText("이 하프 배치도 함께 지워져요")).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "삭제" }));
    expect(await screen.findByText("전반을 삭제했어요")).toBeInTheDocument();
  });

  it("전후반에서 하나 남으면 '하프는 1개 이상 있어야 해요'", async () => {
    const one = three.slice(0, 1);
    const user = setup({ periodMode: "half", matches: one, slots: slotsFor(one) });
    await user.click(screen.getByRole("button", { name: "경기 메뉴" }));
    expect(screen.getByText("하프는 1개 이상 있어야 해요")).toBeInTheDocument();
  });

  it.each([
    ["last_match", "쿼터는 1개 이상 있어야 해요"],
    ["not_found", "삭제하지 못했어요. 잠시 후 다시 시도해주세요."],
  ])("서버가 %s를 돌려주면 안내하고 서버 값을 다시 받는다", async (reason, message) => {
    deleteMatch.mockResolvedValue({ ok: false, reason });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(chips()).toHaveLength(3);
  });

  it("화면이 숨겨지면(Activity) 열린 쿼터 메뉴를 닫는다", async () => {
    const view = (mode: "visible" | "hidden") => (
      <ToastProvider>
        <Activity mode={mode}>
          <LineupEditor {...base} />
        </Activity>
      </ToastProvider>
    );
    const { rerender } = render(view("visible"));
    await userEvent.setup().click(screen.getByRole("button", { name: "쿼터 메뉴" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(view("hidden"));
    rerender(view("visible"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("LineupEditor 쿼터 추가 알림의 조사", () => {
  it.each([
    ["quarter", 3, "4Q를 추가했어요"],
    ["half", 1, "후반을 추가했어요"],
  ] as const)("%s %i개에서 추가하면 '%s'", async (periodMode, n, message) => {
    addMatch.mockResolvedValue({ ok: true, data: { match: { id: "mx", home: "A", away: "B" }, slots: [], draftRev: 4 } });
    const ms = three.slice(0, n);
    const user = setup({ periodMode, matches: ms, slots: slotsFor(ms) });
    await user.click(screen.getByRole("button", { name: /추가$/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
