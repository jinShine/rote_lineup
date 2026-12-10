import { Activity } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createGame = vi.fn();
const updateGameSettings = vi.fn();
const push = vi.fn();
const toast = vi.fn();
vi.mock("@/features/games/actions", () => ({
  createGame: (...a: unknown[]) => createGame(...a),
  updateGameSettings: (...a: unknown[]) => updateGameSettings(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));

import { GameSetupForm, type GameSetupEdit, type GameSetupPrefill } from "@/components/game/GameSetupForm";

function setup(sport: "futsal" | "soccer" = "futsal") {
  render(<GameSetupForm teamId="t1" defaultSport={sport} defaultVenue="상암" defaultDate="2026-12-16" defaultTime="19:00" />);
  return userEvent.setup();
}

const pressed = (name: string | RegExp) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

describe("GameSetupForm", () => {
  it("축구로 바꾸면 경기 인원이 8·9·11, 기본 11, 쿼터 25분이다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "축구" }));
    expect(screen.getByRole("button", { name: "8대8" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "9대9" })).toBeInTheDocument();
    expect(pressed("11대11")).toBe("true");
    expect(screen.queryByRole("button", { name: "5대5" })).not.toBeInTheDocument();
    expect(screen.getByText("25분")).toBeInTheDocument();
  });

  it("3팀이면 전반/후반이 비활성이고 안내 문구가 보인다", async () => {
    const user = setup("soccer");
    await user.click(screen.getByRole("button", { name: /^3팀/ }));
    expect(screen.getByRole("button", { name: "전반 / 후반" })).toBeDisabled();
    expect(screen.getByText("세 팀은 번갈아 쉬어야 해서 쿼터로 진행해요.")).toBeInTheDocument();
  });

  it("2팀 전반/후반이면 '하프당' 40분", async () => {
    const user = setup("soccer");
    await user.click(screen.getByRole("button", { name: "전반 / 후반" }));
    expect(screen.getByText("하프당")).toBeInTheDocument();
    expect(screen.getByText("40분")).toBeInTheDocument();
    expect(screen.getByText("전반 · 후반 40분씩")).toBeInTheDocument();
  });

  it("스테퍼로 시간을 바꾸면 추천 상자가 바뀐다", async () => {
    const user = setup();
    expect(screen.getByText("6쿼터 · 15분씩")).toBeInTheDocument();
    expect(screen.getByText("실제 쓸 수 있는 시간 105분 중 90분 사용")).toBeInTheDocument();
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole("button", { name: "쿼터당 늘리기" }));
    expect(screen.getByText("5쿼터 · 20분씩")).toBeInTheDocument();
    expect(screen.getByText("실제 쓸 수 있는 시간 105분 중 100분 사용")).toBeInTheDocument();
  });

  it("풋살 쿼터 기본은 15분이고 [＋]는 1분씩 늘린다(15 → 16)", async () => {
    const user = setup();
    expect(screen.getByText("6쿼터 · 15분씩")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "쿼터당 늘리기" }));
    expect(screen.getByText("16분")).toBeInTheDocument();
    // floor(105/16)=6, 2팀 상한 6 → 6쿼터
    expect(screen.getByText("6쿼터 · 16분씩")).toBeInTheDocument();
    expect(screen.getByText("실제 쓸 수 있는 시간 105분 중 96분 사용")).toBeInTheDocument();
  });

  it("uneven이면 아이콘과 문구가 함께 있는 경고를 보여준다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^3팀/ }));
    expect(screen.queryByText(/한 사이클/)).not.toBeInTheDocument();
    // 대관 50분 → 가용 35분, 15분 쿼터는 2개만 들어간다
    for (let i = 0; i < 7; i++) await user.click(screen.getByRole("button", { name: "대관 시간 줄이기" }));
    expect(screen.getByText("⚠ 한 사이클(3쿼터)이 안 들어가서 팀별 출전 횟수가 달라요")).toBeInTheDocument();
  });

  it("팀별 출전 칩마다 팀 글자 배지가 있다", async () => {
    const user = setup();
    expect(screen.getByRole("img", { name: "A팀" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "B팀" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "C팀" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^3팀/ }));
    const c = screen.getByRole("img", { name: "C팀" });
    expect(within(c.parentElement!).getByText("4번")).toBeInTheDocument();
  });

  it("CTA를 누르면 createGame을 부르고 참석자 화면으로 이동한다", async () => {
    createGame.mockResolvedValue({ ok: true, data: { gameId: "g1" } });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    expect(createGame).toHaveBeenCalledWith("t1", {
      startsAt: "2026-12-16T19:00:00+09:00",
      venue: "상암",
      sport: "futsal",
      periodMode: "quarter",
      format: 5,
      teamCount: 2,
      qmin: 15,
      rental: 120,
      brk: 15,
    });
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/attend?from=new");
  });

  it("실패하면 오류 문구를 보여주고 이동하지 않는다", async () => {
    push.mockClear();
    createGame.mockResolvedValue({ ok: false, reason: "not_member" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("모임 멤버만 할 수 있어요");
    expect(push).not.toHaveBeenCalled();
  });
});

// 수정 모드: 경기 설정 화면
const EDIT: GameSetupEdit = {
  gameId: "g1",
  format: 7,
  teamCount: 2,
  periodMode: "quarter",
  qmin: 15,
  rental: 120,
  brk: 15,
  drawn: true,
  pairs: [
    ["A", "B"],
    ["A", "B"],
  ],
  returnHref: "/t/t1/g/g1/lineup",
  draftRev: 3,
};

function setupEdit(edit: Partial<GameSetupEdit> = {}, sport: "futsal" | "soccer" = "futsal") {
  render(
    <GameSetupForm
      teamId="t1"
      defaultSport={sport}
      defaultVenue="상암"
      defaultDate="2026-12-20"
      defaultTime="20:30"
      edit={{ ...EDIT, ...edit }}
    />,
  );
  return userEvent.setup();
}

describe("GameSetupForm 수정 모드", () => {
  it("저장된 값으로 시작하고 CTA는 '저장'이다", () => {
    setupEdit();
    expect(pressed("7대7")).toBe("true");
    expect(screen.getByLabelText("날짜")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("시간")).toHaveValue("20:30");
    expect(screen.getByRole("button", { name: "저장" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "참석자 고르기" })).not.toBeInTheDocument();
  });

  it("추첨 뒤에는 종목·팀 수가 비활성이고 안내가 보인다", () => {
    setupEdit();
    expect(screen.getByRole("button", { name: "축구" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "풋살" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "2팀" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^3팀/ })).toBeDisabled();
    expect(screen.getByText("종목과 팀 수는 다시 추첨하면 바꿀 수 있어요")).toBeInTheDocument();
    // 경기 인원은 바꿀 수 있다
    expect(screen.getByRole("button", { name: "5대5" })).toBeEnabled();
  });

  it("추첨 전에는 종목·팀 수를 바꿀 수 있고 안내가 없다", () => {
    setupEdit({ drawn: false });
    expect(screen.getByRole("button", { name: "축구" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^3팀/ })).toBeEnabled();
    expect(screen.queryByText("종목과 팀 수는 다시 추첨하면 바꿀 수 있어요")).not.toBeInTheDocument();
  });

  it("추천 상자는 '지금 N쿼터 · 추천 M쿼터'이고 시간을 바꿔도 지금 쿼터 수는 그대로다", async () => {
    const user = setupEdit();
    expect(screen.getByText("지금 2쿼터 · 추천 6쿼터")).toBeInTheDocument();
    expect(screen.getByText("실제 쓸 수 있는 시간 105분 중 30분 사용")).toBeInTheDocument();
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole("button", { name: "대관 시간 줄이기" }));
    expect(screen.getByText("지금 2쿼터 · 추천 5쿼터")).toBeInTheDocument();
  });

  it("쓸 수 있는 시간보다 길면 경고만 하고 쿼터를 지우지 않는다", async () => {
    const user = setupEdit({ rental: 40 });
    expect(screen.getByText("지금 2쿼터 · 추천 1쿼터")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "휴식·정리 늘리기" }));
    expect(screen.getByText("⚠ 쓸 수 있는 시간보다 10분 길어요")).toBeInTheDocument();
  });

  it("팀별 출전은 지금 쿼터 대진으로 센다", () => {
    setupEdit({ teamCount: 3, pairs: [["A", "B"], ["B", "C"], ["A", "C"], ["A", "B"]] });
    expect(within(screen.getByRole("img", { name: "A팀" }).parentElement!).getByText("3번")).toBeInTheDocument();
    expect(within(screen.getByRole("img", { name: "C팀" }).parentElement!).getByText("2번")).toBeInTheDocument();
  });

  it("전후반이면 하프로 센다", () => {
    setupEdit({ periodMode: "half", format: 11, qmin: 40, rental: 120 }, "soccer");
    expect(screen.getByText("지금 2하프 · 추천 2하프")).toBeInTheDocument();
  });

  it("저장하면 updateGameSettings를 부르고 토스트 후 돌아간다", async () => {
    push.mockClear();
    createGame.mockClear();
    updateGameSettings.mockResolvedValue({ ok: true, data: undefined });
    const user = setupEdit();
    await user.click(screen.getByRole("button", { name: "5대5" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(updateGameSettings).toHaveBeenCalledWith("g1", {
      startsAt: "2026-12-20T20:30:00+09:00",
      venue: "상암",
      sport: "futsal",
      periodMode: "quarter",
      format: 5,
      teamCount: 2,
      qmin: 15,
      rental: 120,
      brk: 15,
    });
    expect(createGame).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("설정을 저장했어요");
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/lineup");
  });

  it("already_drawn이면 안내하고 이동하지 않는다", async () => {
    push.mockClear();
    updateGameSettings.mockResolvedValue({ ok: false, reason: "already_drawn" });
    const user = setupEdit({ drawn: false });
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("추첨 뒤에는 종목과 팀 수를 바꿀 수 없어요");
    expect(push).not.toHaveBeenCalled();
  });
});

// Cache Components는 다녀온 화면을 <Activity>로 숨겨 두었다가 다시 보여준다
describe("GameSetupForm [🎲 팀 다시 추첨]", () => {
  it("저장하지 않은 수정이 있으면 링크 대신 비활성 버튼과 '저장한 뒤 다시 추첨할 수 있어요'", async () => {
    const user = setupEdit();
    expect(screen.getByRole("link", { name: "🎲 팀 다시 추첨" })).toHaveAttribute("href", "/t/t1/g/g1/draw?from=settings");
    expect(screen.queryByText("저장한 뒤 다시 추첨할 수 있어요")).toBeNull();

    await user.clear(screen.getByLabelText("장소"));
    await user.type(screen.getByLabelText("장소"), "바뀐 구장");
    expect(screen.queryByRole("link", { name: "🎲 팀 다시 추첨" })).toBeNull();
    expect(screen.getByRole("button", { name: "🎲 팀 다시 추첨" })).toBeDisabled();
    expect(screen.getByText("저장한 뒤 다시 추첨할 수 있어요")).toBeInTheDocument();

    // 원래 값으로 되돌리면 다시 링크
    await user.clear(screen.getByLabelText("장소"));
    await user.type(screen.getByLabelText("장소"), "상암");
    expect(screen.getByRole("link", { name: "🎲 팀 다시 추첨" })).toBeInTheDocument();
  });
});

describe("GameSetupForm Activity로 보존된 화면", () => {
  const form = (mode: "visible" | "hidden", edit?: GameSetupEdit) => (
    <Activity mode={mode}>
      <GameSetupForm teamId="t1" defaultSport="futsal" defaultVenue="상암" defaultDate="2026-12-16" defaultTime="19:00" edit={edit} />
    </Activity>
  );

  it("경기를 만든 뒤 화면이 숨겨졌다 다시 보이면 [참석자 고르기]가 활성이고 입력이 기본값이다", async () => {
    createGame.mockResolvedValue({ ok: true, data: { gameId: "g1" } });
    const { rerender } = render(form("visible"));
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("장소"));
    await user.type(screen.getByLabelText("장소"), "난지");
    await user.click(screen.getByRole("button", { name: /^3팀/ }));
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/attend?from=new");
    rerender(form("hidden"));
    rerender(form("visible"));
    expect(screen.getByRole("button", { name: "참석자 고르기" })).toBeEnabled();
    expect(screen.getByLabelText("장소")).toHaveValue("상암");
    expect(pressed("2팀")).toBe("true");
  });

  it("설정을 저장한 뒤 다시 들어오면 [저장]이 활성이다", async () => {
    updateGameSettings.mockResolvedValue({ ok: true, data: undefined });
    const { rerender } = render(form("visible", EDIT));
    await userEvent.setup().click(screen.getByRole("button", { name: "저장" }));
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/lineup");
    rerender(form("hidden", EDIT));
    rerender(form("visible", { ...EDIT, draftRev: EDIT.draftRev + 1 }));
    expect(screen.getByRole("button", { name: "저장" })).toBeEnabled();
  });

  it("서버 리비전(draftRev)이 바뀌면 서버 값으로 다시 맞춘다", async () => {
    const { rerender } = render(form("visible", EDIT));
    await userEvent.setup().click(screen.getByRole("button", { name: "5대5" }));
    expect(pressed("5대5")).toBe("true");
    // 리비전이 같으면 화면의 수정 중인 값을 그대로 둔다
    rerender(form("visible", { ...EDIT, format: 6 }));
    expect(pressed("5대5")).toBe("true");
    rerender(form("visible", { ...EDIT, format: 6, qmin: 18, draftRev: EDIT.draftRev + 1 }));
    expect(pressed("6대6")).toBe("true");
    expect(screen.getByText("18분")).toBeInTheDocument();
  });
});

// 다음 경기 만들기(§9.9): 지난 경기 설정을 그대로 가져온다
const PREFILL: GameSetupPrefill = {
  fromGameId: "g0",
  format: 6,
  teamCount: 3,
  periodMode: "quarter",
  qmin: 12,
  rental: 120,
  brk: 15,
};

function setupPrefill() {
  render(
    <GameSetupForm teamId="t1" defaultSport="futsal" defaultVenue="상암" defaultDate="2026-12-17" defaultTime="19:30" prefill={PREFILL} />,
  );
  return userEvent.setup();
}

describe("GameSetupForm 다음 경기(prefill)", () => {
  it("prefill sets format, team count, times and toasts once", () => {
    toast.mockClear();
    setupPrefill();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("지난 경기 설정을 그대로 가져왔어요");
    expect(pressed("6대6")).toBe("true");
    expect(pressed(/^3팀/)).toBe("true");
    expect(screen.getByText("12분")).toBeInTheDocument();
    expect(screen.getByLabelText("날짜")).toHaveValue("2026-12-17");
    expect(screen.getByLabelText("시간")).toHaveValue("19:30");
    // [참석자 고르기] 그대로(수정 모드가 아니다)
    expect(screen.getByRole("button", { name: "참석자 고르기" })).toBeInTheDocument();
  });

  it("create navigates with prev param", async () => {
    push.mockClear();
    createGame.mockResolvedValue({ ok: true, data: { gameId: "g2" } });
    const user = setupPrefill();
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    expect(createGame).toHaveBeenCalledWith("t1", expect.objectContaining({ format: 6, teamCount: 3, qmin: 12, startsAt: "2026-12-17T19:30:00+09:00" }));
    expect(push).toHaveBeenCalledWith("/t/t1/g/g2/attend?from=new&prev=g0");
  });

  it("만든 뒤 숨겨졌다 다시 보이면 지난 경기 설정으로 되돌리고 다시 토스트하지 않는다", async () => {
    toast.mockClear();
    createGame.mockResolvedValue({ ok: true, data: { gameId: "g2" } });
    const form = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <GameSetupForm teamId="t1" defaultSport="futsal" defaultVenue="상암" defaultDate="2026-12-17" defaultTime="19:30" prefill={PREFILL} />
      </Activity>
    );
    const { rerender } = render(form("visible"));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "2팀" }));
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    rerender(form("hidden"));
    rerender(form("visible"));
    expect(pressed(/^3팀/)).toBe("true");
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
