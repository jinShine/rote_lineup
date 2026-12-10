import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const logShareView = vi.fn();
vi.mock("@/lib/metrics", () => ({ logShareView: (t: string) => logShareView(t) }));
vi.mock("@/lib/realtime", () => ({ subscribeGame: () => () => {} }));
vi.mock("@/lib/supabase/browser", () => ({ createBrowserSupabase: () => ({ rpc: vi.fn() }) }));

import { SharedGameView } from "@/components/share/SharedGameView";
import { sharedFromRpc, type SharedResult } from "@/lib/game/snapshot";

const okShared: SharedResult = {
  kind: "ok",
  rev: 1,
  publishedAt: "2026-12-10T10:00:00+00:00",
  teamName: "FC 수요일",
  snapshot: {
    game: {
      starts_at: "2026-12-13T10:00:00+00:00",
      venue: null,
      sport: "futsal",
      period_mode: "quarter",
      format: 5,
      team_count: 2,
      quarter_minutes: 15,
      published_by_name: null,
    },
    attendees: [
      { key: "A1", name: "김민수", side: "A" },
      { key: "B1", name: "박서진", side: "B" },
    ],
    matches: [
      {
        order: 0,
        home: "A",
        away: "B",
        slots: [
          { key: "A1", role: "field", pos: "GK", x: 50, d: 0.03 },
          { key: "B1", role: "field", pos: "GK", x: 50, d: 0.03 },
        ],
      },
    ],
  },
};

beforeEach(() => logShareView.mockClear());

describe("보기 링크 상태", () => {
  it("RPC 오류는 없는 링크가 아니라 연결 오류다", () => {
    expect(sharedFromRpc({ data: null, error: { message: "fetch failed" } })).toEqual({ kind: "error" });
    expect(sharedFromRpc({ data: null, error: null })).toEqual({ kind: "not_found" });
  });

  it("연결 오류면 다시 열기 안내를 보여주고 '찾을 수 없어요'는 보여주지 않는다", () => {
    render(<SharedGameView token="t" shared={sharedFromRpc({ data: null, error: { message: "fetch failed" } })} />);
    expect(screen.getByRole("heading", { name: "잠시 연결이 어려워요" })).toBeInTheDocument();
    expect(screen.getByText("잠시 후 다시 열어주세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 열기" })).toBeInTheDocument();
    expect(screen.queryByText("링크를 찾을 수 없어요")).toBeNull();
  });

  it("없는 링크는 '링크를 찾을 수 없어요'", () => {
    render(<SharedGameView token="t" shared={{ kind: "not_found" }} />);
    expect(screen.getByRole("heading", { name: "링크를 찾을 수 없어요" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 열기" })).toBeNull();
  });

  it("logs share view when published", () => {
    render(<SharedGameView token="tok" shared={okShared} />);
    expect(logShareView).toHaveBeenCalledTimes(1);
    expect(logShareView).toHaveBeenCalledWith("tok");
  });

  it("does not log for closed or unpublished", () => {
    render(<SharedGameView token="tok" shared={{ kind: "closed" }} />);
    render(<SharedGameView token="tok" shared={{ kind: "unpublished" }} />);
    render(<SharedGameView token="tok" shared={{ kind: "not_found" }} />);
    render(<SharedGameView token="tok" shared={{ kind: "error" }} />);
    expect(logShareView).not.toHaveBeenCalled();
  });
});
