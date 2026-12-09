import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuarterBar } from "@/components/game/QuarterBar";

const matches = [
  { id: "m0", home: "A" as const, away: "B" as const },
  { id: "m1", home: "B" as const, away: "C" as const },
  { id: "m2", home: "A" as const, away: "C" as const },
];

describe("QuarterBar", () => {
  it("칩마다 '1Q'와 두 팀 배지, 선택된 칩에만 aria-current", () => {
    render(<QuarterBar matches={matches} current={1} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    const chips = screen.getAllByRole("button");
    expect(chips).toHaveLength(4);
    expect(chips[0]).toHaveTextContent("1Q");
    expect(within(chips[0]).getByRole("img", { name: "A팀" })).toBeInTheDocument();
    expect(within(chips[0]).getByRole("img", { name: "B팀" })).toBeInTheDocument();
    expect(chips[1]).toHaveTextContent("2Q");
    expect(within(chips[1]).getByRole("img", { name: "C팀" })).toBeInTheDocument();
    expect(chips[1]).toHaveAttribute("aria-current", "true");
    expect(chips[0]).not.toHaveAttribute("aria-current");
    expect(chips[2]).not.toHaveAttribute("aria-current");
  });

  it("마지막은 '＋ 추가' 버튼이고 누르면 onAdd", async () => {
    const onAdd = vi.fn();
    render(<QuarterBar matches={matches} current={0} periodMode="quarter" onSelect={() => {}} onAdd={onAdd} />);
    const chips = screen.getAllByRole("button");
    const add = chips[chips.length - 1];
    expect(add).toHaveTextContent("＋");
    expect(add).toHaveTextContent("추가");
    await userEvent.setup().click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("칩을 누르면 onSelect(i)", async () => {
    const onSelect = vi.fn();
    render(<QuarterBar matches={matches} current={0} periodMode="quarter" onSelect={onSelect} onAdd={() => {}} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /^3Q/ }));
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it("전후반 경기는 '전반'·'후반'으로 표시한다", () => {
    render(
      <QuarterBar matches={matches.slice(0, 1).concat([{ id: "m9", home: "A", away: "B" }])} current={0} periodMode="half" onSelect={() => {}} />,
    );
    expect(screen.getByRole("button", { name: /^전반/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^후반/ })).toBeInTheDocument();
    // onAdd가 없으면 추가 버튼도 없다(보기 화면)
    expect(screen.queryByText("추가")).toBeNull();
  });
});
