import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const commitDraw = vi.fn();
const push = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  commitDraw: (...a: unknown[]) => commitDraw(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

import { DrawBoard } from "@/components/game/DrawBoard";
import type { TeamLabel } from "@/lib/teamColors";

const people = ["김민수", "이준호", "박서진", "최유리", "정하늘", "강도윤"].map((name, i) => ({ id: `p${i}`, name }));
const twoTeams: Record<TeamLabel, string[]> = { A: ["p0", "p1", "p2"], B: ["p3", "p4", "p5"], C: [] };

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  }));
}

function setup(props: Partial<React.ComponentProps<typeof DrawBoard>> = {}) {
  render(
    <DrawBoard
      teamId="t1"
      gameId="g1"
      teamCount={2}
      format={5}
      quarterCount={6}
      attendees={people}
      initial={twoTeams}
      committed={false}
      serverRev={0}
      {...props}
    />,
  );
  return userEvent.setup();
}

const card = (label: TeamLabel) => screen.getByRole("group", { name: `${label}팀` });
const namesIn = (label: TeamLabel) =>
  within(card(label))
    .getAllByRole("button")
    .map((b) => b.getAttribute("data-name"));
const nameButton = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

beforeEach(() => {
  commitDraw.mockReset();
  push.mockReset();
  refresh.mockReset();
  mockReducedMotion(false);
});
afterEach(() => vi.restoreAllMocks());

describe("DrawBoard 팀 카드", () => {
  it("팀마다 큰 팀 글자 배지와 인원수를 보여준다", () => {
    setup();
    for (const label of ["A", "B"] as const) {
      expect(within(card(label)).getByRole("img", { name: `${label}팀` })).toHaveTextContent(label);
      expect(within(card(label)).getByText("3명")).toBeInTheDocument();
    }
    expect(screen.queryByRole("group", { name: "C팀" })).toBeNull();
    expect(screen.getByText("이름 두 개를 차례로 누르면 서로 바꿀 수 있어요")).toBeInTheDocument();
  });

  it("팀 카드 위에 이름을 눌러 바꿀 수 있다는 한 줄 안내가 있다", () => {
    setup();
    const hint = screen.getByText("이름을 눌러 다른 팀 선수와 바꿀 수 있어요");
    expect(hint.compareDocumentPosition(card("A")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("팀 인원이 경기 인원보다 많으면 벤치 안내를 보여준다", () => {
    setup({ format: 2 });
    expect(within(card("A")).getByText("벤치 1명 · 쿼터마다 돌아가며 쉬어요")).toBeInTheDocument();
  });

  it("팀 인원이 경기 인원 이하이면 벤치 안내가 없다", () => {
    setup();
    expect(screen.queryByText(/쿼터마다 돌아가며 쉬어요/)).toBeNull();
  });
});

describe("DrawBoard 이름 교환", () => {
  it("이름 두 개를 차례로 누르면 팀이 바뀐다", async () => {
    const user = setup();
    await user.click(nameButton("김민수"));
    await user.click(nameButton("최유리"));
    expect(namesIn("A")).toEqual(["최유리", "이준호", "박서진"]);
    expect(namesIn("B")).toEqual(["김민수", "정하늘", "강도윤"]);
    expect(within(card("A")).getByText("3명")).toBeInTheDocument();
  });

  it("첫 번째로 누른 이름은 테두리와 '선택됨' 글자로 표시한다", async () => {
    const user = setup();
    await user.click(nameButton("김민수"));
    const btn = nameButton("김민수");
    expect(btn).toHaveAttribute("aria-pressed", "true");
    expect(within(btn).getByText("선택됨")).toBeInTheDocument();
    expect(btn.querySelector("[data-chip]")?.className).toMatch(/border-lime/);
    // 같은 이름을 다시 누르면 선택이 풀린다
    await user.click(btn);
    expect(nameButton("김민수")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("선택됨")).toBeNull();
  });
});

describe("DrawBoard 애니메이션", () => {
  it("새 추첨이면 사다리와 이름에 애니메이션 클래스가 붙는다", () => {
    setup();
    expect(document.querySelectorAll(".ladder-line").length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".drop-in").length).toBe(6);
  });

  it("prefers-reduced-motion이면 애니메이션 없이 결과가 바로 보인다", () => {
    mockReducedMotion(true);
    setup();
    expect(document.querySelectorAll(".ladder-line, .drop-in").length).toBe(0);
    expect(namesIn("A")).toEqual(["김민수", "이준호", "박서진"]);
  });

  it("이미 확정된 추첨은 애니메이션 없이 보여준다", () => {
    setup({ committed: true });
    expect(document.querySelectorAll(".ladder-line, .drop-in").length).toBe(0);
  });
});

describe("DrawBoard 확정된 추첨", () => {
  const confirmText = "다시 추첨하면 모든 쿼터(6개)의 배치가 처음으로 돌아가요.";

  it("[다시 추첨]은 확인 시트를 먼저 띄우고, 취소하면 아무것도 바뀌지 않는다", async () => {
    const user = setup({ committed: true });
    await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText(confirmText)).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(namesIn("A")).toEqual(["김민수", "이준호", "박서진"]);
    expect(namesIn("B")).toEqual(["최유리", "정하늘", "강도윤"]);
  });

  it("redraw sheet warns 기록된 득점 3개가 지워져요", async () => {
    const user = setup({ committed: true, goalCount: 3 });
    await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText(/모든 쿼터\(6개\)의 배치가 처음으로 돌아가요/)).toBeInTheDocument();
    expect(within(sheet).getByText("기록된 득점 3개가 지워져요")).toBeInTheDocument();
  });

  it("골이 없으면 득점 경고가 없다", async () => {
    const user = setup({ committed: true });
    await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
    expect(within(screen.getByRole("dialog")).queryByText(/기록된 득점/)).toBeNull();
  });

  it("[다시 추첨]을 확인하면 새로 추첨한다", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const user = setup({ committed: true });
    await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "다시 추첨" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect([...namesIn("A"), ...namesIn("B")].sort()).toEqual(people.map((p) => p.name).sort());
    expect(namesIn("A")).not.toEqual(["김민수", "이준호", "박서진"]);
  });

  it("이름을 누르면 확인 시트를 먼저 띄우고, 취소하면 선택되지 않는다", async () => {
    const user = setup({ committed: true });
    await user.click(nameButton("김민수"));
    expect(within(screen.getByRole("dialog")).getByText(confirmText)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(nameButton("김민수")).toHaveAttribute("aria-pressed", "false");
  });

  it("이름 교환을 확인하면 그 이름이 선택되고, 이후 교환은 다시 묻지 않는다", async () => {
    const user = setup({ committed: true });
    await user.click(nameButton("김민수"));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "다시 추첨" }));
    expect(nameButton("김민수")).toHaveAttribute("aria-pressed", "true");
    await user.click(nameButton("최유리"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(namesIn("A")).toEqual(["최유리", "이준호", "박서진"]);
  });

  it("바꾼 것이 없으면 [라인업 짜기]는 저장하지 않고 이동만 한다", async () => {
    const user = setup({ committed: true });
    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    expect(commitDraw).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/lineup?from=draw");
  });
});

describe("DrawBoard 라인업 짜기", () => {
  it("교환한 결과를 commitDraw로 저장한 뒤 라인업으로 간다", async () => {
    commitDraw.mockResolvedValue({ ok: true, data: undefined });
    const user = setup();
    await user.click(nameButton("김민수"));
    await user.click(nameButton("최유리"));
    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/t/t1/g/g1/lineup?from=draw"));
    expect(commitDraw).toHaveBeenCalledWith("g1", { A: ["p3", "p1", "p2"], B: ["p0", "p4", "p5"], C: [] });
  });

  it("저장에 실패하면 이동하지 않는다", async () => {
    commitDraw.mockResolvedValue({ ok: false, reason: "invalid_draw" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    await waitFor(() => expect(commitDraw).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });
});

describe("DrawBoard 서버 값 다시 맞추기(Activity로 보존된 화면)", () => {
  const other: Record<TeamLabel, string[]> = { A: ["p3", "p4", "p5"], B: ["p0", "p1", "p2"], C: [] };
  const props = {
    teamId: "t1",
    gameId: "g1",
    teamCount: 2 as const,
    format: 5,
    quarterCount: 6,
    attendees: people,
  };

  it("serverRev가 바뀌면 서버가 준 팀으로 다시 맞춘다", () => {
    mockReducedMotion(true);
    const { rerender } = render(<DrawBoard {...props} initial={twoTeams} committed serverRev={1} />);
    expect(namesIn("A")).toEqual(["김민수", "이준호", "박서진"]);
    rerender(<DrawBoard {...props} initial={other} committed serverRev={2} />);
    expect(namesIn("A")).toEqual(["최유리", "정하늘", "강도윤"]);
  });

  it("serverRev가 같으면 화면에서 뽑은 팀을 유지한다", () => {
    mockReducedMotion(true);
    const { rerender } = render(<DrawBoard {...props} initial={twoTeams} committed={false} serverRev={1} />);
    rerender(<DrawBoard {...props} initial={other} committed={false} serverRev={1} />);
    expect(namesIn("A")).toEqual(["김민수", "이준호", "박서진"]);
  });
});

describe("DrawBoard 묶음", () => {
  // 김민수·최유리 묶음 1
  const bundled = people.map((p) => ({ ...p, bundle: p.id === "p0" || p.id === "p3" ? 1 : null }));
  const teamOf = (name: string) => (namesIn("A").includes(name) ? "A" : "B");

  it("묶인 사람 이름 옆에 🔗번호", () => {
    setup({ attendees: bundled });
    expect(nameButton("김민수")).toHaveTextContent("🔗1");
    expect(nameButton("최유리")).toHaveTextContent("🔗1");
    expect(nameButton("이준호")).not.toHaveTextContent("🔗");
  });

  it("[다시 추첨]은 묶음을 같은 팀으로 지킨다", async () => {
    const user = setup({ attendees: bundled });
    for (let i = 0; i < 8; i++) {
      await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
      expect(teamOf("김민수")).toBe(teamOf("최유리"));
    }
  });

  it("이름 교환은 묶음을 깨도 경고 없이 바꾼다", async () => {
    const user = setup({ attendees: bundled });
    // 초기: 김민수(A)·최유리(B)로 이미 떨어져 있다. 김민수 ↔ 이준호 교환
    await user.click(nameButton("김민수"));
    await user.click(nameButton("최유리"));
    expect(namesIn("A")).toContain("최유리");
    expect(namesIn("B")).toContain("김민수");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("서버가 bundles_unbalanced로 거부하면 안내하고 새로 불러온다", async () => {
    commitDraw.mockResolvedValue({ ok: false, reason: "bundles_unbalanced" });
    const user = setup({ attendees: bundled });
    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });
});

describe("DrawBoard 인원 부족(추첨 뒤 제외)", () => {
  it("redrawBlock이 있으면 [다시 추첨]은 비활성 + 이유 글, 이름 교환도 하지 않고 [라인업 짜기]는 저장 없이 이동한다", async () => {
    const user = setup({
      committed: true,
      attendees: people.slice(0, 3),
      initial: { A: ["p0", "p1"], B: ["p2"], C: [] },
      redrawBlock: "참석자가 4명 이상이어야 다시 추첨할 수 있어요",
    });
    expect(screen.getByRole("button", { name: "↻ 다시 추첨" })).toBeDisabled();
    expect(screen.getByText("참석자가 4명 이상이어야 다시 추첨할 수 있어요")).toBeInTheDocument();
    await user.click(nameButton("김민수"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(nameButton("김민수")).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    expect(commitDraw).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/lineup?from=draw");
  });
});

