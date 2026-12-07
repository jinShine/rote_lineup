import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const archivePlayer = vi.fn();
vi.mock("@/features/roster/actions", () => ({
  archivePlayer: (...a: unknown[]) => archivePlayer(...a),
  clearPersonalData: vi.fn(),
  updatePlayer: vi.fn(),
  updatePrivate: vi.fn(),
}));
vi.mock("@/features/roster/uploadPhoto", () => ({ uploadPhoto: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PlayerEditSheet } from "@/components/roster/PlayerEditSheet";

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
});
