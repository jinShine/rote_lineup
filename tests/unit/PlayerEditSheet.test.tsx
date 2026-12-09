import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const archivePlayer = vi.fn();
const savePlayer = vi.fn();
vi.mock("@/features/roster/actions", () => ({
  archivePlayer: (...a: unknown[]) => archivePlayer(...a),
  clearPersonalData: vi.fn(),
  savePlayer: (...a: unknown[]) => savePlayer(...a),
}));
vi.mock("@/features/roster/uploadPhoto", () => ({ uploadPhoto: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PlayerEditSheet } from "@/components/roster/PlayerEditSheet";
import { RosterManager } from "@/components/roster/RosterManager";

const player = { id: "p1", displayName: "김민수", mainPos: null, subPos: null, photoUrl: null, memo: "", phone: "" };

describe("PlayerEditSheet", () => {
  it("서버가 forbidden을 돌려주면 '운영자만 할 수 있어요.'를 보여준다", async () => {
    archivePlayer.mockResolvedValue({ ok: false, reason: "forbidden" });
    const user = userEvent.setup();
    render(<PlayerEditSheet player={player} sport="futsal" isOwner onClose={() => {}} />);
    await user.click(screen.getByRole("button", { name: "삭제" }));
    await user.click(screen.getByRole("button", { name: "삭제" }));
    expect(await screen.findByText(/운영자만 할 수 있어요\./)).toBeInTheDocument();
  });

  it("failed는 일반 오류 문구를 보여준다", async () => {
    archivePlayer.mockResolvedValue({ ok: false, reason: "failed" });
    const user = userEvent.setup();
    render(<PlayerEditSheet player={player} sport="futsal" isOwner onClose={() => {}} />);
    await user.click(screen.getByRole("button", { name: "삭제" }));
    await user.click(screen.getByRole("button", { name: "삭제" }));
    expect(await screen.findByText(/저장하지 못했어요/)).toBeInTheDocument();
  });

  it("운영자의 저장은 savePlayer 한 번으로 선수 정보와 운영 정보를 함께 보낸다", async () => {
    savePlayer.mockReset().mockResolvedValue({ ok: true, data: undefined });
    const user = userEvent.setup();
    render(<PlayerEditSheet player={player} sport="futsal" isOwner onClose={() => {}} />);
    await user.type(screen.getByLabelText("운영 메모"), "총무");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(savePlayer).toHaveBeenCalledTimes(1);
    expect(savePlayer).toHaveBeenCalledWith(
      "p1",
      { displayName: "김민수", mainPos: null, subPos: null },
      { memo: "총무", phone: "" },
    );
  });

  it("멤버의 저장은 운영 정보를 보내지 않는다(null)", async () => {
    savePlayer.mockReset().mockResolvedValue({ ok: true, data: undefined });
    const user = userEvent.setup();
    render(<PlayerEditSheet player={player} sport="futsal" isOwner={false} onClose={() => {}} />);
    await user.click(within(screen.getByRole("group", { name: "주 포지션" })).getByRole("button", { name: "FW" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(savePlayer).toHaveBeenCalledTimes(1);
    expect(savePlayer).toHaveBeenCalledWith("p1", { displayName: "김민수", mainPos: "FW", subPos: null }, null);
  });

  it("같은 이름이면 구분 이름을 요구한다", async () => {
    savePlayer.mockReset().mockResolvedValue({ ok: false, reason: "duplicate" });
    const user = userEvent.setup();
    render(<PlayerEditSheet player={player} sport="futsal" isOwner={false} onClose={() => {}} />);
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/이미 같은 이름이 있어요/)).toBeInTheDocument();
  });
});

describe("RosterManager", () => {
  it("저장 중에는 목록 행 버튼을 비활성화한다", async () => {
    // 끝나지 않는 저장
    savePlayer.mockReset().mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(
      <RosterManager
        players={[player, { ...player, id: "p2", displayName: "이준호" }]}
        sport="futsal"
        isOwner={false}
      />,
    );
    await user.click(screen.getByRole("button", { name: /김민수/ }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(screen.getByRole("button", { name: /이준호/, hidden: true })).toBeDisabled();
  });
});
