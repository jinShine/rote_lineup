import { Activity } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const reorderMatches = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: vi.fn(),
  addMatch: vi.fn(),
  copyPrevious: vi.fn(),
  publishGame: vi.fn(),
  deleteMatch: vi.fn(),
  reorderMatches: (...a: unknown[]) => reorderMatches(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
  { id: "c1", name: "최유리", label: "C" as const },
];
const field = (id: string): Slot => ({ attendeeId: id, role: "field", pos: "FW", x: 50, d: 0.5 });
const three = [
  { id: "m0", home: "A" as const, away: "B" as const },
  { id: "m1", home: "B" as const, away: "C" as const },
  { id: "m2", home: "A" as const, away: "C" as const },
];

type P = React.ComponentProps<typeof LineupEditor>;
const base: P = {
  gameId: "g1",
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches: three,
  slots: { m0: [field("a1"), field("b1")], m1: [field("b1"), field("c1")], m2: [field("a1"), field("c1")] },
  draftRev: 3,
  gameVersion: 0,
  matchVersions: {},
  publishedRev: 3,
  everPublished: true,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
  scoreHref: "/score",
  recorded: [],
  goalCounts: {},
};

function setup(props: Partial<P> = {}) {
  render(
    <ToastProvider>
      <LineupEditor {...base} {...props} />
    </ToastProvider>,
  );
  return userEvent.setup();
}

const chips = () => within(screen.getByRole("navigation", { name: /목록/ })).getAllByRole("button", { name: /^\d+Q/ });
const currentChip = () => chips().find((c) => c.getAttribute("aria-current") === "true");

beforeEach(() => {
  reorderMatches.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});

describe("LineupEditor 대진 순서 바꾸기", () => {
  it("경기장 아래 한 줄에 [⧉ 이전 배치 복사][⇅ 순서][🗑 1Q 삭제] 세 버튼(44px)", () => {
    setup();
    const copy = screen.getByRole("button", { name: /이전 배치 복사/ });
    const order = screen.getByRole("button", { name: "대진 순서 바꾸기" });
    const del = screen.getByRole("button", { name: "1Q 삭제" });
    expect(order).toHaveTextContent("⇅");
    expect(order).toHaveTextContent("순서");
    expect(order.parentElement).toBe(copy.parentElement);
    expect(del.parentElement).toBe(copy.parentElement);
    expect(copy.compareDocumentPosition(order) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const b of [copy, order, del]) expect(b.className).toMatch(/h-11/);
  });

  it("좁은 화면에서는 짧은 글자: 370px 미만 '⧉ 복사', 하프면 390px 미만 '🗑 삭제'. 접근성 이름은 그대로", () => {
    setup({
      periodMode: "half",
      matches: [...three, { id: "m3", home: "A" as const, away: "B" as const }],
      slots: { ...base.slots, m3: base.slots.m0 },
    });
    const copy = screen.getByRole("button", { name: "⧉ 이전 배치 복사" });
    const longCopy = within(copy).getByText(/이전 배치/);
    expect(longCopy.className).toContain("max-[369px]:hidden");
    expect(copy.textContent?.replace(longCopy.textContent ?? "", "")).toBe("⧉ 복사");
    const del = screen.getByRole("button", { name: "1경기 전반 삭제" });
    const longDel = within(del).getByText(/1경기 전반/);
    expect(longDel.className).toContain("max-[389px]:hidden");
    expect(del.textContent?.replace(longDel.textContent ?? "", "")).toBe("🗑삭제");
  });

  it("쿼터 모드는 라벨이 짧아 좁은 화면에서도 '🗑 1Q 삭제' 그대로", () => {
    setup();
    const del = screen.getByRole("button", { name: "1Q 삭제" });
    expect(del.querySelector("[class*='max-[369px]:hidden']")).toBeNull();
  });

  it("쿼터가 하나뿐이면 [⇅ 순서]는 비활성", () => {
    setup({ matches: [three[0]], slots: { m0: base.slots.m0 } });
    expect(screen.getByRole("button", { name: "대진 순서 바꾸기" })).toBeDisabled();
  });

  it("저장하면 RPC를 부르고, 칩 순서가 바뀌고 고른 쿼터(id)는 그대로 골라져 있다", async () => {
    reorderMatches.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1, bumped: ["m0", "m1", "m2"] } });
    const user = setup();
    // 3Q(A vs C)를 고른다
    await user.click(chips()[2]);
    await user.click(screen.getByRole("button", { name: "대진 순서 바꾸기" }));
    const sheet = screen.getByRole("dialog", { name: "대진 순서 바꾸기" });
    // 3Q를 맨 위로
    await user.click(within(sheet).getByRole("button", { name: "3Q 위로" }));
    await user.click(within(sheet).getByRole("button", { name: "2Q 위로" }));
    await user.click(within(sheet).getByRole("button", { name: "저장" }));

    expect(reorderMatches).toHaveBeenCalledWith("g1", ["m2", "m0", "m1"], 0);
    expect(await screen.findByText("대진 순서를 바꿨어요")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    // 칩: 1Q=A·C, 2Q=A·B, 3Q=B·C. 고른 쿼터(A vs C)는 이제 1Q
    expect(chips().map((c) => within(c).getAllByRole("img").map((i) => i.textContent).join(""))).toEqual(["AC", "AB", "BC"]);
    expect(currentChip()).toHaveTextContent("1Q");
    // 경기장은 그 쿼터의 배치(김민수·최유리)
    expect(screen.getByTestId("pitch")).toHaveTextContent("최유리");
    expect(screen.getByTestId("pitch")).not.toHaveTextContent("박서진");
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("게시 안 된 변경 1개");
  });

  it("쿼터가 바뀌어 거부되면(invalid_order) 알리고 서버 값을 다시 받는다", async () => {
    reorderMatches.mockResolvedValue({ ok: false, reason: "invalid_order" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "대진 순서 바꾸기" }));
    await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("쿼터가 바뀌었어요. 다시 확인해주세요")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(chips()[0]).toHaveTextContent("1Q");
  });

  it("화면이 숨겨지면(Activity) 열린 순서 시트를 닫는다", async () => {
    const view = (mode: "visible" | "hidden") => (
      <ToastProvider>
        <Activity mode={mode}>
          <LineupEditor {...base} />
        </Activity>
      </ToastProvider>
    );
    const { rerender } = render(view("visible"));
    await userEvent.setup().click(screen.getByRole("button", { name: "대진 순서 바꾸기" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(view("hidden"));
    rerender(view("visible"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("서버 리비전이 바뀌면 열린 순서 시트를 닫는다", async () => {
    const view = (rev: number) => (
      <ToastProvider>
        <LineupEditor {...base} draftRev={rev} />
      </ToastProvider>
    );
    const { rerender } = render(view(3));
    await userEvent.setup().click(screen.getByRole("button", { name: "대진 순서 바꾸기" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(view(5));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
