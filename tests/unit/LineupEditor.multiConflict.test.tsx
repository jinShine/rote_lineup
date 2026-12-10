import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

const saveSlots = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  saveSlots: (...a: unknown[]) => saveSlots(...a),
  addMatch: vi.fn(),
  copyPrevious: vi.fn(),
  publishGame: vi.fn(),
  deleteMatch: vi.fn(),
  reorderMatches: vi.fn(),
  excludeAttendee: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { LineupEditor } from "@/components/game/LineupEditor";
import type { Slot } from "@/lib/game/placements";

const attendees = [
  { id: "a1", name: "김민수", label: "A" as const },
  { id: "a2", name: "이준호", label: "A" as const },
  { id: "b1", name: "박서진", label: "B" as const },
  { id: "b2", name: "최유리", label: "B" as const },
];
const field = (id: string, x: number): Slot => ({ attendeeId: id, role: "field", pos: "DF", x, d: 0.4 });
const lineup = () => [field("a1", 30), field("a2", 70), field("b1", 30), field("b2", 70)];
const two = [
  { id: "m0", home: "A" as const, away: "B" as const },
  { id: "m1", home: "A" as const, away: "B" as const },
];

type P = React.ComponentProps<typeof LineupEditor>;
let seq = 0;
const props = (over: Partial<P> = {}): P => ({
  gameId: `g-multi-${++seq}`,
  sport: "futsal",
  periodMode: "quarter",
  format: 5,
  minutes: 15,
  attendees,
  matches: two,
  slots: { m0: lineup(), m1: lineup() },
  draftRev: 3,
  gameVersion: 0,
  matchVersions: { m0: 0, m1: 0 },
  publishedRev: 3,
  everPublished: true,
  backHref: "/back",
  settingsHref: "/settings",
  shareHref: "/share",
  scoreHref: "/score",
  recorded: [],
  goalCounts: {},
  ...over,
});

let online = true;
const goOnline = async () => {
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
};
const goOffline = async () => {
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
};

const ui = (p: P) => (
  <ToastProvider>
    <LineupEditor {...p} />
  </ToastProvider>
);
function setup(p: P) {
  const view = render(ui(p));
  return { user: userEvent.setup(), view };
}

const chips = () => within(screen.getByRole("navigation", { name: /목록/ })).getAllByRole("button");

async function setPos(user: ReturnType<typeof userEvent.setup>, name: string, pos: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`^${name}, `) }));
  await user.click(screen.getByRole("button", { name: /포지션 변경/ }));
  await user.click(screen.getByRole("button", { name: pos }));
}

beforeEach(() => {
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  saveSlots.mockReset();
  refresh.mockReset();
  localStorage.setItem("rote:lineup-hint-dismissed", "1");
});

describe("LineupEditor 한 번 보낸 큐에서 여러 쿼터가 충돌", () => {
  it("두 쿼터가 stale이면 토스트 하나 '방금 박서진님이 바꿨어요 · 2개 쿼터', 새로고침 한 번, [다시 적용]은 두 쿼터 모두 다시 보낸다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: "박서진", version: 5 });
    const { user } = setup(props());
    await goOffline();
    await setPos(user, "김민수", "GK");
    await user.click(chips()[1]);
    await setPos(user, "이준호", "FW");
    await goOnline();

    expect(await screen.findByText("방금 박서진님이 바꿨어요 · 2개 쿼터")).toBeInTheDocument();
    expect(saveSlots).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("button", { name: "다시 적용" })).toHaveLength(1);
    // 큐를 비운 뒤 다시 맞추는 새로고침과 충돌 새로고침을 합쳐 한 번
    expect(refresh).toHaveBeenCalledTimes(1);

    saveSlots.mockReset();
    saveSlots.mockImplementation(async (_m: string, _r: Slot[], v: number) => ({ ok: true, data: { draftRev: 9, version: v + 1 } }));
    await user.click(screen.getByRole("button", { name: "다시 적용" }));
    await vi.waitFor(() => expect(saveSlots).toHaveBeenCalledTimes(2));
    const sent = saveSlots.mock.calls.map((c) => [c[0], (c[1] as Slot[]).map((r) => [r.attendeeId, r.pos]), c[2]]);
    expect(sent).toEqual([
      ["m0", [["a1", "GK"]], 5],
      ["m1", [["a2", "FW"]], 5],
    ]);
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
  });

  it("하프 모드는 '· 2개 하프'", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: "박서진", version: 5 });
    const { user } = setup(props({ periodMode: "half" }));
    await goOffline();
    await setPos(user, "김민수", "GK");
    await user.click(chips()[1]);
    await setPos(user, "이준호", "FW");
    await goOnline();
    expect(await screen.findByText("방금 박서진님이 바꿨어요 · 2개 하프")).toBeInTheDocument();
  });

  it("같은 큐에서 다른 쿼터가 '최신 배치를 불러왔어요'로 끝나도 충돌 토스트와 [다시 적용]이 남는다", async () => {
    saveSlots.mockImplementation(async (m: string) =>
      m === "m0" ? { ok: false, reason: "stale", editor: "박서진", version: 5 } : { ok: false, reason: "invalid_slot" },
    );
    const { user } = setup(props());
    await goOffline();
    await setPos(user, "김민수", "GK");
    await user.click(chips()[1]);
    await setPos(user, "이준호", "FW");
    await goOnline();
    expect(await screen.findByText("방금 박서진님이 바꿨어요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 적용" })).toBeInTheDocument();
    expect(screen.queryByText("저장하지 못했어요. 최신 배치를 불러왔어요")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("[다시 적용]은 그사이 제외됐거나 팀이 바뀐 선수, 그 쿼터에 없는 선수의 행을 보내지 않는다", async () => {
    saveSlots.mockResolvedValue({ ok: false, reason: "stale", editor: "박서진", version: 5 });
    const p = props();
    const { user, view } = setup(p);
    // 끊긴 동안 고친 세 선수가 한 저장으로 합쳐져 stale
    await goOffline();
    await setPos(user, "김민수", "GK");
    await setPos(user, "이준호", "FW");
    await setPos(user, "박서진", "GK");
    await goOnline();
    expect(await screen.findByRole("button", { name: "다시 적용" })).toBeInTheDocument();

    // 서버 값: 다시 추첨해 김민수는 B팀으로, 박서진은 제외됐다
    const moved = [
      { id: "a1", name: "김민수", label: "B" as const },
      { id: "a2", name: "이준호", label: "A" as const },
      { id: "b2", name: "최유리", label: "B" as const },
    ];
    const next = { m0: [field("a1", 30), field("a2", 70), field("b2", 70)], m1: [field("a1", 30), field("a2", 70), field("b2", 70)] };
    view.rerender(ui({ ...p, attendees: moved, slots: next, draftRev: 4, matchVersions: { m0: 5, m1: 5 } }));

    saveSlots.mockReset();
    saveSlots.mockResolvedValue({ ok: true, data: { draftRev: 9, version: 6 } });
    await user.click(screen.getByRole("button", { name: "다시 적용" }));
    await vi.waitFor(() => expect(saveSlots).toHaveBeenCalledTimes(1));
    expect((saveSlots.mock.calls[0][1] as Slot[]).map((r) => r.attendeeId)).toEqual(["a2"]);
  });
});

describe("LineupEditor 서버 값으로 다시 맞춰도 고른 쿼터를 지킨다", () => {
  const three = [
    { id: "m0", home: "A" as const, away: "B" as const },
    { id: "m1", home: "A" as const, away: "B" as const },
    { id: "m2", home: "A" as const, away: "B" as const },
  ];
  const slots = { m0: [field("a1", 10)], m1: [field("a1", 20)], m2: [field("a1", 30)] };
  // 지금 경기장에 보이는 김민수 x로 어느 쿼터인지 안다
  const shownX = () => screen.getByRole("button", { name: /^김민수, / }).closest("[style]")?.getAttribute("style") ?? "";

  it("순서가 바뀌면 같은 쿼터(id)를 계속 고른다", async () => {
    const p = props({ matches: three, slots, matchVersions: {} });
    const { user, view } = setup(p);
    await user.click(chips()[1]);
    const before = shownX();
    view.rerender(ui({ ...p, matches: [three[1], three[0], three[2]], draftRev: 4 }));
    expect(chips()[0]).toHaveAttribute("aria-current", "true");
    expect(shownX()).toBe(before);
  });

  it("고른 쿼터가 지워졌으면 가까운 자리를 고른다", async () => {
    const p = props({ matches: three, slots, matchVersions: {} });
    const { user, view } = setup(p);
    await user.click(chips()[2]);
    view.rerender(ui({ ...p, matches: [three[0], three[1]], slots: { m0: slots.m0, m1: slots.m1 }, draftRev: 4 }));
    expect(chips()[1]).toHaveAttribute("aria-current", "true");
  });
});
