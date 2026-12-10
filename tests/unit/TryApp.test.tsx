import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import { DRAFT_KEY, drawDraft, newDraft, parseDraft, readRoster, withRoster, type Draft } from "@/lib/try/draft";

const logDraftOpened = vi.fn(() => Promise.resolve());
vi.mock("@/lib/metrics", () => ({ logDraftOpened: () => logDraftOpened() }));

const getSession = vi.fn();
const signInWithOAuth = vi.fn();
vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({
    auth: { getSession: () => getSession(), signInWithOAuth: (...a: unknown[]) => signInWithOAuth(...a) },
  }),
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { TryApp } from "@/components/try/TryApp";
import { PlayerActionSheet } from "@/components/game/PlayerActionSheet";

const TEN = "김민수, 이준호, 박지훈, 최성민, 정우진, 한도윤, 오세훈, 강태현, 윤재석, 임현우";
const TWELVE = `${TEN}, 서지호, 문하준`;

const stored = (): Draft | null => parseDraft(window.localStorage.getItem(DRAFT_KEY));

// 고정 난수(추첨 결과를 테스트마다 같게)
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function seedDraft(text: string, step: Draft["step"]) {
  const base = newDraft();
  const check = readRoster(text, base.setup.teamCount);
  if (!check.ok) throw new Error(check.message);
  const d = { ...drawDraft(withRoster(base, text, check.players), seeded(7)), step };
  window.localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  return d;
}

const renderApp = () =>
  render(
    <ToastProvider>
      <TryApp />
    </ToastProvider>,
  );

beforeEach(() => {
  window.localStorage.clear();
  logDraftOpened.mockClear();
  getSession.mockReset();
  push.mockReset();
  // jsdom은 scrollTo를 구현하지 않는다
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => window.localStorage.clear());

describe("TryApp", () => {
  it("first open logs draft_opened once per device", async () => {
    const first = renderApp();
    await screen.findByText("로그인 없이 짜는 중이에요 · 이 기기에만 저장돼요");
    first.unmount();
    renderApp();
    await screen.findByText("로그인 없이 짜는 중이에요 · 이 기기에만 저장돼요");
    expect(logDraftOpened).toHaveBeenCalledTimes(1);
  });

  it("shows banner 로그인 없이 짜는 중이에요 · 이 기기에만 저장돼요", async () => {
    renderApp();
    expect(await screen.findByText("로그인 없이 짜는 중이에요 · 이 기기에만 저장돼요")).toBeInTheDocument();
    // 처음 열면 새 초안을 저장한다
    expect(stored()?.step).toBe("setup");
  });

  it("step indicator marks current step with text, not color", async () => {
    renderApp();
    await screen.findByRole("button", { name: "다음" });
    const current = document.querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain("●");
    expect(current?.textContent).toContain("설정");
  });

  it("roster with 3 names on 2 teams shows 참석자가 4명 이상이어야 추첨할 수 있어요 and stays", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "다음" }));
    await user.type(screen.getByRole("textbox", { name: "붙여넣기" }), "김민수, 이준호, 박지훈");
    expect(screen.getByText("3명")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "팀 추첨" }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("⚠");
    expect(alert).toHaveTextContent("참석자가 4명 이상이어야 추첨할 수 있어요");
    expect(stored()?.step).toBe("roster");
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain("명단");
  });

  it("duplicate names show 이미 같은 이름이 있어요. 구분할 이름을 붙여주세요", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "다음" }));
    await user.type(screen.getByRole("textbox", { name: "붙여넣기" }), "김민수, 김민수, 이준호, 박지훈");
    await user.click(screen.getByRole("button", { name: "팀 추첨" }));
    expect(screen.getByRole("alert")).toHaveTextContent("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요");
    expect(stored()?.teams).toBeNull();
  });

  it("draw shows team badges with 팀 text and 다시 추첨 changes draft", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "다음" }));
    await user.click(screen.getByRole("textbox", { name: "붙여넣기" }));
    await user.paste(TEN);
    expect(screen.getByText("10명")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "팀 추첨" }));
    const a = screen.getByRole("group", { name: "A팀" });
    expect(within(a).getByRole("img", { name: "A팀" })).toBeInTheDocument();
    expect(within(a).getByText("A팀")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "B팀" })).getByText("B팀")).toBeInTheDocument();
    expect(stored()?.step).toBe("draw");

    // 다시 추첨할 때마다 새로 나눈다(같은 결과가 이어질 확률은 무시할 만큼 작다)
    const before = JSON.stringify(stored()?.teams);
    let changed = false;
    for (let i = 0; i < 5 && !changed; i++) {
      await user.click(screen.getByRole("button", { name: "↻ 다시 추첨" }));
      changed = JSON.stringify(stored()?.teams) !== before;
    }
    expect(changed).toBe(true);

    await user.click(screen.getByRole("button", { name: "라인업 짜기" }));
    expect(stored()?.step).toBe("lineup");
    expect(screen.getByRole("button", { name: /1Q/ })).toBeInTheDocument();
  });

  it("tapping a player then a bench teammate swaps them and saves", async () => {
    const d = seedDraft(TWELVE, "lineup");
    const nameOf = new Map(d.players.map((p) => [p.key, p.name]));
    const slots = d.matches[0].slots;
    const teamA = new Set(d.teams!.A);
    const field = slots.find((s) => teamA.has(s.attendeeId) && s.role === "field")!;
    const bench = slots.find((s) => teamA.has(s.attendeeId) && s.role === "bench")!;
    const user = userEvent.setup();
    renderApp();

    // 경기장 선수 원의 이름은 "이름, A팀, 포지션" 꼴이다
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${nameOf.get(field.attendeeId)},`) }));
    await user.click(screen.getByRole("button", { name: /선수 교체/ }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: new RegExp(`^${nameOf.get(bench.attendeeId)}`) }));

    const after = stored()!.matches[0].slots;
    expect(after.find((s) => s.attendeeId === field.attendeeId)?.role).toBe("bench");
    expect(after.find((s) => s.attendeeId === bench.attendeeId)?.role).toBe("field");
  });

  it("게시하기 without session opens login sheet", async () => {
    seedDraft(TEN, "lineup");
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "게시하기" }));
    const sheet = await screen.findByRole("dialog", { name: "게시하려면 로그인이 필요해요" });
    expect(within(sheet).getByText("카카오로 로그인하면 지금 명단으로 모임을 만들고 바로 게시해요")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "카카오로 시작하기" })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("게시하기 with session pushes /try/publish", async () => {
    seedDraft(TEN, "lineup");
    getSession.mockResolvedValue({ data: { session: { access_token: "x" } }, error: null });
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "게시하기" }));
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/try/publish"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("처음부터 confirms then clears draft", async () => {
    seedDraft(TEN, "draw");
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "처음부터" }));
    const sheet = screen.getByRole("dialog", { name: "처음부터 다시 짤까요?" });
    expect(within(sheet).getByText("짜 둔 명단과 배치가 지워져요")).toBeInTheDocument();
    // 취소하면 그대로
    await user.click(within(sheet).getByRole("button", { name: "취소" }));
    expect(stored()?.teams).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "처음부터" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "처음부터" }));
    expect(stored()).toEqual(newDraft());
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain("설정");
  });

  it("PlayerActionSheet hides exclude when onExclude missing", () => {
    render(
      <PlayerActionSheet
        player={{ attendeeId: "p1", name: "김민수", label: "A", role: "field", pos: null }}
        teammates={[]}
        periodText="1Q"
        periodMode="quarter"
        sport="futsal"
        onClose={() => {}}
        onSwap={() => {}}
        onPos={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: /선수 교체/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /이번 경기에서 제외/ })).not.toBeInTheDocument();
  });
});
