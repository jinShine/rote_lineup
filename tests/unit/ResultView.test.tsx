import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import { ResultView } from "@/components/game/ResultView";
import type { ScoredMatch } from "@/lib/game/score";

const g = (side: "A" | "B", scorerName: string | null, voided = false) => ({ side, scorerName, voided });

const MATCHES: ScoredMatch[] = [
  { home: "A", away: "B", drawMarked: false, goals: [g("A", "서동현"), g("A", "서동현"), g("B", "김민수")] },
  { home: "A", away: "B", drawMarked: false, goals: [] },
];

type P = React.ComponentProps<typeof ResultView>;
const props = (over: Partial<P> = {}): P => ({
  teamId: "t1",
  gameId: "g1",
  teamName: "FC 수요일",
  startsAt: "2026-12-12T10:00:00+09:00",
  periodMode: "quarter",
  teams: ["A", "B"],
  matches: MATCHES,
  shareToken: "tok123",
  serverRev: 1,
  ...over,
});
const view = (over: Partial<P> = {}) =>
  render(
    <ToastProvider>
      <ResultView {...props(over)} />
    </ToastProvider>,
  );

describe("ResultView", () => {
  it("trophy on first row only", () => {
    view();
    expect(screen.getAllByRole("img", { name: "1위" })).toHaveLength(1);
  });

  it("no trophy when nothing is recorded", () => {
    view({ matches: [MATCHES[1]] });
    expect(screen.queryByRole("img", { name: "1위" })).toBeNull();
  });

  it("goal difference shows plus sign", () => {
    view();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("-1")).toBeInTheDocument();
  });

  it("share button hidden without navigator.share", () => {
    view();
    expect(screen.queryByRole("button", { name: "공유" })).toBeNull();
  });

  it("share button calls navigator.share with the summary", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    try {
      view();
      await userEvent.click(await screen.findByRole("button", { name: "공유" }));
      expect(share).toHaveBeenCalledWith({ text: expect.stringContaining("⚽ 득점 서동현 2") });
    } finally {
      delete (navigator as unknown as { share?: unknown }).share;
    }
  });

  it("copy shows 요약을 복사했어요", async () => {
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "텍스트 복사" }));
    expect(await screen.findByText("요약을 복사했어요")).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toContain("자세히 보기 http://localhost:3000/s/tok123");
  });

  it("summary omits 자세히 보기 when link closed", () => {
    view({ shareToken: null });
    expect(screen.getByTestId("summary").textContent).not.toContain("자세히 보기");
    expect(screen.getByTestId("summary").textContent).toContain("1Q A팀 2 : 1 B팀");
  });

  it("next game CTA links with from", () => {
    view();
    expect(screen.getByRole("link", { name: /다음 경기 만들기/ })).toHaveAttribute("href", "/t/t1/games/new?from=g1");
  });
});
