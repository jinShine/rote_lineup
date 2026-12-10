import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SharedLineup } from "@/components/share/SharedLineup";
import { findMe, meStorageKey } from "@/lib/game/whoAmI";
import { inviteMetadata, sharedMetadata } from "@/lib/game/shareMeta";
import type { SharedSnapshot } from "@/lib/game/snapshot";

const TOKEN = "tok123";
const KEY = meStorageKey(TOKEN);

const snapshot: SharedSnapshot = {
  game: {
    starts_at: "2026-12-11T11:00:00+00:00",
    venue: "상암 B구장",
    sport: "futsal",
    period_mode: "quarter",
    format: 5,
    team_count: 3,
    quarter_minutes: 15,
  },
  attendees: [
    { key: "A1", name: "김민수", side: "A" },
    { key: "B1", name: "박서진", side: "B" },
    { key: "C1", name: "최유리", side: "C" },
  ],
  // order가 섞여 와도 order 순으로 본다
  matches: [
    {
      order: 2,
      home: "A",
      away: "C",
      slots: [
        { key: "A1", role: "field", pos: "GK", x: 50, d: 0.03 },
        { key: "C1", role: "field", pos: "FW", x: 50, d: 0.8 },
      ],
    },
    {
      order: 0,
      home: "A",
      away: "B",
      slots: [
        { key: "A1", role: "bench", pos: null, x: 0, d: 0 },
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
    {
      order: 3,
      home: "A",
      away: "B",
      slots: [{ key: "A1", role: "field", pos: "DF", x: 50, d: 0.4 }],
    },
  ],
};

const current = () => within(screen.getByRole("navigation", { name: "쿼터 목록" })).getByRole("button", { current: true });

beforeEach(() => localStorage.clear());

describe("findMe", () => {
  it("이름으로 찾아 필드로 뛰는 쿼터(order 순)를 모은다. 벤치는 출전이 아니다", () => {
    const me = findMe(snapshot, "김민수");
    expect(me).toEqual({ key: "A1", name: "김민수", side: "A", periods: [{ index: 2, pos: "GK" }, { index: 3, pos: "DF" }] });
  });

  it("없는 이름은 null, 같은 이름이 둘이면 앞사람", () => {
    expect(findMe(snapshot, "없는사람")).toBeNull();
    const dup = { ...snapshot, attendees: [...snapshot.attendees, { key: "C9", name: "김민수", side: "C" as const }] };
    expect(findMe(dup, "김민수")?.key).toBe("A1");
  });
});

describe("나는 누구?", () => {
  it("고르면 이름을 저장하고, 내가 처음 뛰는 쿼터로 이동해 '나' 배지와 내 출전 카드를 보여준다", async () => {
    const user = userEvent.setup();
    render(<SharedLineup token={TOKEN} teamName="FC 수요일" snapshot={snapshot} />);
    expect(current()).toHaveTextContent("1Q");

    await user.click(screen.getByRole("button", { name: "나는 누구?" }));
    const sheet = screen.getByRole("dialog", { name: "나는 누구예요?" });
    // 참석자마다 팀 배지 + 이름
    expect(within(sheet).getAllByRole("button")).toHaveLength(3);
    await user.click(within(sheet).getByRole("button", { name: /김민수/ }));

    // key가 아니라 이름을 저장한다
    expect(localStorage.getItem(KEY)).toBe("김민수");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(current()).toHaveTextContent("3Q");

    const card = screen.getByRole("region", { name: "내 출전" });
    expect(within(card).getByText("내 출전 2쿼터")).toBeInTheDocument();
    expect(within(card).getByText("김민수")).toBeInTheDocument();
    // 경기장의 나: 화면 읽기 글에도 "나"
    expect(within(screen.getByTestId("pitch")).getByText("김민수(나), A팀, GK")).toBeInTheDocument();
    expect(within(screen.getByTestId("pitch")).getByText("나")).toBeInTheDocument();
  });

  it("출전 쿼터 칩을 누르면 그 쿼터로 간다", async () => {
    localStorage.setItem(KEY, "김민수");
    const user = userEvent.setup();
    render(<SharedLineup token={TOKEN} teamName="FC" snapshot={snapshot} />);
    const card = screen.getByRole("region", { name: "내 출전" });
    // 저장된 나가 있으면 처음부터 내 첫 출전 쿼터
    expect(current()).toHaveTextContent("3Q");
    await user.click(within(card).getByRole("button", { name: /4Q/ }));
    expect(current()).toHaveTextContent("4Q");
    expect(within(screen.getByTestId("pitch")).getByText("김민수(나), A팀, DF")).toBeInTheDocument();
  });

  it("[바꾸기]로 다시 고른다", async () => {
    localStorage.setItem(KEY, "김민수");
    const user = userEvent.setup();
    render(<SharedLineup token={TOKEN} teamName="FC" snapshot={snapshot} />);
    await user.click(screen.getByRole("button", { name: "바꾸기" }));
    await user.click(within(screen.getByRole("dialog", { name: "나는 누구예요?" })).getByRole("button", { name: /최유리/ }));
    expect(localStorage.getItem(KEY)).toBe("최유리");
    expect(current()).toHaveTextContent("2Q");
    expect(within(screen.getByRole("region", { name: "내 출전" })).getByText("내 출전 2쿼터")).toBeInTheDocument();
  });

  it("저장된 이름이 새 스냅샷에 없으면 조용히 해제한다", () => {
    localStorage.setItem(KEY, "떠난사람");
    render(<SharedLineup token={TOKEN} teamName="FC" snapshot={snapshot} />);
    expect(screen.queryByRole("region", { name: "내 출전" })).toBeNull();
    expect(screen.getByRole("button", { name: "나는 누구?" })).toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(current()).toHaveTextContent("1Q");
  });

  it("전후반 경기는 하프 단위로 센다", () => {
    localStorage.setItem(KEY, "김민수");
    const half: SharedSnapshot = {
      ...snapshot,
      game: { ...snapshot.game, period_mode: "half", team_count: 2 },
      matches: [
        { order: 0, home: "A", away: "B", slots: [{ key: "A1", role: "field", pos: "GK", x: 50, d: 0.03 }] },
        { order: 1, home: "A", away: "B", slots: [{ key: "A1", role: "field", pos: "GK", x: 50, d: 0.03 }] },
      ],
    };
    render(<SharedLineup token={TOKEN} teamName="FC" snapshot={half} />);
    const card = screen.getByRole("region", { name: "내 출전" });
    expect(within(card).getByText("내 출전 2하프")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /전반/ })).toBeInTheDocument();
  });

  it("저장소를 못 쓰는 브라우저에서도 고를 수 있다(이번 화면만)", async () => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      const user = userEvent.setup();
      render(<SharedLineup token={TOKEN} teamName="FC" snapshot={snapshot} />);
      await user.click(screen.getByRole("button", { name: "나는 누구?" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /김민수/ }));
      expect(within(screen.getByRole("region", { name: "내 출전" })).getByText("내 출전 2쿼터")).toBeInTheDocument();
    } finally {
      Storage.prototype.setItem = orig;
    }
  });
});

describe("링크 미리보기 메타", () => {
  it("게시본: 모임 이름 · 짧은 날짜, 구장 · 형식 라인업, 검색 제외", () => {
    const m = sharedMetadata({ kind: "ok", teamName: "FC 수요일", publishedAt: "x", rev: 1, snapshot });
    expect(m.title).toBe("FC 수요일 · 12/11 (금)");
    expect(m.description).toBe("상암 B구장 · 풋살 5대5 라인업");
    expect(m.openGraph).toMatchObject({ title: "FC 수요일 · 12/11 (금)", description: "상암 B구장 · 풋살 5대5 라인업" });
    expect(m.robots).toEqual({ index: false, follow: false });
  });

  it("구장이 없으면 형식만", () => {
    const m = sharedMetadata({ kind: "ok", teamName: "FC", publishedAt: "x", rev: 1, snapshot: { ...snapshot, game: { ...snapshot.game, venue: null } } });
    expect(m.description).toBe("풋살 5대5 라인업");
  });

  it("없거나 닫혔거나 미게시·오류면 일반 제목", () => {
    for (const kind of ["not_found", "closed", "unpublished", "error"] as const) {
      const m = sharedMetadata({ kind });
      expect(m.title).toBe("로테 라인업");
      expect(m.description).toBeUndefined();
      expect(m.robots).toEqual({ index: false, follow: false });
    }
  });

  it("미리보기 정보를 바꿔도 기본 이미지를 잃지 않는다(카톡 미리보기 이미지)", () => {
    const shared = sharedMetadata({ kind: "ok", teamName: "FC", publishedAt: "x", rev: 1, snapshot });
    const invite = inviteMetadata("FC 수요일");
    for (const m of [shared, invite]) {
      expect(m.openGraph?.images).toEqual([
        { url: "/opengraph-image.png", width: 1200, height: 630, alt: "로테 · 오늘 라인업, 단톡방 링크 하나로." },
      ]);
    }
  });

  it("초대 링크: 모임 이름, 없으면 일반 제목", () => {
    expect(inviteMetadata("FC 수요일").title).toBe("FC 수요일에 초대받았어요");
    expect(inviteMetadata(null).title).toBe("로테");
  });
});
