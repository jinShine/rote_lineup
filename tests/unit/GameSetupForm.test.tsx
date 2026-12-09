import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createGame = vi.fn();
const push = vi.fn();
vi.mock("@/features/games/actions", () => ({ createGame: (...a: unknown[]) => createGame(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { GameSetupForm } from "@/components/game/GameSetupForm";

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
    await user.click(screen.getByRole("button", { name: "쿼터당 늘리기" }));
    expect(screen.getByText("5쿼터 · 20분씩")).toBeInTheDocument();
    expect(screen.getByText("실제 쓸 수 있는 시간 105분 중 100분 사용")).toBeInTheDocument();
  });

  it("uneven이면 아이콘과 문구가 함께 있는 경고를 보여준다", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^3팀/ }));
    expect(screen.queryByText(/한 사이클/)).not.toBeInTheDocument();
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole("button", { name: "쿼터당 늘리기" }));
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
    expect(push).toHaveBeenCalledWith("/t/t1/g/g1/attend");
  });

  it("실패하면 오류 문구를 보여주고 이동하지 않는다", async () => {
    push.mockClear();
    createGame.mockResolvedValue({ ok: false, reason: "not_member" });
    const user = setup();
    await user.click(screen.getByRole("button", { name: "참석자 고르기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("모임 멤버만");
    expect(push).not.toHaveBeenCalled();
  });
});
