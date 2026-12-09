import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const addAttendees = vi.fn();
const removeAttendee = vi.fn();
const renameTemp = vi.fn();
const clearDraw = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  addAttendees: (...a: unknown[]) => addAttendees(...a),
  removeAttendee: (...a: unknown[]) => removeAttendee(...a),
  renameTemp: (...a: unknown[]) => renameTemp(...a),
  clearDraw: (...a: unknown[]) => clearDraw(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { AttendancePicker, type AttendPlayer, type AttendeeRow } from "@/components/game/AttendancePicker";

const player = (id: string, displayName: string, extra: Partial<AttendPlayer> = {}): AttendPlayer => ({
  id,
  displayName,
  mainPos: null,
  photoUrl: null,
  archived: false,
  lastAttended: false,
  ...extra,
});
const temps = (n: number): AttendeeRow[] =>
  Array.from({ length: n }, (_, i) => ({ id: `a${i}`, playerId: null, tempName: `용병${i}`, name: `용병${i}` }));

function setup(props: Partial<React.ComponentProps<typeof AttendancePicker>> = {}) {
  render(
    <AttendancePicker
      teamId="t1"
      gameId="g1"
      format={5}
      teamCount={2}
      players={[]}
      attendees={[]}
      drawn={false}
      serverRev={0}
      {...props}
    />,
  );
  return userEvent.setup();
}

const summary = () => screen.getByTestId("attend-summary").textContent;

beforeEach(() => {
  addAttendees.mockReset();
  removeAttendee.mockReset();
  renameTemp.mockReset();
  clearDraw.mockReset();
  refresh.mockReset();
});

describe("AttendancePicker 카운터", () => {
  it("18명 · 3팀 · 5대5 → 팀당 6명 · 벤치 1명", () => {
    setup({ teamCount: 3, attendees: temps(18) });
    expect(summary()).toBe("18명 · 3팀이면 팀당 6명 · 벤치 1명");
  });

  it("나머지가 있으면 팀당 인원을 범위로 보여준다", () => {
    setup({ teamCount: 2, attendees: temps(11) });
    expect(summary()).toBe("11명 · 2팀이면 팀당 5~6명");
  });

  it("부족하면 ⚠ 글자와 함께 '5대5에 2명 부족'", () => {
    setup({ teamCount: 2, attendees: temps(6) });
    expect(summary()).toBe("6명 · 2팀이면 팀당 3명 · ⚠ 5대5에 2명 부족");
    expect(screen.getByRole("link", { name: "팀 추첨하기" })).toHaveAttribute("href", "/t/t1/g/g1/draw");
  });

  it("2팀에서 3명이면 [팀 추첨하기]가 비활성", () => {
    setup({ teamCount: 2, attendees: temps(3) });
    expect(screen.getByRole("button", { name: "팀 추첨하기" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "팀 추첨하기" })).toBeNull();
  });
});

describe("AttendancePicker 명단 불러오기", () => {
  it("체크하면 바로 저장하고 ✓가 글자로 보인다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x1", playerId: "p1", tempName: null, name: "김민수" }] } });
    const user = setup({ players: [player("p1", "김민수", { mainPos: "GK", lastAttended: true })] });
    const box = screen.getByRole("checkbox", { name: /김민수/ });
    expect(box).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("GK · 지난 경기 참석")).toBeInTheDocument();

    await user.click(box);
    expect(box).toHaveAttribute("aria-checked", "true");
    expect(within(box).getByText("✓")).toBeInTheDocument();
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1"], []);
    await waitFor(() => expect(summary()).toBe("1명 · 2팀이면 팀당 0~1명 · ⚠ 5대5에 5명 부족"));
  });

  it("저장에 실패하면 체크를 되돌린다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "unknown" });
    const user = setup({ players: [player("p1", "김민수")] });
    const box = screen.getByRole("checkbox", { name: /김민수/ });
    await user.click(box);
    await waitFor(() => expect(box).toHaveAttribute("aria-checked", "false"));
  });

  it("체크 해제는 removeAttendee를 부른다", async () => {
    removeAttendee.mockResolvedValue({ ok: true, data: undefined });
    const user = setup({
      players: [player("p1", "김민수")],
      attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }],
    });
    const box = screen.getByRole("checkbox", { name: /김민수/ });
    expect(box).toHaveAttribute("aria-checked", "true");
    await user.click(box);
    expect(removeAttendee).toHaveBeenCalledWith("a1");
    expect(box).toHaveAttribute("aria-checked", "false");
  });

  it("[지난 참석자로]는 지난 경기 참석자만 정확히 고른다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x2", playerId: "p2", tempName: null, name: "이준호" }] } });
    removeAttendee.mockResolvedValue({ ok: true, data: undefined });
    const user = setup({
      players: [player("p1", "김민수"), player("p2", "이준호", { lastAttended: true })],
      attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }],
    });
    await user.click(screen.getByRole("button", { name: "지난 참석자로" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p2"], []);
    expect(removeAttendee).toHaveBeenCalledWith("a1");
    expect(screen.getByRole("checkbox", { name: /이준호/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "false");
  });

  it("임시 선수에는 '임시' 칩, [이름 수정], [빼기]가 있고 이름이 겹치면 안내한다", async () => {
    const user = setup({
      players: [player("p1", "김민수")],
      attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }],
    });
    expect(screen.getByText("임시")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "용병1 이름 수정" }));
    const input = screen.getByLabelText("이름");
    await user.clear(input);
    await user.type(input, "김민수");
    expect(screen.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
    expect(renameTemp).not.toHaveBeenCalled();
  });

  it("이름 수정 입력의 id는 고정값이 아니다(숨겨진 Activity 화면과 겹치지 않게)", async () => {
    const user = setup({ attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }] });
    await user.click(screen.getByRole("button", { name: "용병1 이름 수정" }));
    const input = screen.getByLabelText("이름");
    expect(input.id).not.toBe("temp-name");
    expect(input.id).not.toBe("");
  });

  it("추첨 뒤에는 읽기 전용으로 보여주고 안내한다", () => {
    setup({
      drawn: true,
      players: [player("p1", "김민수")],
      attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }],
    });
    expect(screen.getByText("추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /이름 수정/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: "붙여넣기" })).toBeNull();
  });

  it("[추첨 되돌리고 참석자 바꾸기]는 확인 시트를 띄우고, 취소하면 아무것도 하지 않는다", async () => {
    const user = setup({ drawn: true, quarterCount: 6, attendees: temps(4) });
    await user.click(screen.getByRole("button", { name: "추첨 되돌리고 참석자 바꾸기" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("다시 추첨하면 모든 쿼터(6개)의 배치가 처음으로 돌아가요.")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(clearDraw).not.toHaveBeenCalled();
  });

  it("확인하면 clearDraw 후 이 화면을 새로 불러온다", async () => {
    clearDraw.mockResolvedValue({ ok: true, data: undefined });
    const user = setup({ drawn: true, quarterCount: 6, attendees: temps(4) });
    await user.click(screen.getByRole("button", { name: "추첨 되돌리고 참석자 바꾸기" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "추첨 되돌리기" }));
    expect(clearDraw).toHaveBeenCalledWith("g1");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("AttendancePicker 붙여넣기", () => {
  it("모두 기존 팀원이면 새 이름이 없어도 [N명 참석자로 추가]가 동작한다", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: {
        added: [
          { id: "x1", playerId: "p1", tempName: null, name: "김민수" },
          { id: "x2", playerId: "p2", tempName: null, name: "이준호" },
        ],
      },
    });
    const user = setup({ players: [player("p1", "김민수"), player("p2", "이준호")] });
    await user.click(screen.getByRole("tab", { name: "붙여넣기" }));
    expect(screen.getByText("단톡방 투표 결과를 그대로 붙여넣으세요. 쉼표나 줄바꿈으로 나눠요.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("붙여넣기"), "김민수, 이준호");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    for (const b of screen.getAllByRole("button", { name: "맞아요" })) await user.click(b);
    await user.click(screen.getByRole("button", { name: "2명 참석자로 추가" }));

    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1", "p2"], []);
    // 추가 후 명단 탭으로 돌아가 두 명이 체크돼 있다
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("checkbox", { name: /이준호/ })).toHaveAttribute("aria-checked", "true");
  });

  it("'다른 사람이에요'와 새 이름은 임시 선수로 추가한다", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: { added: [{ id: "x9", playerId: null, tempName: "용병1", name: "용병1" }] },
    });
    const user = setup({ players: [player("p1", "김민수")] });
    await user.click(screen.getByRole("tab", { name: "붙여넣기" }));
    await user.type(screen.getByLabelText("붙여넣기"), "용병1");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    await user.click(screen.getByRole("button", { name: "1명 참석자로 추가" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", [], ["용병1"]);
    await waitFor(() => expect(screen.getByText("임시")).toBeInTheDocument());
  });
});

describe("AttendancePicker 서버 값 다시 맞추기(Activity로 보존된 화면)", () => {
  const props = { teamId: "t1", gameId: "g1", format: 5, teamCount: 2, players: [], drawn: false };

  it("serverRev가 바뀌면 서버 참석자로 다시 맞춘다", () => {
    const { rerender } = render(<AttendancePicker {...props} attendees={temps(2)} serverRev={1} />);
    expect(summary()).toMatch(/^2명/);
    rerender(<AttendancePicker {...props} attendees={temps(5)} serverRev={2} />);
    expect(summary()).toMatch(/^5명/);
  });

  it("serverRev가 같으면 새 배열이 와도 화면 상태를 덮어쓰지 않는다", () => {
    const { rerender } = render(<AttendancePicker {...props} attendees={temps(2)} serverRev={1} />);
    rerender(<AttendancePicker {...props} attendees={temps(5)} serverRev={1} />);
    expect(summary()).toMatch(/^2명/);
  });
});
