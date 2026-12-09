import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const addAttendees = vi.fn();
const removeAttendee = vi.fn();
const removeAttendees = vi.fn();
const toast = vi.fn();
const renameTemp = vi.fn();
const clearDraw = vi.fn();
const refresh = vi.fn();
vi.mock("@/features/games/actions", () => ({
  addAttendees: (...a: unknown[]) => addAttendees(...a),
  removeAttendee: (...a: unknown[]) => removeAttendee(...a),
  removeAttendees: (...a: unknown[]) => removeAttendees(...a),
  renameTemp: (...a: unknown[]) => renameTemp(...a),
  clearDraw: (...a: unknown[]) => clearDraw(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));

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
  removeAttendees.mockReset();
  toast.mockReset();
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
    expect(screen.queryByLabelText("붙여넣기")).toBeNull();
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
    expect(screen.getByRole("heading", { name: "투표 결과 붙여넣기" })).toBeInTheDocument();
    expect(screen.getByText("카톡·밴드 투표 명단을 붙여넣으면 자동으로 체크돼요")).toBeInTheDocument();
    await user.type(screen.getByLabelText("붙여넣기"), "김민수, 이준호");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    for (const b of screen.getAllByRole("button", { name: "맞아요" })) await user.click(b);
    await user.click(screen.getByRole("button", { name: "2명 참석자로 추가" }));

    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1", "p2"], []);
    // 추가 후 아래 명단에서 두 명이 체크되고, 붙여넣기 칸은 비워진다
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("checkbox", { name: /이준호/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("붙여넣기")).toHaveValue("");
  });

  it("'다른 사람이에요'와 새 이름은 임시 선수로 추가한다", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: { added: [{ id: "x9", playerId: null, tempName: "용병1", name: "용병1" }] },
    });
    const user = setup({ players: [player("p1", "김민수")] });
    await user.type(screen.getByLabelText("붙여넣기"), "용병1");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    await user.click(screen.getByRole("button", { name: "1명 참석자로 추가" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", [], ["용병1"]);
    await waitFor(() => expect(screen.getByText("임시")).toBeInTheDocument());
  });
});

describe("AttendancePicker 배치: 붙여넣기가 명단 위", () => {
  it("투표 결과 붙여넣기 칸이 팀원 명단보다 먼저 나온다(탭 없음)", () => {
    setup({ players: [player("p1", "김민수")] });
    expect(screen.queryByRole("tab")).toBeNull();
    const paste = screen.getByLabelText("붙여넣기");
    const first = screen.getByRole("checkbox", { name: /김민수/ });
    expect(paste.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 처음에는 아무도 고르지 않는다
    expect(first).toHaveAttribute("aria-checked", "false");
  });
});

describe("AttendancePicker 전체 선택 · 전체 해제", () => {
  const roster = [player("p1", "김민수"), player("p2", "이준호"), player("p3", "박서진"), player("p9", "보관선수", { archived: true })];
  const guest: AttendeeRow = { id: "t1", playerId: null, tempName: "용병1", name: "용병1" };
  const counts = () => screen.getByTestId("attend-counts").textContent;
  const selectAll = () => screen.getByRole("button", { name: "전체 선택" });
  const clearAll = () => screen.getByRole("button", { name: "전체 해제" });

  it("'참석자 N명 / 팀원 M명'(M은 보관 안 된 팀원)과 글자 버튼 두 개", () => {
    setup({ players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }, guest] });
    expect(counts()).toBe("참석자 2명 / 팀원 3명");
    expect(selectAll()).toBeEnabled();
    expect(clearAll()).toBeEnabled();
  });

  it("[전체 선택]은 아직 안 고른 팀원 전부를 한 번에 추가한다", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: {
        added: [
          { id: "x2", playerId: "p2", tempName: null, name: "이준호" },
          { id: "x3", playerId: "p3", tempName: null, name: "박서진" },
        ],
      },
    });
    const user = setup({ players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }] });
    await user.click(selectAll());
    expect(addAttendees).toHaveBeenCalledTimes(1);
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p2", "p3"], []);
    for (const n of [/김민수/, /이준호/, /박서진/]) expect(screen.getByRole("checkbox", { name: n })).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(counts()).toBe("참석자 3명 / 팀원 3명"));
    // 모두 골랐으면 [전체 선택] 비활성
    expect(selectAll()).toBeDisabled();
  });

  it("[전체 선택] 실패하면 되돌리고 안내한다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "unknown" });
    const user = setup({ players: roster });
    await user.click(selectAll());
    await waitFor(() => expect(counts()).toBe("참석자 0명 / 팀원 3명"));
    expect(toast).toHaveBeenCalledWith("저장하지 못했어요. 잠시 후 다시 시도해주세요.");
  });

  it("[전체 해제]는 팀원 참석자만 한 번에 빼고 임시 선수는 남긴다", async () => {
    removeAttendees.mockResolvedValue({ ok: true, data: { removed: 2 } });
    const user = setup({
      players: roster,
      attendees: [
        { id: "a1", playerId: "p1", tempName: null, name: "김민수" },
        guest,
        { id: "a2", playerId: "p2", tempName: null, name: "이준호" },
      ],
    });
    await user.click(clearAll());
    expect(removeAttendees).toHaveBeenCalledTimes(1);
    expect(removeAttendees).toHaveBeenCalledWith("g1", ["a1", "a2"]);
    expect(removeAttendee).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("용병1")).toBeInTheDocument();
    await waitFor(() => expect(counts()).toBe("참석자 1명 / 팀원 3명"));
    // 고른 팀원이 없으면 [전체 해제] 비활성(임시 선수만 있어도)
    expect(clearAll()).toBeDisabled();
  });

  it("[전체 해제] 실패하면 되돌리고 안내한다", async () => {
    removeAttendees.mockResolvedValue({ ok: false, reason: "unknown" });
    const user = setup({ players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }] });
    await user.click(clearAll());
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true"));
    expect(toast).toHaveBeenCalledWith("저장하지 못했어요. 잠시 후 다시 시도해주세요.");
  });

  it("아무도 안 골랐으면 [전체 해제], 모두 골랐으면 [전체 선택]이 비활성", () => {
    setup({ players: roster.slice(0, 1), attendees: [guest] });
    expect(clearAll()).toBeDisabled();
    expect(selectAll()).toBeEnabled();
  });

  it("저장 중에는 두 버튼 모두 비활성", async () => {
    addAttendees.mockReturnValue(new Promise(() => {}));
    const user = setup({ players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }] });
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    expect(selectAll()).toBeDisabled();
    expect(clearAll()).toBeDisabled();
  });

  it("추첨 뒤에는 두 버튼 모두 비활성", () => {
    setup({ drawn: true, players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }] });
    expect(counts()).toBe("참석자 1명 / 팀원 3명");
    expect(selectAll()).toBeDisabled();
    expect(clearAll()).toBeDisabled();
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
