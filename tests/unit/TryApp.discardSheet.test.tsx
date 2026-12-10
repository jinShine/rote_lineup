import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/Toast";
import { DRAFT_KEY, drawDraft, newDraft, readRoster, swapInMatch, withRoster, type Draft } from "@/lib/try/draft";

vi.mock("@/lib/metrics", () => ({ logDraftOpened: () => Promise.resolve() }));
vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: null } }) } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// 닫히는 애니메이션 동안 내용이 남아 있는 시트를 흉내 낸다(닫혀도 숨긴 채 렌더)
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) => (
    <div role="dialog" aria-label={title} hidden={!open}>
      {children}
    </div>
  ),
}));

import { TryApp } from "@/components/try/TryApp";

const TWELVE = "김민수, 이준호, 박지훈, 최성민, 정우진, 한도윤, 오세훈, 강태현, 윤재석, 임현우, 서지호, 문하준";

// 1Q에서 A팀 필드·벤치 선수를 바꿔 둔 초안(사용자가 손댄 배치)
function seedEdited(step: Draft["step"]) {
  const base = newDraft();
  const check = readRoster(TWELVE, base.setup.teamCount);
  if (!check.ok) throw new Error(check.message);
  const d: Draft = { ...drawDraft(withRoster(base, TWELVE, check.players), () => 0.3), step };
  const teamA = new Set(d.teams!.A);
  const slots = d.matches[0].slots;
  const field = slots.find((x) => teamA.has(x.attendeeId) && x.role === "field")!;
  const bench = slots.find((x) => teamA.has(x.attendeeId) && x.role === "bench")!;
  window.localStorage.setItem(DRAFT_KEY, JSON.stringify(swapInMatch(d, 0, field.attendeeId, bench.attendeeId)));
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

describe("TryApp discard sheet", () => {
  it("keeps setup copy while the discard sheet closes", async () => {
    seedEdited("setup");
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <TryApp />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "6대6" }));
    const sheet = screen.getByRole("dialog", { name: "설정을 바꿀까요?" });
    await user.click(within(sheet).getByRole("button", { name: "취소" }));
    // 닫히는 중에도 제목·버튼이 "다시 추첨"으로 바뀌지 않는다
    // 숨긴 요소는 접근 가능한 이름을 계산하지 않으므로 aria-label로 찾는다
    const closing = screen.getAllByRole("dialog", { hidden: true }).find((e) => e.getAttribute("aria-label") === "설정을 바꿀까요?");
    expect(closing).toBeDefined();
    expect(closing).not.toBeVisible();
    expect(within(closing!).getByText("바꾸기")).toBeInTheDocument();
  });
});
