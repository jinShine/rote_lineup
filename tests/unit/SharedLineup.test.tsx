import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SharedLineup } from "@/components/share/SharedLineup";
import { parseShared, type SharedSnapshot } from "@/lib/game/snapshot";
import type { SharedGoals } from "@/lib/game/sharedGoals";

const snapshot: SharedSnapshot = {
  game: {
    starts_at: "2026-12-13T10:00:00+00:00",
    venue: "상암 B구장",
    sport: "futsal",
    period_mode: "quarter",
    format: 5,
    team_count: 3,
    quarter_minutes: 15,
  },
  attendees: [
    { key: "A1", name: "김민수", side: "A" },
    { key: "A2", name: "이준호", side: "A" },
    { key: "B1", name: "박서진", side: "B" },
    { key: "C1", name: "최유리", side: "C" },
  ],
  matches: [
    {
      order: 0,
      home: "A",
      away: "B",
      slots: [
        { key: "A1", role: "field", pos: "GK", x: 50, d: 0.03 },
        { key: "A2", role: "bench", pos: null, x: 0, d: 0 },
        { key: "B1", role: "field", pos: "FW", x: 30, d: 0.8 },
      ],
    },
    {
      order: 1,
      home: "B",
      away: "C",
      slots: [
        { key: "B1", role: "field", pos: "GK", x: 50, d: 0.03 },
        { key: "C1", role: "field", pos: "DF", x: 50, d: 0.4 },
      ],
    },
  ],
};

describe("SharedLineup(보기 링크)", () => {
  it("모임 이름·날짜·경기 요약과 첫 쿼터 배치·벤치를 읽기 전용으로 보여준다", () => {
    render(<SharedLineup token="t" teamName="FC 수요일" snapshot={snapshot} />);
    expect(screen.getByText("FC 수요일")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "12월 13일 (일) 19:00" })).toBeInTheDocument();
    expect(screen.getByText("상암 B구장 · 풋살 5대5 · 3팀")).toBeInTheDocument();
    const pitch = screen.getByTestId("pitch");
    expect(within(pitch).getByText("김민수, A팀, GK")).toBeInTheDocument();
    expect(within(pitch).getByText("박서진, B팀, FW")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "벤치" })).getByText("이준호")).toBeInTheDocument();
    // 편집용 선수 원이 아니다(누를 수 없고 터치 스크롤을 막지 않는다)
    expect(within(pitch).queryAllByRole("button")).toHaveLength(0);
    expect(within(screen.getByRole("group", { name: "벤치" })).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("광고 없음")).toBeInTheDocument();
  });

  it("쿼터 칩에 추가 버튼이 없고, 칩을 누르면 그 쿼터 배치로 바뀐다", async () => {
    render(<SharedLineup token="t" teamName="FC 수요일" snapshot={snapshot} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    expect(within(nav).getAllByRole("button")).toHaveLength(2);
    expect(within(nav).queryByRole("button", { name: /추가/ })).toBeNull();
    await userEvent.setup().click(within(nav).getByRole("button", { name: /2Q/ }));
    const pitch = screen.getByTestId("pitch");
    expect(within(pitch).getByText("최유리, C팀, DF")).toBeInTheDocument();
    expect(within(pitch).queryByText(/김민수/)).toBeNull();
  });

  it("장소가 없으면 요약에서 뺀다", () => {
    render(<SharedLineup token="t" teamName="FC" snapshot={{ ...snapshot, game: { ...snapshot.game, venue: null } }} />);
    expect(screen.getByText("풋살 5대5 · 3팀")).toBeInTheDocument();
  });
});

describe("SharedLineup 점수", () => {
  const keyed: SharedSnapshot = { ...snapshot, matches: snapshot.matches.map((m, i) => ({ ...m, key: `k${i}` })) };
  const goals: SharedGoals = {
    k0: {
      home: 2,
      away: 1,
      drawMarked: false,
      scorers: [
        { side: "A", name: "서동현" },
        { side: "B", name: "김민수" },
      ],
    },
  };
  // 서동현 2골(같은 사람이 두 번)
  const repeated: SharedGoals = {
    k0: { ...goals.k0, scorers: [...goals.k0.scorers, { side: "A", name: "서동현" }] },
  };

  // 같은 사람의 골은 이름을 되풀이하지 않고 처음 넣은 순서대로 "이름 골수"로 묶는다
  it('chip shows 2:1 and selected line "A팀 2 : 1 B팀 · 득점 서동현 2, 김민수"', async () => {
    render(<SharedLineup token="t" teamName="FC" snapshot={keyed} goals={repeated} />);
    const nav = screen.getByRole("navigation", { name: "쿼터 목록" });
    expect(within(nav).getByRole("button", { name: /1Q/ })).toHaveTextContent("2:1");
    expect(within(nav).getByRole("button", { name: /2Q/ })).not.toHaveTextContent(":");
    expect(screen.getByText("A팀 2 : 1 B팀 · 득점 서동현 2, 김민수")).toBeInTheDocument();
    // 기록 없는 쿼터는 점수 줄이 없다
    await userEvent.setup().click(within(nav).getByRole("button", { name: /2Q/ }));
    expect(screen.queryByText(/B팀 \d+ : \d+ C팀/)).toBeNull();
  });

  it("득점자가 없으면 ' · 득점 …'을 뺀다", () => {
    render(<SharedLineup token="t" teamName="FC" snapshot={keyed} goals={{ k0: { home: 1, away: 0, drawMarked: false, scorers: [] } }} />);
    expect(screen.getByText("A팀 1 : 0 B팀")).toBeInTheDocument();
  });

  it("summary card only when any record", () => {
    const { unmount } = render(<SharedLineup token="t" teamName="FC" snapshot={keyed} goals={{}} />);
    expect(screen.queryByRole("region", { name: "결과 요약" })).toBeNull();
    unmount();
    render(<SharedLineup token="t" teamName="FC" snapshot={keyed} goals={goals} />);
    const card = screen.getByRole("region", { name: "결과 요약" });
    expect(card).toHaveTextContent("🏆 1위 A팀 1승 0무 0패 / 2위 C팀 0승 0무 0패 / 3위 B팀 0승 0무 1패");
    // 동률이면 이름을 "·"로 잇는다
    expect(card).toHaveTextContent("⚽ 득점왕 김민수·서동현 1골");
  });

  it("key 없는 옛 스냅샷은 기록 없음으로 그린다", () => {
    render(<SharedLineup token="t" teamName="FC" snapshot={snapshot} goals={goals} />);
    expect(screen.queryByRole("region", { name: "결과 요약" })).toBeNull();
    expect(screen.queryByText(/2 : 1/)).toBeNull();
  });
});

describe("parseShared", () => {
  it("null은 not_found, closed·unpublished는 그대로", () => {
    expect(parseShared(null)).toEqual({ kind: "not_found" });
    expect(parseShared({ closed: true })).toEqual({ kind: "closed" });
    expect(parseShared({ unpublished: true })).toEqual({ kind: "unpublished" });
  });

  it("게시본은 ok와 모임 이름·게시 리비전·스냅샷", () => {
    const r = parseShared({ team_name: "FC", published_at: "2026-12-09T10:00:00Z", rev: 7, snapshot });
    expect(r).toEqual({ kind: "ok", teamName: "FC", publishedAt: "2026-12-09T10:00:00Z", rev: 7, snapshot });
  });

  it("rev가 없으면(이전 형식) 0", () => {
    const r = parseShared({ team_name: "FC", published_at: "2026-12-09T10:00:00Z", snapshot });
    expect(r).toMatchObject({ kind: "ok", rev: 0 });
  });

  it("모양이 틀린 값은 not_found", () => {
    expect(parseShared({ team_name: "FC", snapshot: { game: null } })).toEqual({ kind: "not_found" });
    expect(parseShared("x")).toEqual({ kind: "not_found" });
  });
});
