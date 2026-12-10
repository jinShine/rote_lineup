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

const chips = () => within(screen.getByRole("navigation", { name: /목록/ })).getAllByRole("button", { name: /^\d+Q|전반|후반/ });
const currentChip = () => chips().find((c) => c.getAttribute("aria-current") === "true");

beforeEach(() => {
  deleteMatch.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});

describe("LineupEditor 쿼터 삭제", () => {
  it("경기장 아래 [⧉ 이전 배치 복사] 옆에 [🗑 {라벨} 삭제]가 있고, [⋯] 메뉴는 없다", async () => {
    const user = setup();
    expect(screen.queryByRole("button", { name: "쿼터 메뉴" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    const del = screen.getByRole("button", { name: "2Q 삭제" });
    expect(del).toHaveTextContent("🗑");
    expect(del.className).toMatch(/h-11|min-h-11/);
    const copy = screen.getByRole("button", { name: /이전 배치 복사/ });
    // 같은 줄: 같은 부모, 복사가 먼저
    expect(del.parentElement).toBe(copy.parentElement);
    expect(copy.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 누르면 바로 확인 시트
    await user.click(del);
    expect(screen.getByRole("dialog", { name: "2Q를 삭제할까요?" })).toBeInTheDocument();
  });

  it("그 쿼터에 유효 골이 있으면 '기록된 득점 {n}개도 함께 지워져요'", async () => {
    const user = setup({ recorded: ["m1"], goalCounts: { m1: 2 } });
    // 1Q(처음 골라진 쿼터)는 골이 없다
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    expect(within(screen.getByRole("dialog")).queryByText(/기록된 득점/)).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    await user.click(screen.getByRole("button", { name: "2Q 삭제" }));
    const confirm = screen.getByRole("dialog", { name: "2Q를 삭제할까요?" });
    expect(within(confirm).getByText("이 쿼터 배치도 함께 지워져요")).toBeInTheDocument();
    expect(within(confirm).getByText("기록된 득점 2개도 함께 지워져요")).toBeInTheDocument();
  });

  it("확인 시트(제목·본문·[삭제][취소])를 거쳐 지우고, 앞 쿼터를 고르고 알린다", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1 } });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    await user.click(screen.getByRole("button", { name: "2Q 삭제" }));
    const confirm = screen.getByRole("dialog", { name: "2Q를 삭제할까요?" });
    expect(within(confirm).getByText("이 쿼터 배치도 함께 지워져요")).toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "취소" })).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "삭제" }));

    expect(deleteMatch).toHaveBeenCalledWith("m1", 0);
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(currentChip()).toHaveTextContent("1Q");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText("2Q를 삭제했어요")).toBeInTheDocument();
    // 게시 바: draft_rev가 올라 게시 안 된 변경 1개
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("게시 안 된 변경 1개");
  });

  it("첫 쿼터를 지우면 같은 자리의 새 1Q를 고른다", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1 } });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));
    expect(deleteMatch).toHaveBeenCalledWith("m0", 0);
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(currentChip()).toHaveTextContent("1Q");
  });

  it("[취소]하면 아무것도 하지 않는다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(deleteMatch).not.toHaveBeenCalled();
    expect(chips()).toHaveLength(3);
  });

  it("쿼터가 하나뿐이면 삭제 버튼을 막고 아래에 이유를 글로 보여준다", () => {
    setup({ matches: three.slice(0, 1), slots: slotsFor(three.slice(0, 1)) });
    expect(screen.getByRole("button", { name: "1Q 삭제" })).toBeDisabled();
    expect(screen.getByText("쿼터는 1개 이상 있어야 해요")).toBeInTheDocument();
  });

  it("쿼터가 둘 이상이면 이유 문구가 없다", () => {
    setup();
    expect(screen.queryByText("쿼터는 1개 이상 있어야 해요")).toBeNull();
  });

  it("전후반이면 '전반을 삭제할까요?'와 '이 하프 배치도 함께 지워져요'", async () => {
    deleteMatch.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1 } });
    const two = three.slice(0, 2);
    const user = setup({ periodMode: "half", matches: two, slots: slotsFor(two) });
    await user.click(screen.getByRole("button", { name: "전반 삭제" }));
    const confirm = screen.getByRole("dialog", { name: "전반을 삭제할까요?" });
    expect(within(confirm).getByText("이 하프 배치도 함께 지워져요")).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "삭제" }));
    expect(await screen.findByText("전반을 삭제했어요")).toBeInTheDocument();
  });

  it("전후반에서 하나 남으면 '하프는 1개 이상 있어야 해요'", () => {
    const one = three.slice(0, 1);
    setup({ periodMode: "half", matches: one, slots: slotsFor(one) });
    expect(screen.getByRole("button", { name: "전반 삭제" })).toBeDisabled();
    expect(screen.getByText("하프는 1개 이상 있어야 해요")).toBeInTheDocument();
  });

  it.each([
    ["last_match", "쿼터는 1개 이상 있어야 해요"],
    ["not_found", "삭제하지 못했어요. 잠시 후 다시 시도해주세요."],
  ])("서버가 %s를 돌려주면 안내하고 서버 값을 다시 받는다", async (reason, message) => {
    deleteMatch.mockResolvedValue({ ok: false, reason });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "1Q 삭제" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(chips()).toHaveLength(3);
  });

  it("화면이 숨겨지면(Activity) 열린 삭제 확인 시트를 닫는다", async () => {
    const view = (mode: "visible" | "hidden") => (
      <ToastProvider>
        <Activity mode={mode}>
          <LineupEditor {...base} />
        </Activity>
      </ToastProvider>
    );
    const { rerender } = render(view("visible"));
    await userEvent.setup().click(screen.getByRole("button", { name: "1Q 삭제" }));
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
    addMatch.mockResolvedValue({ ok: true, data: { match: { id: "mx", home: "A", away: "B" }, slots: [], draftRev: 4, gameVersion: 1 } });
    const ms = three.slice(0, n);
    const user = setup({ periodMode, matches: ms, slots: slotsFor(ms) });
    await user.click(screen.getByRole("button", { name: /추가$/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
