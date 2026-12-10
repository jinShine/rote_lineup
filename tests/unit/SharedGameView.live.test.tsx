import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import type { SharedResult, SharedSnapshot } from "@/lib/game/snapshot";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// 가짜 Realtime 채널과 RPC. 테스트가 신호를 직접 보낸다
type Listener = { event: string; cb: (msg: { payload?: unknown }) => void };
const rt = {
  listeners: [] as Listener[],
  onStatus: null as null | ((s: string) => void),
  removed: 0,
  topics: [] as string[],
  rpc: vi.fn(),
};
vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({
    channel: (topic: string) => {
      rt.topics.push(topic);
      const ch = {
        on: (_t: string, filter: { event: string }, cb: Listener["cb"]) => {
          rt.listeners.push({ event: filter.event, cb });
          return ch;
        },
        subscribe: (cb: (s: string) => void) => {
          rt.onStatus = cb;
          cb("SUBSCRIBED");
          return ch;
        },
      };
      return ch;
    },
    removeChannel: async () => {
      rt.removed += 1;
      rt.listeners = [];
    },
    rpc: rt.rpc,
  }),
}));

// 열람 기록은 이 파일의 관심사가 아니다(rpc 호출 수를 세므로 끈다)
vi.mock("@/lib/metrics", () => ({ logShareView: () => Promise.resolve() }));

import { SharedGameView } from "@/components/share/SharedGameView";

const game: SharedSnapshot["game"] = {
  starts_at: "2026-12-13T10:00:00+00:00",
  venue: null,
  sport: "futsal",
  period_mode: "quarter",
  format: 5,
  team_count: 2,
  quarter_minutes: 15,
  published_by_name: "운영킴",
};
const attendees: SharedSnapshot["attendees"] = [
  { key: "A1", name: "김민수", side: "A" },
  { key: "B1", name: "박서진", side: "B" },
];
const m = (order: number, aPos: string): SharedSnapshot["matches"][number] => ({
  order,
  home: "A",
  away: "B",
  slots: [
    { key: "A1", role: "field", pos: aPos, x: 50, d: 0.03 },
    { key: "B1", role: "field", pos: "GK", x: 50, d: 0.03 },
  ],
});
const v1: SharedSnapshot = { game, attendees, matches: [m(0, "GK"), m(1, "GK"), m(2, "GK")] };
// 2Q에서 김민수 포지션이 바뀐 게시본(박서진이 게시)
const v2: SharedSnapshot = {
  game: { ...game, published_by_name: "박서진" },
  attendees,
  matches: [m(0, "GK"), m(1, "FW"), m(2, "GK")],
};
const ok = (rev: number, snapshot: SharedSnapshot): SharedResult => ({ kind: "ok", teamName: "FC", publishedAt: "x", rev, snapshot });
const rpcOk = (rev: number, snapshot: SharedSnapshot) => ({
  data: { team_name: "FC", published_at: "x", rev, snapshot },
  error: null,
});

const signal = async (payload: unknown, event = "published") => {
  await act(async () => {
    rt.listeners.filter((l) => l.event === event).forEach((l) => l.cb({ payload }));
  });
};
// 이름별 RPC 호출 수
const calls = (name: string) => rt.rpc.mock.calls.filter((c) => c[0] === name).length;
// get_shared_goals 응답
const rpcGoals = (matches: unknown[]) => ({ data: { matches }, error: null });
const chip = (name: RegExp) => within(screen.getByRole("navigation", { name: "쿼터 목록" })).getByRole("button", { name });
const BANNER = "방금 라인업이 바뀌었어요 · 2Q 배치 변경 (박서진님)";

beforeEach(() => {
  rt.listeners = [];
  rt.onStatus = null;
  rt.removed = 0;
  rt.topics = [];
  rt.rpc.mockReset();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("보기 링크 게시 즉시 반영", () => {
  it("game:{token} 채널을 구독하고, 화면을 떠나면 구독을 끊는다", () => {
    const { unmount } = render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    expect(rt.topics).toEqual(["game:tok"]);
    unmount();
    expect(rt.removed).toBe(1);
  });

  it("게시 신호 → 다시 읽고 새로고침 없이 새 배치·배너·바뀐 쿼터 칩에 '새로'(3초)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    rt.rpc.mockResolvedValue(rpcOk(4, v2));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    expect(screen.queryByRole("status")).toBeNull();

    await signal({ rev: 4 });
    expect(rt.rpc).toHaveBeenCalledWith("get_shared_game", { p_token: "tok" });
    // 새 게시본이면 쿼터가 바뀌었을 수 있어 점수도 다시 읽는다
    expect(calls("get_shared_goals")).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent(BANNER);
    expect(chip(/2Q/)).toHaveTextContent("새로");
    expect(chip(/1Q/)).not.toHaveTextContent("새로");

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    expect(chip(/2Q/)).not.toHaveTextContent("새로");
    // 배너는 닫을 때까지 남는다
    expect(screen.getByRole("status")).toHaveTextContent(BANNER);
    await act(async () => {
      screen.getByRole("button", { name: "닫기" }).click();
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("같은 내용을 다시 게시하면 배너를 띄우지 않는다", async () => {
    rt.rpc.mockResolvedValue(rpcOk(4, { ...v1, game: { ...game, published_by_name: "박서진" } }));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 4 });
    expect(calls("get_shared_game")).toBe(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("배치는 그대로고 시간·장소만 바뀌면 '시간·장소 변경' 배너", async () => {
    rt.rpc.mockResolvedValue(rpcOk(4, { ...v1, game: { ...game, venue: "새 구장", published_by_name: "박서진" } }));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 4 });
    expect(screen.getByRole("status")).toHaveTextContent("방금 라인업이 바뀌었어요 · 시간·장소 변경 (박서진님)");
  });

  it("이미 본 리비전 이하의 신호는 다시 읽지 않는다", async () => {
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 3 });
    await signal({ rev: 2 });
    await signal({ nope: true });
    expect(rt.rpc).not.toHaveBeenCalled();
  });

  it("다시 읽기가 실패하면 이전 게시본과 '나'를 그대로 둔다", async () => {
    localStorage.setItem("rote:me:tok", "김민수");
    rt.rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 9 });
    expect(calls("get_shared_game")).toBe(1);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("잠시 연결이 어려워요")).toBeNull();
    expect(screen.getByRole("region", { name: "내 출전" })).toBeInTheDocument();
    expect(localStorage.getItem("rote:me:tok")).toBe("김민수");
  });

  it("RPC가 예외를 던져도 이전 게시본을 둔다", async () => {
    rt.rpc.mockRejectedValue(new Error("offline"));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 9 });
    expect(screen.getByRole("navigation", { name: "쿼터 목록" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("읽는 중에 온 신호는 모아서 끝난 뒤 한 번만 더 읽는다", async () => {
    let resolve!: (v: unknown) => void;
    rt.rpc.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    rt.rpc.mockResolvedValue(rpcOk(6, v2));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 4 });
    await signal({ rev: 5 });
    await signal({ rev: 6 });
    expect(calls("get_shared_game")).toBe(1);
    await act(async () => {
      resolve(rpcOk(4, v2));
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(calls("get_shared_game")).toBe(2);
  });

  it("받은 게시본이 지금 것보다 오래됐으면 바꾸지 않는다", async () => {
    rt.rpc.mockResolvedValue(rpcOk(3, v2));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 99 });
    expect(calls("get_shared_game")).toBe(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("탭이 다시 보이면 한 번 다시 읽는다", async () => {
    rt.rpc.mockResolvedValue(rpcOk(4, v2));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    const vis = vi.spyOn(document, "visibilityState", "get");
    vis.mockReturnValue("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(rt.rpc).not.toHaveBeenCalled();
    vis.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(calls("get_shared_game")).toBe(1);
    expect(calls("get_shared_goals")).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent(BANNER);
    vis.mockRestore();
  });

  it("다시 연결되면(처음 연결 말고) 놓친 게시를 따라잡는다", async () => {
    rt.rpc.mockResolvedValue(rpcOk(3, v1));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    expect(rt.rpc).not.toHaveBeenCalled();
    await act(async () => {
      rt.onStatus?.("SUBSCRIBED");
    });
    expect(calls("get_shared_game")).toBe(1);
    expect(calls("get_shared_goals")).toBe(1);
  });

  it("공유가 닫히면 닫힘 안내로 바뀐다", async () => {
    rt.rpc.mockResolvedValue({ data: { closed: true }, error: null });
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 4 });
    expect(screen.getByRole("heading", { name: "운영자가 공유를 종료했어요" })).toBeInTheDocument();
  });

  it("게시 전 화면도 구독하다가 게시되면 바로 보여준다(배너 없이)", async () => {
    rt.rpc.mockResolvedValue(rpcOk(1, v1));
    render(<SharedGameView token="tok" shared={{ kind: "unpublished" }} />);
    await signal({ rev: 1 });
    expect(screen.getByRole("navigation", { name: "쿼터 목록" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("처음 읽기 오류·없는 링크는 구독하지 않는다", () => {
    render(<SharedGameView token="tok" shared={{ kind: "error" }} />);
    render(<SharedGameView token="tok" shared={{ kind: "not_found" }} />);
    expect(rt.topics).toEqual([]);
  });

  it("게시자 이름이 없으면 이름 괄호를 뺀다", async () => {
    rt.rpc.mockResolvedValue(rpcOk(4, { ...v2, game: { ...v2.game, published_by_name: null } }));
    render(<SharedGameView token="tok" shared={ok(3, v1)} />);
    await signal({ rev: 4 });
    expect(screen.getByRole("status")).toHaveTextContent(/^방금 라인업이 바뀌었어요 · 2Q 배치 변경닫기$/);
  });

  it("scored signal refetches goals without banner", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const keyed: SharedSnapshot = { ...v1, matches: v1.matches.map((x, i) => ({ ...x, key: `k${i}` })) };
    rt.rpc.mockResolvedValue(rpcGoals([{ key: "k1", home: 1, away: 0, draw_marked: false, scorers: [{ side: "A", name: "김민수" }] }]));
    render(<SharedGameView token="tok" shared={ok(3, keyed)} goals={{}} />);
    expect(chip(/2Q/)).not.toHaveTextContent("1:0");

    await signal({}, "scored");
    expect(rt.rpc).toHaveBeenCalledWith("get_shared_goals", { p_token: "tok" });
    expect(calls("get_shared_game")).toBe(0);
    expect(chip(/2Q/)).toHaveTextContent("1:0");
    expect(chip(/2Q/)).toHaveTextContent("새로");
    expect(chip(/1Q/)).not.toHaveTextContent("새로");
    expect(screen.queryByText(/방금 라인업이 바뀌었어요/)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    expect(chip(/2Q/)).not.toHaveTextContent("새로");
  });

  it("점수 신호가 몰려도 1초에 한 번만 다시 읽는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    rt.rpc.mockResolvedValue(rpcGoals([]));
    render(<SharedGameView token="tok" shared={ok(3, v1)} goals={{}} />);
    await signal({}, "scored");
    await signal({}, "scored");
    await signal({}, "scored");
    expect(calls("get_shared_goals")).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(1100);
    });
    expect(calls("get_shared_goals")).toBe(2);
  });
});
