import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const excludeAttendee = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: vi.fn(),
  addMatch: vi.fn(),
  copyPrevious: vi.fn(),
  publishGame: vi.fn(),
  deleteMatch: vi.fn(),
  reorderMatches: vi.fn(),
  excludeAttendee: (...a: unknown[]) => excludeAttendee(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "a2", name: "이준호", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
];
const matches = [
  { id: "m0", home: "A" as const, away: "B" as const },
  { id: "m1", home: "A" as const, away: "B" as const },
];
const field = (id: string, pos: string, x: number): Slot => ({ attendeeId: id, role: "field", pos, x, d: 0.4 });
const bench = (id: string): Slot => ({ attendeeId: id, role: "bench", pos: null, x: 0, d: 0 });

type P = React.ComponentProps<typeof LineupEditor>;
const base: P = {
  gameId: "g1",
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches,
  slots: { m0: [field("a1", "GK", 50), bench("a2"), field("b1", "FW", 40)], m1: [field("a1", "FW", 30), field("a2", "GK", 50), field("b1", "FW", 40)] },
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

beforeEach(() => {
  excludeAttendee.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});

describe("LineupEditor 추첨 뒤 제외", () => {
  it("선수 메뉴에 [⊘ 이번 경기에서 제외 · 기록은 남아요]", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "김민수, A팀, GK" }));
    const item = screen.getByRole("button", { name: /이번 경기에서 제외/ });
    expect(item).toHaveTextContent("⊘");
    expect(item).toHaveTextContent("기록은 남아요");
  });

  it("제외하면 모든 쿼터에서 빠지고 벤치 선수가 그 자리로, 고른 쿼터는 그대로", async () => {
    excludeAttendee.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1, bumped: [] } });
    const user = setup();
    // 2Q를 고른 상태에서 제외한다
    await user.click(screen.getByRole("button", { name: /^2Q/ }));
    await user.click(screen.getByRole("button", { name: "김민수, A팀, FW" }));
    await user.click(screen.getByRole("button", { name: /이번 경기에서 제외/ }));

    const sheet = screen.getByRole("dialog", { name: "김민수님을 이번 경기에서 제외할까요?" });
    // 1Q: 벤치의 이준호가 기본, 2Q: 벤치가 없어 비워두기만
    expect(within(sheet).getByRole("radio", { name: /이준호/ })).toHaveAttribute("aria-checked", "true");
    expect(within(within(sheet).getByRole("radiogroup", { name: "2Q · FW" })).getAllByRole("radio")).toHaveLength(1);

    await user.click(within(sheet).getByRole("button", { name: "제외하기" }));
    expect(excludeAttendee).toHaveBeenCalledWith("a1", [
      { matchId: "m0", attendeeId: "a2" },
      { matchId: "m1", attendeeId: null },
    ], 0);
    await screen.findByText("김민수님을 제외했어요");
    expect(screen.queryByRole("dialog")).toBeNull();
    // 2Q가 그대로 골라져 있고, 김민수는 없다
    expect(screen.getByText(/2Q · 15분/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^김민수/ })).toBeNull();
    // 1Q: 이준호가 GK 자리로
    await user.click(screen.getByRole("button", { name: /^1Q/ }));
    expect(screen.getByRole("button", { name: "이준호, A팀, GK" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^김민수/ })).toBeNull();
  });

  it("실패하면 이유를 알리고 배치가 어긋났으면 서버 값을 다시 받는다", async () => {
    excludeAttendee.mockResolvedValue({ ok: false, reason: "invalid_fill" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "김민수, A팀, GK" }));
    await user.click(screen.getByRole("button", { name: /이번 경기에서 제외/ }));
    await user.click(screen.getByRole("button", { name: "제외하기" }));
    await screen.findByText("배치가 바뀌었어요. 다시 골라주세요");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "김민수, A팀, GK" })).toBeInTheDocument();
  });

  it("exclude toast appends 득점 기록은 그대로예요 when recorded", async () => {
    excludeAttendee.mockResolvedValue({ ok: true, data: { draftRev: 4, gameVersion: 1, bumped: [] } });
    // 1Q에 기록이 있다: 1Q 행은 "기록 있음"이고 기본이 비워두기
    const user = setup({ recorded: ["m0"], goalCounts: { m0: 2 } });
    await user.click(screen.getByRole("button", { name: "김민수, A팀, GK" }));
    await user.click(screen.getByRole("button", { name: /이번 경기에서 제외/ }));
    const sheet = screen.getByRole("dialog", { name: "김민수님을 이번 경기에서 제외할까요?" });
    expect(within(sheet).getByText(/기록 있음/)).toBeInTheDocument();
    const q1 = within(sheet).getByRole("radiogroup", { name: "1Q · GK" });
    expect(within(q1).getByRole("radio", { name: /비워두기/ })).toHaveAttribute("aria-checked", "true");
    expect(within(q1).getByRole("radio", { name: /이준호/ })).toHaveAttribute("aria-checked", "false");
    await user.click(within(sheet).getByRole("button", { name: "제외하기" }));
    expect(excludeAttendee).toHaveBeenCalledWith("a1", [
      { matchId: "m0", attendeeId: null },
      { matchId: "m1", attendeeId: null },
    ], 0);
    await screen.findByText("김민수님을 제외했어요 · 득점 기록은 그대로예요");
  });
});
