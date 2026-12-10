import { Activity } from "react";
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
const bundleAttendees = vi.fn();
const unbundleAttendees = vi.fn();
vi.mock("@/features/games/actions", () => ({
  bundleAttendees: (...a: unknown[]) => bundleAttendees(...a),
  unbundleAttendees: (...a: unknown[]) => unbundleAttendees(...a),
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
  bundleAttendees.mockReset();
  unbundleAttendees.mockReset();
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

describe("AttendancePicker 추첨 뒤 하단 버튼", () => {
  it("추첨된 경기는 [추첨 결과 보기 →]로 추첨 화면에 간다([팀 추첨하기]가 없다)", () => {
    setup({ drawn: true, teamCount: 2, attendees: temps(4) });
    expect(screen.getByRole("link", { name: "추첨 결과 보기 →" })).toHaveAttribute("href", "/t/t1/g/g1/draw");
    expect(screen.queryByRole("link", { name: "팀 추첨하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "팀 추첨하기" })).toBeNull();
  });

  it("추첨 뒤 제외로 인원이 줄어도 결과 보기는 막지 않는다", () => {
    setup({ drawn: true, teamCount: 2, attendees: temps(3) });
    // 추첨 화면은 인원이 부족해도 확정된 팀을 보여준다(참석자 화면으로 되돌아가는 고리가 없다)
    expect(screen.getByRole("link", { name: "추첨 결과 보기 →" })).toHaveAttribute("href", "/t/t1/g/g1/draw");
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

  it("게스트에는 '게스트' 칩, [이름 수정], [빼기]가 있고 이름이 겹치면 안내한다", async () => {
    const user = setup({
      players: [player("p1", "김민수")],
      attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }],
    });
    const guests = screen.getByRole("region", { name: /^게스트/ });
    expect(within(guests).getByText("게스트", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("임시")).toBeNull();
    await user.click(screen.getByRole("button", { name: "용병1 이름 수정" }));
    expect(screen.getByText("이번 경기에만 오는 게스트 이름이에요.")).toBeInTheDocument();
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
    // 붙여넣기·게스트 추가 버튼도 비활성(다른 참석자 편집과 같은 규칙)
    expect(screen.getByRole("button", { name: "투표 명단 붙여넣기" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "게스트 추가" })).toBeDisabled();
    expect(screen.getByText("게스트")).toBeInTheDocument();
  });

  it("추첨 뒤 제외한 사람은 '제외됨' 글자로 따로 보여주고 인원에 세지 않는다", () => {
    setup({
      drawn: true,
      players: [player("p1", "김민수"), player("p2", "이준호")],
      attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }],
      excluded: [{ id: "a2", playerId: "p2", tempName: null, name: "이준호" }],
    });
    const row = screen.getByText("이준호").closest("li")!;
    expect(within(row).getByText("제외됨")).toBeInTheDocument();
    expect(within(screen.getByText("김민수").closest("li")!).queryByText("제외됨")).toBeNull();
    expect(document.body.textContent).toMatch(/참석 1명/);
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

describe("AttendancePicker 투표 명단 붙여넣기 시트", () => {
  const openPaste = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "투표 명단 붙여넣기" }));
    return screen.getByRole("dialog", { name: "투표 명단 붙여넣기" });
  };

  it("처음에는 붙여넣기 칸이 없고, 버튼을 누르면 시트가 열린다", async () => {
    const user = setup({ players: [player("p1", "김민수")] });
    expect(screen.queryByLabelText("붙여넣기")).toBeNull();
    const sheet = await openPaste(user);
    expect(within(sheet).getByText("카톡·밴드 투표 명단을 그대로 붙여넣으세요")).toBeInTheDocument();
    const box = within(sheet).getByLabelText("붙여넣기");
    expect(box).toHaveAttribute("placeholder", "예) 김민수, 이준호");
    expect(box).toHaveClass("text-base");
    expect(within(sheet).getByRole("button", { name: "이름 확인" })).toBeDisabled();
    expect(within(sheet).queryByRole("button", { name: "미리보기" })).toBeNull();
  });

  it("[이름 확인] 뒤 '체크될 팀원'과 '팀원에 없는 이름'으로 나눠 보여주고, [N명 참석 처리]로 함께 추가한다", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: {
        added: [
          { id: "x1", playerId: "p1", tempName: null, name: "김민수" },
          { id: "x9", playerId: null, tempName: "용병1", name: "용병1" },
        ],
      },
    });
    const user = setup({ players: [player("p1", "김민수"), player("p2", "이준호")] });
    const sheet = await openPaste(user);
    await user.type(within(sheet).getByLabelText("붙여넣기"), "김민수, 용병1");
    await user.click(within(sheet).getByRole("button", { name: "이름 확인" }));

    const members = within(sheet).getByRole("group", { name: "체크될 팀원 1명" });
    const unknown = within(sheet).getByRole("group", { name: "팀원에 없는 이름 1명" });
    expect(members).toHaveTextContent("김민수");
    // 팀원에 없는 이름은 기본이 게스트(글자로 표시)
    expect(within(unknown).getByRole("button", { name: /게스트로 추가/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(unknown).getByText("게스트")).toBeInTheDocument();
    expect(within(sheet).queryByText("임시 선수")).toBeNull();

    // 팀원 한 명과 정확히 같은 이름은 미리 '✓ 팀원'으로 골라 둔다(누를 것 없음)
    expect(within(members).queryByRole("button", { name: "맞아요" })).toBeNull();
    expect(within(members).getByText("팀원")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "2명 참석 처리" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1"], ["용병1"]);
    // 성공하면 시트를 닫고 알린다
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast).toHaveBeenCalledWith("2명을 참석자로 추가했어요");
    expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveAttribute("aria-checked", "true");
    expect(within(screen.getByRole("region", { name: /^게스트/ })).getByText("용병1")).toBeInTheDocument();
  });

  it("팀원에 없는 이름을 팀원과 연결하면 그 팀원으로 추가한다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x1", playerId: "p1", tempName: null, name: "김민수" }] } });
    const user = setup({ players: [player("p1", "김민수"), player("p2", "이준호")] });
    const sheet = await openPaste(user);
    await user.type(within(sheet).getByLabelText("붙여넣기"), "민수");
    await user.click(within(sheet).getByRole("button", { name: "이름 확인" }));
    const unknown = within(sheet).getByRole("group", { name: "팀원에 없는 이름 1명" });
    await user.click(within(unknown).getByRole("button", { name: "팀원과 연결" }));
    await user.selectOptions(within(unknown).getByLabelText("민수 → 연결할 팀원"), "p1");

    expect(within(sheet).getByRole("group", { name: "체크될 팀원 1명" })).toHaveTextContent("김민수");
    expect(within(sheet).queryByRole("group", { name: /팀원에 없는 이름/ })).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: "1명 참석 처리" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1"], []);
  });

  it("서버가 거부하면 시트에 오류를 보여주고 닫지 않는다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "duplicate_name" });
    const user = setup({ players: [player("p1", "김민수")] });
    const sheet = await openPaste(user);
    await user.type(within(sheet).getByLabelText("붙여넣기"), "용병1");
    await user.click(within(sheet).getByRole("button", { name: "이름 확인" }));
    await user.click(within(sheet).getByRole("button", { name: "1명 참석 처리" }));
    await waitFor(() => expect(within(sheet).getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "투표 명단 붙여넣기" })).toBeInTheDocument();
  });
});

describe("AttendancePicker 붙여넣기 자동 확인", () => {
  it("정확히 같은 이름 하나는 미리 체크될 팀원, [취소]하면 다시 묻는다. 구분 이름 여러 명은 묻는다", async () => {
    const user = setup({ players: [player("p1", "김민수"), player("p2", "이준호B"), player("p3", "이준호(92)")] });
    await user.click(screen.getByRole("button", { name: "투표 명단 붙여넣기" }));
    const sheet = screen.getByRole("dialog", { name: "투표 명단 붙여넣기" });
    await user.type(within(sheet).getByLabelText("붙여넣기"), "김민수, 이준호");
    await user.click(within(sheet).getByRole("button", { name: "이름 확인" }));
    const members = within(sheet).getByRole("group", { name: "체크될 팀원 2명" });
    expect(within(members).getByText("같은 이름의 팀원이 2명 있어요. 누구인가요?")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "모든 이름을 확인해주세요" })).toBeDisabled();
    await user.click(within(members).getByRole("button", { name: "김민수 연결 취소" }));
    // 취소하면 확인 카드로 돌아가 [맞아요]/[다른 사람이에요]를 고를 수 있다
    expect(within(members).getByRole("button", { name: "맞아요" })).toBeInTheDocument();
    expect(within(members).getAllByRole("button", { name: "다른 사람이에요" })).toHaveLength(2);
  });

  it("'김민수, 이준호, 홍길동'은 더 누르지 않고 바로 [3명 참석 처리]로 팀원 2명 + 게스트 1명", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [] } });
    const user = setup({ players: [player("p1", "김민수"), player("p2", "이준호")] });
    await user.click(screen.getByRole("button", { name: "투표 명단 붙여넣기" }));
    const sheet = screen.getByRole("dialog", { name: "투표 명단 붙여넣기" });
    await user.type(within(sheet).getByLabelText("붙여넣기"), "김민수, 이준호, 홍길동");
    await user.click(within(sheet).getByRole("button", { name: "이름 확인" }));
    await user.click(within(sheet).getByRole("button", { name: "3명 참석 처리" }));
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1", "p2"], ["홍길동"]);
  });
});

describe("AttendancePicker 게스트 추가 시트", () => {
  const openGuest = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "게스트 추가" }));
    return screen.getByRole("dialog", { name: "게스트 추가" });
  };

  it("이름 칸에 포커스가 가고, Enter로 추가하면 시트를 닫고 알린다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x9", playerId: null, tempName: "용병1", name: "용병1" }] } });
    const user = setup({ players: [player("p1", "김민수")] });
    const sheet = await openGuest(user);
    expect(within(sheet).getByText("이번 경기에만 오는 게스트예요")).toBeInTheDocument();
    const input = within(sheet).getByLabelText("이름");
    expect(input).toHaveFocus();
    expect(input).toHaveClass("text-base");
    await user.type(input, " 용병1 {Enter}");
    expect(addAttendees).toHaveBeenCalledWith("g1", [], ["용병1"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast).toHaveBeenCalledWith("용병1님을 게스트로 추가했어요");
    expect(within(screen.getByRole("region", { name: /^게스트/ })).getByText("용병1")).toBeInTheDocument();
    expect(summary()).toMatch(/^1명/);
  });

  it("팀원·다른 게스트와 이름이 겹치면 안내하고 [추가]를 막는다", async () => {
    const user = setup({
      players: [player("p1", "김민수")],
      attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }],
    });
    const sheet = await openGuest(user);
    const add = within(sheet).getByRole("button", { name: "추가" });
    expect(add).toBeDisabled();
    for (const name of ["김민수", "용병1"]) {
      await user.clear(within(sheet).getByLabelText("이름"));
      await user.type(within(sheet).getByLabelText("이름"), `${name}{Enter}`);
      expect(within(sheet).getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument();
      expect(add).toBeDisabled();
    }
    expect(addAttendees).not.toHaveBeenCalled();
  });

  it("서버가 이름 중복을 돌려주면 시트에 안내한다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "duplicate_name" });
    const user = setup();
    const sheet = await openGuest(user);
    await user.type(within(sheet).getByLabelText("이름"), "용병1");
    await user.click(within(sheet).getByRole("button", { name: "추가" }));
    await waitFor(() => expect(within(sheet).getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument());
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("AttendancePicker 배치", () => {
  it("요약 줄 → 버튼 두 개 → 팀원 명단 → 게스트 순서(붙여넣기 칸은 펼쳐 두지 않는다)", () => {
    setup({ players: [player("p1", "김민수")], attendees: [{ id: "a1", playerId: null, tempName: "용병1", name: "용병1" }] });
    expect(screen.queryByRole("tab")).toBeNull();
    const counts = screen.getByTestId("attend-counts");
    const paste = screen.getByRole("button", { name: "투표 명단 붙여넣기" });
    const guest = screen.getByRole("button", { name: "게스트 추가" });
    const first = screen.getByRole("checkbox", { name: /김민수/ });
    const guests = screen.getByRole("region", { name: /^게스트/ });
    const after = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(counts, paste)).toBe(true);
    expect(after(paste, guest)).toBe(true);
    expect(after(guest, first)).toBe(true);
    expect(after(first, guests)).toBe(true);
    // 버튼은 아이콘 + 글자
    expect(paste).toHaveTextContent("📋");
    expect(guest).toHaveTextContent("＋");
    // 처음에는 아무도 고르지 않는다
    expect(first).toHaveAttribute("aria-checked", "false");
  });

  it("게스트가 없으면 게스트 구역을 그리지 않는다", () => {
    setup({ players: [player("p1", "김민수")] });
    expect(screen.queryByRole("region", { name: /^게스트/ })).toBeNull();
  });
});

describe("AttendancePicker 시트는 화면이 숨겨지면 닫힌다(Activity)", () => {
  it("열어 둔 붙여넣기 시트는 다른 화면에 다녀오면 닫혀 있다", async () => {
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <AttendancePicker teamId="t1" gameId="g1" format={5} teamCount={2} players={[]} attendees={[]} drawn={false} serverRev={0} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "투표 명단 붙여넣기" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(view("hidden"));
    rerender(view("visible"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("AttendancePicker 전체 선택 · 전체 해제", () => {
  const roster = [player("p1", "김민수"), player("p2", "이준호"), player("p3", "박서진"), player("p9", "보관선수", { archived: true })];
  const guest: AttendeeRow = { id: "t1", playerId: null, tempName: "용병1", name: "용병1" };
  const counts = () => screen.getByTestId("attend-counts").textContent;
  const selectAll = () => screen.getByRole("button", { name: "전체 선택" });
  const clearAll = () => screen.getByRole("button", { name: "전체 해제" });

  it("'참석 N명 / 팀원 M명'(M은 보관 안 된 팀원)과 글자 버튼 두 개", () => {
    setup({ players: roster, attendees: [{ id: "a1", playerId: "p1", tempName: null, name: "김민수" }, guest] });
    expect(counts()).toBe("참석 2명 / 팀원 3명");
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
    await waitFor(() => expect(counts()).toBe("참석 3명 / 팀원 3명"));
    // 모두 골랐으면 [전체 선택] 비활성
    expect(selectAll()).toBeDisabled();
  });

  it("[전체 선택] 실패하면 되돌리고 안내한다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "unknown" });
    const user = setup({ players: roster });
    await user.click(selectAll());
    await waitFor(() => expect(counts()).toBe("참석 0명 / 팀원 3명"));
    expect(toast).toHaveBeenCalledWith("저장하지 못했어요. 잠시 후 다시 시도해주세요.");
  });

  it("[전체 해제]는 팀원 참석자만 한 번에 빼고 게스트는 남긴다", async () => {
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
    await waitFor(() => expect(counts()).toBe("참석 1명 / 팀원 3명"));
    // 고른 팀원이 없으면 [전체 해제] 비활성(게스트만 있어도)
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
    expect(counts()).toBe("참석 1명 / 팀원 3명");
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

describe("AttendancePicker 묶음", () => {
  const row = (id: string, name: string, bundle: number | null, guest = false): AttendeeRow =>
    guest ? { id, playerId: null, tempName: name, name, bundle } : { id, playerId: `p-${id}`, tempName: null, name, bundle };
  const members = ["김민수", "이준호", "박서진", "최유리"];
  const players = members.map((n, i) => player(`p-a${i}`, n));
  const base = (): AttendeeRow[] => [
    row("a0", "김민수", 1),
    row("a1", "이준호", null),
    row("a2", "박서진", 2),
    row("a3", "최유리", 2),
    row("g1", "홍길동", 1, true),
  ];

  it("묶인 행에 🔗번호, 목록 아래 '묶음 N · 이름, 이름'과 [풀기]", () => {
    setup({ players, attendees: base() });
    expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveTextContent("🔗1");
    expect(screen.getByRole("checkbox", { name: /이준호/ })).not.toHaveTextContent("🔗");
    expect(within(screen.getByRole("region", { name: /^게스트/ })).getByText("🔗1")).toBeInTheDocument();
    expect(screen.getByText("묶음 1 · 김민수, 홍길동")).toBeInTheDocument();
    expect(screen.getByText("묶음 2 · 박서진, 최유리")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "묶음 1 풀기" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "🔗 같은 팀으로 묶기" })).toBeEnabled();
  });

  it("[풀기]는 unbundleAttendees를 부르고 배지를 지운 뒤 알린다", async () => {
    unbundleAttendees.mockResolvedValue({ ok: true, data: undefined });
    const user = setup({ players, attendees: base() });
    await user.click(screen.getByRole("button", { name: "묶음 1 풀기" }));
    expect(unbundleAttendees).toHaveBeenCalledWith("g1", 1);
    await waitFor(() => expect(screen.queryByText("묶음 1 · 김민수, 홍길동")).toBeNull());
    expect(screen.getByRole("checkbox", { name: /김민수/ })).not.toHaveTextContent("🔗");
    expect(toast).toHaveBeenCalledWith("묶음 1을 풀었어요");
  });

  it("묶기 시트에서 고르고 제출하면 bundleAttendees 후 배지가 생기고 알린다", async () => {
    bundleAttendees.mockResolvedValue({ ok: true, data: { bundleNo: 3 } });
    const user = setup({ players, attendees: [row("a0", "김민수", null), row("a1", "이준호", null), row("a2", "박서진", null), row("a3", "최유리", null)] });
    await user.click(screen.getByRole("button", { name: "🔗 같은 팀으로 묶기" }));
    const sheet = screen.getByRole("dialog", { name: "같은 팀으로 묶기" });
    await user.click(within(sheet).getByRole("checkbox", { name: /김민수/ }));
    await user.click(within(sheet).getByRole("checkbox", { name: /최유리/ }));
    await user.click(within(sheet).getByRole("button", { name: "2명 묶기" }));
    expect(bundleAttendees).toHaveBeenCalledWith("g1", ["a0", "a3"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("묶음 3 · 김민수, 최유리")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("2명을 같은 팀으로 묶었어요");
  });

  it("묶음의 한 사람을 빼면 혼자 남은 사람의 배지도 사라진다", async () => {
    removeAttendee.mockResolvedValue({ ok: true, data: undefined });
    const user = setup({ players, attendees: base() });
    await user.click(screen.getByRole("checkbox", { name: /박서진/ }));
    await waitFor(() => expect(screen.queryByText(/^묶음 2/)).toBeNull());
    expect(screen.getByRole("checkbox", { name: /최유리/ })).not.toHaveTextContent("🔗");
  });

  it("추첨 뒤에는 묶기·풀기가 비활성", () => {
    setup({ players, attendees: base(), drawn: true });
    expect(screen.getByText("🔗 같은 팀으로 묶기").closest("button")).toBeDisabled();
    expect(screen.getByRole("button", { name: "묶음 1 풀기" })).toBeDisabled();
  });

  it("묶음 때문에 고르게 나눌 수 없으면 경고하고 [팀 추첨하기]가 비활성", () => {
    // 3팀 · 6명에 3명 묶음 → 한 팀 최대 2명
    setup({
      teamCount: 3,
      players,
      attendees: [row("a0", "김민수", 1), row("a1", "이준호", 1), row("a2", "박서진", 1), row("a3", "최유리", null), row("g1", "홍길동", null, true), row("g2", "용병", null, true)],
    });
    expect(screen.getByText("묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "팀 추첨하기" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "팀 추첨하기" })).toBeNull();
  });
});

describe("AttendancePicker 묶음 경합·판정", () => {
  const row = (id: string, name: string, bundle: number | null, guest = false): AttendeeRow =>
    guest ? { id, playerId: null, tempName: name, name, bundle } : { id, playerId: `p-${id}`, tempName: null, name, bundle };
  const players = ["김민수", "이준호", "박서진", "최유리"].map((n, i) => player(`p-a${i}`, n));
  it("묶지 않은 사람을 빼서 묶음이 너무 커지면 경고하고 [팀 추첨하기]가 비활성", async () => {
    removeAttendee.mockResolvedValue({ ok: true, data: undefined });
    // 2팀 · 6명에 3명 묶음은 가능(최대 3명) → 1명 빼서 5명이면 최대 3명이라 여전히 가능, 2명 빼면 4명 → 최대 2명
    const user = setup({
      players,
      attendees: [row("a0", "김민수", 1), row("a1", "이준호", 1), row("a2", "박서진", 1), row("a3", "최유리", null), row("g1", "홍길동", null, true), row("g2", "용병", null, true)],
    });
    expect(screen.getByRole("link", { name: "팀 추첨하기" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "홍길동 빼기" }));
    await user.click(screen.getByRole("button", { name: "용병 빼기" }));
    expect(await screen.findByText("묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "팀 추첨하기" })).toBeDisabled();
  });

  it("기존 묶음에 합치면 합쳐진 인원으로 알린다", async () => {
    bundleAttendees.mockResolvedValue({ ok: true, data: { bundleNo: 3 } });
    const user = setup({
      players,
      attendees: [row("a0", "김민수", 1), row("a1", "이준호", 1), row("a2", "박서진", null), row("a3", "최유리", null), row("g1", "홍길동", null, true), row("g2", "용병", null, true)],
    });
    await user.click(screen.getByRole("button", { name: "🔗 같은 팀으로 묶기" }));
    const sheet = screen.getByRole("dialog", { name: "같은 팀으로 묶기" });
    await user.click(within(sheet).getByRole("checkbox", { name: /김민수/ }));
    await user.click(within(sheet).getByRole("checkbox", { name: /박서진/ }));
    await user.click(within(sheet).getByRole("button", { name: "2명 묶기" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("3명을 같은 팀으로 묶었어요"));
    expect(screen.getByText("묶음 3 · 김민수, 박서진, 이준호")).toBeInTheDocument();
  });

  it("묶는 동안 끝난 참석자 추가 결과를 덮어쓰지 않는다(임시 행이 남지 않는다)", async () => {
    let resolveBundle: (v: unknown) => void = () => {};
    bundleAttendees.mockReturnValue(new Promise((r) => (resolveBundle = r)));
    let resolveAdd: (v: unknown) => void = () => {};
    addAttendees.mockReturnValue(new Promise((r) => (resolveAdd = r)));
    const extra = player("p-x", "정하늘");
    const user = setup({
      players: [...players, extra],
      attendees: [row("a0", "김민수", null), row("a1", "이준호", null), row("a2", "박서진", null), row("a3", "최유리", null)],
    });
    await user.click(screen.getByRole("button", { name: "🔗 같은 팀으로 묶기" }));
    const sheet = screen.getByRole("dialog", { name: "같은 팀으로 묶기" });
    await user.click(within(sheet).getByRole("checkbox", { name: /김민수/ }));
    await user.click(within(sheet).getByRole("checkbox", { name: /이준호/ }));
    await user.click(within(sheet).getByRole("button", { name: "2명 묶기" }));
    // 묶기 응답 전에 다른 참석자 추가가 끝난다(시트 밖 상태 변화를 흉내: 체크박스는 시트 뒤라 직접 클릭)
    screen.getByRole("checkbox", { name: /정하늘/, hidden: true }).click();
    resolveAdd({ ok: true, data: { added: [{ id: "a9", playerId: "p-x", tempName: null, name: "정하늘", bundle: null }] } });
    await waitFor(() => expect(summary()).toMatch(/^5명/));
    resolveBundle({ ok: true, data: { bundleNo: 1 } });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(summary()).toMatch(/^5명/);
    expect(screen.getByRole("checkbox", { name: /정하늘/ })).toHaveAttribute("aria-checked", "true");
    expect(toast).toHaveBeenCalledWith("2명을 같은 팀으로 묶었어요");
    // 임시 행이 남았다면 빼기가 pending: id로 removeAttendee를 부른다
    removeAttendee.mockResolvedValue({ ok: true, data: undefined });
    await user.click(screen.getByRole("checkbox", { name: /정하늘/ }));
    expect(removeAttendee).toHaveBeenCalledWith("a9");
  });
});

describe("AttendancePicker 게스트 '같이 온 사람'", () => {
  const players = [player("p1", "김민수"), player("p2", "이준호")];
  const attendees: AttendeeRow[] = [
    { id: "a1", playerId: "p1", tempName: null, name: "김민수", bundle: null },
    { id: "a2", playerId: "p2", tempName: null, name: "이준호", bundle: null },
  ];
  const openGuest = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "게스트 추가" }));
    return screen.getByRole("dialog", { name: "게스트 추가" });
  };

  it("'같이 온 사람 (선택)'은 기본 '없음'이고, 없음이면 묶지 않는다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x9", playerId: null, tempName: "홍길동", name: "홍길동", bundle: null }] } });
    const user = setup({ players, attendees });
    const sheet = await openGuest(user);
    const select = within(sheet).getByLabelText("같이 온 사람 (선택)");
    expect(select).toHaveDisplayValue("없음");
    expect(select).toHaveClass("text-base");
    await user.type(within(sheet).getByLabelText("이름"), "홍길동{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bundleAttendees).not.toHaveBeenCalled();
  });

  it("고르면 게스트를 추가한 뒤 그 사람과 묶는다", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x9", playerId: null, tempName: "홍길동", name: "홍길동", bundle: null }] } });
    bundleAttendees.mockResolvedValue({ ok: true, data: { bundleNo: 1 } });
    const user = setup({ players, attendees });
    const sheet = await openGuest(user);
    await user.selectOptions(within(sheet).getByLabelText("같이 온 사람 (선택)"), "김민수");
    await user.type(within(sheet).getByLabelText("이름"), "홍길동{Enter}");
    await waitFor(() => expect(bundleAttendees).toHaveBeenCalledWith("g1", ["x9", "a1"]));
    await waitFor(() => expect(screen.getByText("묶음 1 · 김민수, 홍길동")).toBeInTheDocument());
  });

  it("묶으면 고르게 나눌 수 없으면 게스트는 남기고 안내를 토스트로", async () => {
    addAttendees.mockResolvedValue({ ok: true, data: { added: [{ id: "x9", playerId: null, tempName: "홍길동", name: "홍길동", bundle: null }] } });
    bundleAttendees.mockResolvedValue({ ok: false, reason: "bundles_unbalanced", why: "too_big", maxTeam: 2, teamCount: 2 });
    const user = setup({ players, attendees });
    const sheet = await openGuest(user);
    await user.selectOptions(within(sheet).getByLabelText("같이 온 사람 (선택)"), "김민수");
    await user.type(within(sheet).getByLabelText("이름"), "홍길동{Enter}");
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("홍길동님을 게스트로 추가했어요 · 이렇게 묶으면 2팀을 고르게 나눌 수 없어요 · 한 팀은 최대 2명이에요"),
    );
    expect(within(screen.getByRole("region", { name: /^게스트/ })).getByText("홍길동")).toBeInTheDocument();
    expect(screen.queryByText(/^묶음 1/)).toBeNull();
  });
});

// 다음 경기 만들기(§9.9): 지난 경기 참석자를 미리 골라 두고(저장하지 않음) 한 번에 확정한다
describe("AttendancePicker 미리 고름", () => {
  const players = [player("p1", "김민수"), player("p2", "이준호"), player("p3", "홍길동"), player("p4", "박지성")];
  const row = (name: string) => screen.getByRole("checkbox", { name: new RegExp(name) });

  it("suggested players appear checked but unsaved", () => {
    setup({ players, suggested: ["p1", "p2", "p3"] });
    expect(screen.getByText("지난 경기 참석자를 미리 골라 뒀어요 · 확인해 주세요")).toBeInTheDocument();
    expect(row("김민수")).toHaveAttribute("aria-checked", "true");
    expect(row("박지성")).toHaveAttribute("aria-checked", "false");
    expect(within(row("김민수")).getByText("미리 고름")).toBeInTheDocument();
    expect(within(row("박지성")).queryByText("미리 고름")).toBeNull();
    expect(screen.getByRole("button", { name: "3명 참석 확정" })).toBeInTheDocument();
    expect(addAttendees).not.toHaveBeenCalled();
    // 저장 전이라 인원에 세지 않는다
    expect(summary()).toBe("0명");
  });

  it("tapping suggested only unchecks locally", async () => {
    const user = setup({ players, suggested: ["p1", "p2", "p3"] });
    await user.click(row("이준호"));
    expect(row("이준호")).toHaveAttribute("aria-checked", "false");
    expect(within(row("이준호")).queryByText("미리 고름")).toBeNull();
    expect(screen.getByRole("button", { name: "2명 참석 확정" })).toBeInTheDocument();
    expect(addAttendees).not.toHaveBeenCalled();
    expect(removeAttendee).not.toHaveBeenCalled();
  });

  it("confirm saves all suggested once", async () => {
    addAttendees.mockResolvedValue({
      ok: true,
      data: {
        added: [
          { id: "a1", playerId: "p1", tempName: null, name: "김민수" },
          { id: "a3", playerId: "p3", tempName: null, name: "홍길동" },
        ],
      },
    });
    const user = setup({ players, suggested: ["p1", "p2", "p3"] });
    await user.click(row("이준호"));
    await user.click(screen.getByRole("button", { name: "2명 참석 확정" }));
    expect(addAttendees).toHaveBeenCalledTimes(1);
    expect(addAttendees).toHaveBeenCalledWith("g1", ["p1", "p3"], []);
    await waitFor(() => expect(summary()).toMatch(/^2명/));
    expect(screen.queryByText("미리 고름")).toBeNull();
    expect(screen.queryByText("지난 경기 참석자를 미리 골라 뒀어요 · 확인해 주세요")).toBeNull();
    expect(row("김민수")).toHaveAttribute("aria-checked", "true");
  });

  it("확정에 실패하면 미리 고름이 그대로 남는다", async () => {
    addAttendees.mockResolvedValue({ ok: false, reason: "unknown" });
    const user = setup({ players, suggested: ["p1", "p2"] });
    await user.click(screen.getByRole("button", { name: "2명 참석 확정" }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "2명 참석 확정" })).toBeInTheDocument();
    expect(within(row("김민수")).getByText("미리 고름")).toBeInTheDocument();
  });

  it("미리 고르는 중에 안 고른 팀원을 누르면 저장하지 않고 미리 고름에 더한다", async () => {
    const user = setup({ players, suggested: ["p1"] });
    await user.click(row("박지성"));
    expect(addAttendees).not.toHaveBeenCalled();
    expect(row("박지성")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "2명 참석 확정" })).toBeInTheDocument();
  });

  it("서버 리비전이 바뀌면 미리 고름을 버린다", () => {
    const props = { teamId: "t1", gameId: "g1", format: 5, teamCount: 2, players, attendees: [], drawn: false, suggested: ["p1"] };
    const { rerender } = render(<AttendancePicker {...props} serverRev={0} />);
    expect(screen.getByText("미리 고름")).toBeInTheDocument();
    rerender(<AttendancePicker {...props} serverRev={1} />);
    expect(screen.queryByText("미리 고름")).toBeNull();
    expect(row("김민수")).toHaveAttribute("aria-checked", "false");
  });

  it("이미 참석자가 있으면 미리 고르지 않는다", () => {
    setup({ players, attendees: [{ id: "a4", playerId: "p4", tempName: null, name: "박지성" }], suggested: ["p1"] });
    expect(screen.queryByText("미리 고름")).toBeNull();
    expect(row("김민수")).toHaveAttribute("aria-checked", "false");
  });
});
