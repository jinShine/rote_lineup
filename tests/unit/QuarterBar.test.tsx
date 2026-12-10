import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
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

  it("shows score text on recorded chips", () => {
    render(<QuarterBar matches={matches} current={0} periodMode="quarter" onSelect={() => {}} scores={["2:1", null, "0:0"]} />);
    expect(screen.getByRole("button", { name: /1Q.*2:1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /3Q.*0:0/ })).toBeInTheDocument();
    // 기록 없는 쿼터에는 점수 글자가 없다
    expect(screen.getByRole("button", { name: /^2Q/ })).not.toHaveTextContent(/\d:\d/);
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

// jsdom은 레이아웃이 없어서 크기와 위치를 흉내 낸다: 바 300px, 칩 58px + 간격 6px, 왼쪽 여백 18px
describe("QuarterBar 가로 넘침", () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, home: "A" as const, away: "B" as const }));
  const chipIndex = (el: HTMLElement) => Array.from(el.parentElement?.children ?? []).indexOf(el);
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "NAV" ? 300 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      // 칩 6개 + 추가 칩 = 7개
      return this.tagName === "NAV" ? 18 + 7 * 64 + 18 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BUTTON" ? 18 + chipIndex(this) * 64 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BUTTON" ? 58 : 0;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("오른쪽에 더 있으면 끝 페이드를 보여주고, 끝까지 스크롤하면 숨긴다", () => {
    render(<QuarterBar matches={six} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    expect(screen.getByTestId("qbar-more")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    nav.scrollLeft = 484 - 300;
    fireEvent.scroll(nav);
    expect(screen.queryByTestId("qbar-more")).toBeNull();
  });

  it("넘치지 않으면 페이드가 없다", () => {
    render(<QuarterBar matches={six.slice(0, 2)} current={0} periodMode="quarter" onSelect={() => {}} />);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
    fireEvent.scroll(screen.getByRole("navigation"));
    expect(screen.queryByTestId("qbar-more")).toBeNull();
  });

  it("선택된 칩이 보이도록 바만 가로로 스크롤한다(scrollIntoView를 쓰지 않는다)", () => {
    const into = vi.fn();
    HTMLElement.prototype.scrollIntoView = into;
    const { rerender } = render(<QuarterBar matches={six} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    expect(nav.scrollLeft).toBe(0);
    // 6Q 칩: 18 + 5*64 = 338 ~ 396 → 오른쪽 끝(여백 18 포함)이 보이도록
    rerender(<QuarterBar matches={six} current={5} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    expect(nav.scrollLeft).toBe(396 + 18 - 300);
    // 다시 1Q로 가면 왼쪽으로
    rerender(<QuarterBar matches={six} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    expect(nav.scrollLeft).toBe(0);
    expect(into).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });

  // 재현(e2e): 1Q를 고른 채 바를 오른쪽 끝까지 밀어 [추가]를 눌렀는데 끊겨서 추가되지 않았다 →
  // 다시 연결된 뒤 1Q는 그대로 두고 다른 쿼터 순서만 바꾸면 고른 칩 번호·개수가 그대로라 바가 돌아오지 않았다
  it("고른 번호·개수가 그대로여도 쿼터 목록(순서)이 바뀌면 고른 칩을 다시 보인다", () => {
    const { rerender } = render(<QuarterBar matches={six} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    // 사용자가 바를 오른쪽 끝으로 민다
    nav.scrollLeft = 184;
    fireEvent.scroll(nav);
    const reordered = [six[0], six[2], six[1], ...six.slice(3)];
    rerender(<QuarterBar matches={reordered} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    expect(nav.scrollLeft).toBe(0);
  });

  it("같은 목록으로 다시 그려지기만 하면 사용자가 민 위치를 건드리지 않는다", () => {
    const { rerender } = render(<QuarterBar matches={six} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    nav.scrollLeft = 184;
    rerender(<QuarterBar matches={six.map((m) => ({ ...m }))} current={0} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} adding />);
    expect(nav.scrollLeft).toBe(184);
  });

  it("바 폭이 바뀌면(회전·창 크기) 고른 칩을 다시 보인다. 폭이 그대로인 resize는 무시한다", () => {
    render(<QuarterBar matches={six} current={5} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    expect(nav.scrollLeft).toBe(396 + 18 - 300);
    // 폭은 그대로(주소창 접힘 등): 사용자가 민 위치 유지
    nav.scrollLeft = 0;
    fireEvent(window, new Event("resize"));
    expect(nav.scrollLeft).toBe(0);
    // 폭이 200으로 줄면 6Q가 다시 보이게
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "NAV" ? 200 : 0;
    });
    fireEvent(window, new Event("resize"));
    expect(nav.scrollLeft).toBe(396 + 18 - 200);
  });

  it("<Activity>로 숨겼다 다시 보이면 고른 칩을 다시 보인다", () => {
    const bar = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <QuarterBar matches={six} current={5} periodMode="quarter" onSelect={() => {}} onAdd={() => {}} />
      </Activity>
    );
    const { rerender } = render(bar("visible"));
    const nav = screen.getByRole("navigation", { name: "쿼터 목록", hidden: true });
    rerender(bar("hidden"));
    nav.scrollLeft = 0;
    rerender(bar("visible"));
    expect(nav.scrollLeft).toBe(396 + 18 - 300);
  });
});
