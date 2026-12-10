import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import { resetQueueStoreForTests } from "@/lib/offline/queue";

const addGoal = vi.fn();
const voidGoal = vi.fn();
const markDraw = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/score-actions", () => ({
  addGoal: (...a: unknown[]) => addGoal(...a),
  voidGoal: (...a: unknown[]) => voidGoal(...a),
  markDraw: (...a: unknown[]) => markDraw(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
// 서버 다시 읽기용 가짜 브라우저 클라이언트. server가 null이면 읽기 실패(오류)로 답한다.
// 쿼리 체인(select·eq·order)은 자기 자신을 돌려주고, await·maybeSingle에서 결과를 낸다
type Db = { draftRev: number; goals: Record<string, unknown>[]; matches: { id: string; draw_marked: boolean }[] };
let server: Db | null = null;
let failWith: Error | null = null;
const fromCalls = vi.fn();
function fakeFrom(table: string) {
  fromCalls(table);
  const result = () => {
    if (failWith) return Promise.reject(failWith);
    if (!server) return Promise.resolve({ data: null, error: { message: "offline" } });
    const data = table === "games" ? { draft_rev: server.draftRev } : table === "goals" ? server.goals : server.matches;
    return Promise.resolve({ data, error: null });
  };
  const b = {
    select: () => b,
    eq: () => b,
    order: () => b,
    maybeSingle: result,
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => result().then(ok, bad),
  };
  return b;
}
vi.mock("@/lib/supabase/browser", () => ({ createBrowserSupabase: () => ({ from: (t: string) => fakeFrom(t) }) }));
// 구독은 이 테스트의 관심 밖이다(신호 처리는 realtime 테스트가 본다)
vi.mock("@/lib/realtime", () => ({ subscribeGame: () => () => {} }));

import { ScoreBoard, type GoalView } from "@/components/game/ScoreBoard";

type P = React.ComponentProps<typeof ScoreBoard>;
let seq = 0;
const props = (over: Partial<P> = {}): P => ({
  // 테스트마다 다른 경기(같은 탭의 메모리 저장소를 나눠 쓰지 않게)
  gameId: `g-score-${++seq}`,
  teamId: "t1",
  periodMode: "quarter",
  matches: [{ id: "m0", home: "A", away: "B", homeSideId: "sa", awaySideId: "sb", drawMarked: false }],
  players: [
    { id: "a1", name: "김민수", label: "A", excluded: false },
    { id: "a2", name: "이준호", label: "A", excluded: false },
    { id: "a3", name: "정하늘", label: "A", excluded: false },
    { id: "a4", name: "강도윤", label: "A", excluded: true },
    { id: "b1", name: "박서진", label: "B", excluded: false },
  ],
  // 벤치(정하늘)를 목록 앞쪽에 두어 정렬을 확인한다
  roles: { m0: { a3: "bench", a1: "field", a2: "field", a4: "field", b1: "field" } },
  goals: [],
  serverRev: 5,
  draftRev: 3,
  shareToken: "tok",
  resultHref: "/result",
  ...over,
});

const goal = (over: Partial<GoalView> = {}): GoalView => ({
  id: `goal-${++seq}`,
  matchId: "m0",
  side: "A",
  scorerName: "김민수",
  recordedByName: "박서진",
  createdAt: new Date().toISOString(),
  voided: false,
  maybeDuplicate: false,
  clientOpId: `op-${seq}`,
  ...over,
});

let online = true;
beforeEach(() => {
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  resetQueueStoreForTests();
  addGoal.mockReset();
  voidGoal.mockReset();
  markDraw.mockReset();
  refresh.mockReset();
  fromCalls.mockReset();
  server = null;
  failWith = null;
});
afterEach(() => vi.restoreAllMocks());

function setup(p: P = props()) {
  const view = render(
    <ToastProvider>
      <ScoreBoard {...p} />
    </ToastProvider>,
  );
  const user = userEvent.setup();
  // 서버 값이 바뀐 것처럼 다시 그린다(router.refresh 뒤 새 props)
  const rerender = (next: P) =>
    view.rerender(
      <ToastProvider>
        <ScoreBoard {...next} />
      </ToastProvider>,
    );
  return Object.assign(user, { rerender });
}

const goalButton = (team: string) => screen.getByRole("button", { name: new RegExp(`${team}팀 골`) });

describe("ScoreBoard", () => {
  it("scorer sheet lists field players before bench and offers 모름", async () => {
    const user = setup();
    await user.click(goalButton("A"));
    const sheet = screen.getByRole("dialog", { name: "A팀 골 · 누가 넣었나요?" });
    const names = within(sheet)
      .getAllByRole("button")
      .map((b) => b.textContent);
    // 필드(김민수·이준호) → 벤치(정하늘) → 모름. 제외된 강도윤과 B팀은 없다
    expect(names).toEqual(["김민수", "이준호", "정하늘벤치", "모름"]);
  });

  it("records a goal online with toast and re-reads server goals without router.refresh", async () => {
    addGoal.mockResolvedValue({ ok: true, data: { goalId: "g-new" } });
    const user = setup();
    await user.click(goalButton("A"));
    // 보낸 뒤 다시 읽으면 기록자·중복 표시가 서버 값으로 채워진다
    server = {
      draftRev: 3,
      goals: [
        {
          id: "g-new",
          match_id: "m0",
          side_id: "sa",
          scorer_name_snapshot: "김민수",
          recorded_by_name: "박서진",
          maybe_duplicate: true,
          created_at: new Date().toISOString(),
          voided_at: null,
          client_op_id: "op-x",
        },
      ],
      matches: [{ id: "m0", draw_marked: false }],
    };
    await user.click(screen.getByRole("button", { name: "김민수" }));
    expect(await screen.findByText("A팀 골 · 김민수")).toBeInTheDocument();
    expect(addGoal).toHaveBeenCalledTimes(1);
    expect(addGoal.mock.calls[0][0]).toMatchObject({ matchId: "m0", sideId: "sa", scorerId: "a1" });
    expect(await screen.findByText("중복일 수 있어요")).toBeInTheDocument();
    expect(screen.getByText(/박서진님 기록/)).toBeInTheDocument();
    expect(fromCalls).toHaveBeenCalledWith("goals");
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getAllByText("김민수")).toHaveLength(1);
    expect(screen.getByTestId("score")).toHaveTextContent("1 : 0");
  });

  it("a failed re-read keeps the current state and does not call router.refresh", async () => {
    voidGoal.mockResolvedValue({ ok: true, data: undefined });
    failWith = new TypeError("Failed to fetch");
    const user = setup(props({ goals: [goal()] }));
    await user.click(screen.getByRole("button", { name: "무효" }));
    expect(voidGoal).toHaveBeenCalledWith(expect.any(String), true);
    await vi.waitFor(() => expect(fromCalls).toHaveBeenCalledWith("goals"));
    // 읽기 실패: 무효로 바꾼 지금 화면을 그대로 둔다
    await act(async () => {});
    expect(screen.getByText("무효")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "복구" })).toBeInTheDocument();
    expect(screen.getByTestId("score")).toHaveTextContent("0 : 0");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("re-read with a changed draft_rev (lineup changed) asks for the page again", async () => {
    markDraw.mockResolvedValue({ ok: true, data: undefined });
    server = { draftRev: 4, goals: [], matches: [{ id: "m0", draw_marked: true }] };
    const user = setup();
    await user.click(screen.getByRole("button", { name: "0:0 무승부로 기록" }));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText("0:0 무승부로 기록됨")).toBeInTheDocument();
  });

  it("shows 전송 대기 and offline toast when offline", async () => {
    online = false;
    const user = setup();
    await user.click(goalButton("B"));
    await user.click(screen.getByRole("button", { name: "모름" }));
    expect(await screen.findByText("연결이 끊겨 기기에 보관했어요. 연결되면 다시 보내요")).toBeInTheDocument();
    expect(screen.getByText("전송 대기")).toBeInTheDocument();
    expect(screen.getByText("득점자 모름")).toBeInTheDocument();
    expect(addGoal).not.toHaveBeenCalled();
    // 대기 골은 무효로 할 수 없다
    expect(screen.queryByRole("button", { name: "무효" })).not.toBeInTheDocument();
    expect(screen.getByTestId("score")).toHaveTextContent("0 : 1");

    // 다시 연결되면 보내고 몇 건을 저장했는지 알린다
    addGoal.mockResolvedValue({ ok: true, data: { goalId: "g-new" } });
    online = true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText("보관해 둔 1건을 저장했어요")).toBeInTheDocument();
    expect(addGoal).toHaveBeenCalledTimes(1);
  });

  it("void row shows strike and 복구", async () => {
    voidGoal.mockResolvedValue({ ok: true, data: undefined });
    const user = setup(props({ goals: [goal({ voided: true })] }));
    expect(screen.getByText("무효")).toBeInTheDocument();
    expect(screen.getByText("김민수")).toHaveClass("line-through");
    expect(screen.getByTestId("score")).toHaveTextContent("0 : 0");
    await user.click(screen.getByRole("button", { name: "복구" }));
    expect(voidGoal).toHaveBeenCalledWith(expect.any(String), false);
    expect(screen.getByTestId("score")).toHaveTextContent("1 : 0");
  });

  it("duplicate tag only on live rows", () => {
    setup(props({ goals: [goal({ maybeDuplicate: true }), goal({ maybeDuplicate: true, voided: true, scorerName: "이준호" })] }));
    expect(screen.getAllByText("중복일 수 있어요")).toHaveLength(1);
  });

  it("draw button shown with no goals", () => {
    setup();
    expect(screen.getByRole("button", { name: "0:0 무승부로 기록" })).toBeInTheDocument();
    expect(screen.getByText("아직 기록이 없어요")).toBeInTheDocument();
  });

  it("draw button hidden once a goal exists", () => {
    setup(props({ goals: [goal()] }));
    expect(screen.queryByRole("button", { name: "0:0 무승부로 기록" })).not.toBeInTheDocument();
    expect(screen.getByText(/박서진님 기록 · 방금/)).toBeInTheDocument();
  });

  it("draw marked shows 0:0 무승부로 기록됨 with 취소", async () => {
    markDraw.mockResolvedValue({ ok: true, data: undefined });
    const user = setup(props({ matches: [{ id: "m0", home: "A", away: "B", homeSideId: "sa", awaySideId: "sb", drawMarked: true }] }));
    expect(screen.getByText("0:0 무승부로 기록됨")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1Q.*0:0/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(markDraw).toHaveBeenCalledWith("m0", false);
    expect(screen.getByRole("button", { name: "0:0 무승부로 기록" })).toBeInTheDocument();
  });

  it("queued goal already on the server (lost response) is shown and counted once", async () => {
    // 서버에는 반영됐지만 응답을 잃었다(전달 실패로 보여 큐에 남는다)
    addGoal.mockRejectedValue(new TypeError("Failed to fetch"));
    const p = props();
    const user = setup(p);
    await user.click(goalButton("A"));
    await user.click(screen.getByRole("button", { name: "김민수" }));
    expect(await screen.findByText("전송 대기")).toBeInTheDocument();
    const { clientOpId } = addGoal.mock.calls[0][0] as { clientOpId: string };

    // 다른 신호로 새로고침되어 서버 골이 같은 client_op_id로 들어온다
    user.rerender({ ...p, serverRev: p.serverRev + 1, goals: [goal({ id: "g-srv", clientOpId })] });
    expect(screen.queryByText("전송 대기")).not.toBeInTheDocument();
    expect(screen.getAllByText("김민수")).toHaveLength(1);
    expect(screen.getByTestId("score")).toHaveTextContent("1 : 0");
    expect(screen.getByRole("button", { name: /1Q.*1:0/ })).toBeInTheDocument();
  });

  it("keeps a just-saved goal when an older refresh lands without it", async () => {
    addGoal.mockResolvedValue({ ok: true, data: { goalId: "g-new" } });
    const p = props();
    const user = setup(p);
    await user.click(goalButton("A"));
    await user.click(screen.getByRole("button", { name: "김민수" }));
    expect(await screen.findByText("A팀 골 · 김민수")).toBeInTheDocument();
    // 내 저장 전에 시작한 새로고침이 늦게 도착: 서버 값에 아직 내 골이 없다
    user.rerender({ ...p, serverRev: p.serverRev + 1, goals: [] });
    expect(screen.getByTestId("score")).toHaveTextContent("1 : 0");
    // 그다음 새로고침에 들어오면 한 번만 보인다
    user.rerender({ ...p, serverRev: p.serverRev + 2, goals: [goal({ id: "g-new" })] });
    expect(screen.getAllByText("김민수")).toHaveLength(1);
    expect(screen.getByTestId("score")).toHaveTextContent("1 : 0");
  });

  it("void is not sent while offline", async () => {
    online = false;
    const user = setup(props({ goals: [goal()] }));
    await user.click(screen.getByRole("button", { name: "무효" }));
    expect(voidGoal).not.toHaveBeenCalled();
    expect(await screen.findByText("연결이 끊겼어요. 다시 연결되면 해주세요")).toBeInTheDocument();
  });
});
