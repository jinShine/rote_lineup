import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExcludeSheet } from "@/components/game/ExcludeSheet";
import { applyExclusion, excludeRows } from "@/lib/game/exclude";
import type { Slot } from "@/lib/game/placements";

const field = (attendeeId: string, pos: string, x = 50, d = 0.5): Slot => ({ attendeeId, role: "field", pos, x, d });
const bench = (attendeeId: string): Slot => ({ attendeeId, role: "bench", pos: null, x: 0, d: 0 });

const rows = [
  { matchId: "m0", label: "1Q", pos: "GK", candidates: [{ id: "b1", name: "벤치1" }, { id: "b2", name: "벤치2" }], recorded: false },
  { matchId: "m2", label: "3Q", pos: "FW", candidates: [], recorded: false },
];

function setup(onSubmit = vi.fn(), busy = false) {
  const onClose = vi.fn();
  render(<ExcludeSheet name="김민수" rows={rows} busy={busy} onClose={onClose} onSubmit={onSubmit} />);
  return { user: userEvent.setup(), onSubmit, onClose };
}

describe("ExcludeSheet", () => {
  it("하프 경기는 '뛰기로 한 하프'", () => {
    render(<ExcludeSheet name="김민수" rows={rows} unit="하프" busy={false} onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText("뛰기로 한 하프의 빈자리를 채울 사람을 골라주세요")).toBeInTheDocument();
  });

  it("제목·본문·쿼터마다 '{label} · {pos}' 행", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "김민수님을 이번 경기에서 제외할까요?" })).toBeInTheDocument();
    expect(screen.getByText("뛰기로 한 쿼터의 빈자리를 채울 사람을 골라주세요")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "1Q · GK" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "3Q · FW" })).toBeInTheDocument();
  });

  it("기본 선택은 첫 번째 벤치 선수, 선택은 ✓ 글자로도 보인다", () => {
    setup();
    const q1 = screen.getByRole("radiogroup", { name: "1Q · GK" });
    const first = within(q1).getByRole("radio", { name: /벤치1/ });
    expect(first).toHaveAttribute("aria-checked", "true");
    expect(first.textContent).toContain("✓");
    expect(within(q1).getByRole("radio", { name: /벤치2/ })).toHaveAttribute("aria-checked", "false");
    expect(within(q1).getByRole("radio", { name: /비워두기/ })).toHaveAttribute("aria-checked", "false");
  });

  it("벤치 선수가 없으면 '비워두기'만 있고 선택돼 있다", () => {
    setup();
    const q3 = screen.getByRole("radiogroup", { name: "3Q · FW" });
    const options = within(q3).getAllByRole("radio");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("비워두기");
    expect(options[0]).toHaveAttribute("aria-checked", "true");
  });

  it("[제외하기]는 고른 사람으로 fills를 보낸다(비워두기는 null)", async () => {
    const { user, onSubmit } = setup();
    await user.click(within(screen.getByRole("radiogroup", { name: "1Q · GK" })).getByRole("radio", { name: /벤치2/ }));
    await user.click(screen.getByRole("button", { name: "제외하기" }));
    expect(onSubmit).toHaveBeenCalledWith([
      { matchId: "m0", attendeeId: "b2" },
      { matchId: "m2", attendeeId: null },
    ]);
  });

  it("[취소]는 닫기만 한다, 저장 중이면 [제외하기] 비활성", async () => {
    const { user, onSubmit, onClose } = setup(vi.fn(), true);
    expect(screen.getByRole("button", { name: "제외하기" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(onClose).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("recorded rows default to 비워두기 with 기록 있음", async () => {
    const onSubmit = vi.fn();
    render(
      <ExcludeSheet
        name="김민수"
        rows={[{ ...rows[0], recorded: true }, rows[1]]}
        busy={false}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    // 기록 있는 1Q: 제목 뒤 "· 기록 있음" 글자, 기본은 비워두기(벤치 선수는 고를 수 있다)
    expect(screen.getByText("1Q · GK").textContent).toBe("1Q · GK · 기록 있음");
    const q1 = screen.getByRole("radiogroup", { name: "1Q · GK" });
    expect(within(q1).getByRole("radio", { name: /비워두기/ })).toHaveAttribute("aria-checked", "true");
    expect(within(q1).getByRole("radio", { name: /벤치1/ })).toHaveAttribute("aria-checked", "false");
    // 기록 없는 3Q에는 표시가 없다
    expect(screen.getAllByText(/기록 있음/)).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole("button", { name: "제외하기" }));
    expect(onSubmit).toHaveBeenCalledWith([
      { matchId: "m0", attendeeId: null },
      { matchId: "m2", attendeeId: null },
    ]);
  });

  it("뛰기로 한 쿼터가 없으면 본문 없이 확인만", () => {
    render(<ExcludeSheet name="정" rows={[]} busy={false} onClose={() => {}} onSubmit={() => {}} />);
    expect(screen.queryByText("뛰기로 한 쿼터의 빈자리를 채울 사람을 골라주세요")).toBeNull();
    expect(screen.getByRole("button", { name: "제외하기" })).toBeEnabled();
  });
});

describe("excludeRows / applyExclusion", () => {
  const attendees = [
    { id: "x", name: "제외", label: "A" as const },
    { id: "a2", name: "에이투", label: "A" as const },
    { id: "a3", name: "에이삼", label: "A" as const },
    { id: "b1", name: "비원", label: "B" as const },
  ];
  const matches = [
    { id: "m0", home: "A" as const, away: "B" as const },
    { id: "m1", home: "A" as const, away: "B" as const },
    { id: "m2", home: "A" as const, away: "B" as const },
  ];
  const slots: Record<string, Slot[]> = {
    m0: [field("x", "GK", 50, 0), bench("a3"), field("a2", "FW"), bench("b1")],
    m1: [bench("x"), field("a2", "FW"), field("a3", "GK")],
    m2: [field("x", "FW", 30, 0.9), field("a2", "GK"), field("a3", "DF"), bench("b1")],
  };

  it("제외자가 필드였던 쿼터만, 같은 팀 그 쿼터 벤치 선수를 참석자 순서로", () => {
    const r = excludeRows("x", attendees, matches, slots, (i) => `${i + 1}Q`, new Set(["m2"]));
    expect(r).toEqual([
      { matchId: "m0", label: "1Q", pos: "GK", candidates: [{ id: "a3", name: "에이삼" }], recorded: false },
      { matchId: "m2", label: "3Q", pos: "FW", candidates: [], recorded: true },
    ]);
  });

  it("제외자를 모든 쿼터에서 빼고, 고른 벤치 선수를 그 자리로 올린다", () => {
    const next = applyExclusion(slots, "x", [
      { matchId: "m0", attendeeId: "a3" },
      { matchId: "m2", attendeeId: null },
    ]);
    expect(next.m0).toEqual([field("a3", "GK", 50, 0), field("a2", "FW"), bench("b1")]);
    expect(next.m1).toEqual([field("a2", "FW"), field("a3", "GK")]);
    expect(next.m2).toEqual([field("a2", "GK"), field("a3", "DF"), bench("b1")]);
  });
});
