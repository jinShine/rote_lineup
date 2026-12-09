import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/features/games/actions", () => ({ saveSlots: vi.fn(), addMatch: vi.fn(), copyPrevious: vi.fn(), publishGame: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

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
