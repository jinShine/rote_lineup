import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const publishGame = vi.fn();
const push = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: vi.fn(),
  addMatch: vi.fn(),
  copyPrevious: vi.fn(),
  publishGame: (...a: unknown[]) => publishGame(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { LineupEditor } from "@/components/game/LineupEditor";

type P = React.ComponentProps<typeof LineupEditor>;
const base: P = {
  gameId: "g1",
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees: [
    { id: "a1", name: "김민수", label: "A" },
    { id: "b1", name: "박서진", label: "B" },
  ],
  matches: [{ id: "m0", home: "A", away: "B" }],
  slots: {
    m0: [
      { attendeeId: "a1", role: "field", pos: "GK", x: 50, d: 0.03 },
      { attendeeId: "b1", role: "field", pos: "GK", x: 50, d: 0.03 },
    ],
  },
  draftRev: 4,
  gameVersion: 0,
  matchVersions: {},
  publishedRev: 0,
  everPublished: false,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
  scoreHref: "/score",
  recorded: [],
  goalCounts: {},
};

const renderEditor = (p: Partial<P> = {}) =>
  render(
    <ToastProvider>
      <LineupEditor {...base} {...p} />
    </ToastProvider>,
  );

describe("LineupEditor 게시", () => {
  beforeEach(() => {
    publishGame.mockReset();
    push.mockReset();
  });

  it("게시하면 바가 바로 '게시됨'으로 바뀌고 토스트 후 공유 화면으로 간다", async () => {
    publishGame.mockResolvedValue({ ok: true, data: { publishedAt: "2026-12-09T10:00:00Z", publishedRev: 4 } });
    renderEditor();
    await userEvent.setup().click(screen.getByRole("button", { name: "게시하기" }));
    expect(publishGame).toHaveBeenCalledWith("g1");
    expect(await screen.findByText("✓ 최신 라인업이 게시됐어요")).toBeInTheDocument();
    expect(screen.getByText("게시했어요 · 같은 링크에 바로 반영돼요")).toBeInTheDocument();
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/share"));
  });

  it("추첨 전이면(not_drawn) '팀 추첨을 먼저 해주세요'", async () => {
    publishGame.mockResolvedValue({ ok: false, reason: "not_drawn" });
    renderEditor();
    await userEvent.setup().click(screen.getByRole("button", { name: "게시하기" }));
    expect(await screen.findByText("팀 추첨을 먼저 해주세요")).toBeInTheDocument();
    expect(screen.getByText("라인업을 다 짰으면 게시하세요")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("게시됨 상태에서 [공유]를 누르면 공유 화면으로", async () => {
    renderEditor({ publishedRev: 4, everPublished: true });
    await userEvent.setup().click(screen.getByRole("button", { name: "공유" }));
    expect(push).toHaveBeenCalledWith("/share");
  });

  it("다른 사람이 게시해 publishedRev가 올라오면 게시 바가 따라간다", () => {
    const { rerender } = renderEditor({ publishedRev: 2, everPublished: true });
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("2개");
    rerender(
      <ToastProvider>
        <LineupEditor {...base} publishedRev={4} everPublished />
      </ToastProvider>,
    );
    expect(screen.getByText("✓ 최신 라인업이 게시됐어요")).toBeInTheDocument();
  });

  it("imported prop toasts 모임을 만들고 게시했어요 and opens 보기 링크 sheet once", async () => {
    window.history.replaceState(null, "", "/t/t1/g/g1/lineup?from=try");
    const replaceState = vi.spyOn(window.history, "replaceState");
    const { rerender } = renderEditor({ publishedRev: 4, everPublished: true, imported: { shareToken: "tok123" } });
    expect(await screen.findByText("모임을 만들고 게시했어요")).toBeInTheDocument();
    const sheet = screen.getByRole("dialog", { name: "보기 링크" });
    expect(sheet).toHaveTextContent("단톡방에 올리면 누구나 로그인 없이 라인업을 볼 수 있어요.");
    expect(screen.getByLabelText("링크 주소")).toHaveValue(`${window.location.origin}/s/tok123`);
    // 새로고침해도 다시 열리지 않게 쿼리를 지운다
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    expect(window.location.pathname).toBe("/t/t1/g/g1/lineup");

    // 닫고 다시 렌더해도 다시 열리지 않는다
    await userEvent.setup().keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "보기 링크" })).not.toBeInTheDocument());
    rerender(
      <ToastProvider>
        <LineupEditor {...base} publishedRev={4} everPublished imported={{ shareToken: "tok123" }} />
      </ToastProvider>,
    );
    expect(screen.queryByRole("dialog", { name: "보기 링크" })).not.toBeInTheDocument();
    expect(screen.getAllByText("모임을 만들고 게시했어요")).toHaveLength(1);
    replaceState.mockRestore();
  });
});

describe("LineupEditor 게시: 저장되지 않은 편집", () => {
  beforeEach(() => {
    publishGame.mockReset();
    push.mockReset();
  });

  it("저장이 실패한 동안에는 [게시하기]가 비활성", async () => {
    const { saveSlots } = await import("@/features/games/actions");
    vi.mocked(saveSlots).mockResolvedValue({ ok: false, reason: "unknown" });
    renderEditor();
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "김민수, A팀, GK" }));
    await user.click(screen.getByRole("button", { name: /이 쿼터 포지션 변경/ }));
    await user.click(screen.getByRole("button", { name: "DF" }));
    expect(await screen.findByText("재시도 · 실패 1건")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();
  });
});
