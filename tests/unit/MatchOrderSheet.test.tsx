import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MatchOrderSheet } from "@/components/game/MatchOrderSheet";
import type { QuarterMatch } from "@/components/game/QuarterBar";
import type { TeamLabel } from "@/lib/teamColors";

const three: QuarterMatch[] = [
  { id: "m0", home: "A", away: "B" },
  { id: "m1", home: "B", away: "C" },
  { id: "m2", home: "A", away: "C" },
];

function setup(
  matches: QuarterMatch[] = three,
  teams: TeamLabel[] = ["A", "B", "C"],
  onSubmit = vi.fn().mockResolvedValue(null),
  busy = false,
  recorded: string[] = [],
) {
  const onClose = vi.fn();
  render(
    <MatchOrderSheet
      matches={matches}
      periodMode="quarter"
      teams={teams}
      busy={busy}
      recorded={recorded}
      onClose={onClose}
      onSubmit={onSubmit}
    />,
  );
  return { user: userEvent.setup(), onSubmit, onClose };
}

const cards = () => within(screen.getByRole("list", { name: "대진 순서" })).getAllByRole("listitem");
const cardTexts = () => cards().map((c) => c.textContent ?? "");

// jsdom은 레이아웃이 없어 카드 위치를 직접 준다(높이 52, 간격 8)
function layout() {
  cards().forEach((li, i) => {
    li.getBoundingClientRect = () =>
      ({ top: i * 60, bottom: i * 60 + 52, height: 52, left: 0, right: 300, width: 300, x: 0, y: i * 60, toJSON: () => ({}) }) as DOMRect;
  });
}

describe("MatchOrderSheet", () => {
  it("제목 '대진 순서 바꾸기', 카드는 '{라벨} · A vs B', 세 팀이면 쉬는 팀을 글자로", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "대진 순서 바꾸기" })).toBeInTheDocument();
    const texts = cardTexts();
    expect(texts[0]).toContain("1Q · A vs B");
    expect(texts[0]).toContain("C팀 쉬어요");
    expect(texts[1]).toContain("2Q · B vs C");
    expect(texts[1]).toContain("A팀 쉬어요");
    expect(texts[2]).toContain("3Q · A vs C");
    expect(texts[2]).toContain("B팀 쉬어요");
  });

  it("두 팀이면 쉬는 팀 표시가 없다", () => {
    setup(
      [
        { id: "m0", home: "A", away: "B" },
        { id: "m1", home: "A", away: "B" },
      ],
      ["A", "B"],
    );
    expect(screen.queryByText(/쉬어요/)).toBeNull();
  });

  it("변경이 없으면 [저장] 비활성, [↓]로 옮기면 활성이고 저장하면 새 순서로 제출", async () => {
    const { user, onSubmit } = setup();
    const save = screen.getByRole("button", { name: "저장" });
    expect(save).toBeDisabled();
    // 맨 위는 위로, 맨 아래는 아래로 못 간다
    expect(screen.getByRole("button", { name: "1Q 위로" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "3Q 아래로" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
    // 위치 라벨은 새 자리 기준, 옮긴 카드는 원래 라벨을 함께 보여준다
    expect(cardTexts()[0]).toContain("1Q · B vs C");
    expect(cardTexts()[1]).toContain("2Q · A vs B");
    expect(cardTexts()[1]).toContain("원래 1Q");
    expect(save).toBeEnabled();
    await user.click(save);
    expect(onSubmit).toHaveBeenCalledWith(["m1", "m0", "m2"]);
  });

  it("[↑]로 옮기고 다시 제자리로 돌리면 [저장]이 다시 비활성", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "3Q 위로" }));
    expect(cardTexts()[1]).toContain("2Q · A vs C");
    expect(screen.getByRole("button", { name: "저장" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "2Q 아래로" }));
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("≡ 손잡이를 끌어 놓으면 놓은 자리로 옮긴다(1Q를 맨 아래로)", async () => {
    const { user, onSubmit } = setup();
    layout();
    const handle = screen.getAllByTestId("order-handle")[0];
    expect(handle.style.touchAction).toBe("none");
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 26, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 90 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 150 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 10, clientY: 150 });
    expect(cardTexts()[0]).toContain("B vs C");
    expect(cardTexts()[1]).toContain("A vs C");
    expect(cardTexts()[2]).toContain("A vs B");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(onSubmit).toHaveBeenCalledWith(["m1", "m2", "m0"]);
  });

  it("5px 이하로 움직이면 끌기가 아니다(순서 그대로)", () => {
    setup();
    layout();
    const handle = screen.getAllByTestId("order-handle")[2];
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 146, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 141 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 10, clientY: 141 });
    expect(cardTexts()[2]).toContain("A vs C");
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("카드 본문(손잡이 밖)은 스크롤을 막지 않는다", () => {
    setup();
    for (const li of cards()) expect(li.style.touchAction).not.toBe("none");
  });

  it("제출이 실패하면 문구를 시트에 보여준다", async () => {
    const { user } = setup(three, ["A", "B", "C"], vi.fn().mockResolvedValue("저장하지 못했어요. 잠시 후 다시 시도해주세요."));
    await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("저장하지 못했어요");
  });

  it("다른 작업이 저장 중이면(busy) 옮겨도 [저장]은 비활성이라 조용히 무시되지 않는다", async () => {
    const { user, onSubmit } = setup(three, ["A", "B", "C"], vi.fn().mockResolvedValue(null), true);
    await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
    const save = screen.getByRole("button", { name: "저장" });
    expect(save).toBeDisabled();
    await user.click(save);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("[취소]는 닫는다", async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(onClose).toHaveBeenCalled();
  });

  describe("기록이 있는 쿼터", () => {
    const withRecord = () => setup(three, ["A", "B", "C"], vi.fn().mockResolvedValue(null), false, ["m0"]);

    it("moving a recorded quarter asks 기록이 있는 경기예요 before saving", async () => {
      const { user, onSubmit } = withRecord();
      await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
      await user.click(screen.getByRole("button", { name: "저장" }));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: "기록이 있는 경기예요" })).toBeInTheDocument();
      expect(screen.getByText("득점 기록도 대진과 함께 옮겨져요. 옮길까요?")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "옮기기" }));
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith(["m1", "m0", "m2"]);
    });

    it("moving only unrecorded quarters saves directly", async () => {
      const { user, onSubmit } = withRecord();
      // 2Q·3Q만 서로 바꾼다(기록 있는 1Q는 제자리)
      await user.click(screen.getByRole("button", { name: "3Q 위로" }));
      await user.click(screen.getByRole("button", { name: "저장" }));
      expect(screen.queryByRole("dialog", { name: "기록이 있는 경기예요" })).toBeNull();
      expect(onSubmit).toHaveBeenCalledWith(["m0", "m2", "m1"]);
    });

    it("취소 returns to order list", async () => {
      const { user, onSubmit, onClose } = withRecord();
      await user.click(screen.getByRole("button", { name: "1Q 아래로" }));
      await user.click(screen.getByRole("button", { name: "저장" }));
      await user.click(screen.getByRole("button", { name: "취소" }));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      // 순서 편집 화면으로 돌아오고, 바꾼 순서는 그대로다
      expect(screen.getByRole("dialog", { name: "대진 순서 바꾸기" })).toBeInTheDocument();
      expect(cardTexts()[1]).toContain("2Q · A vs B");
      expect(screen.getByRole("button", { name: "저장" })).toBeEnabled();
    });
  });
});
