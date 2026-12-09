import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const setMemberRole = vi.fn();
const unbanMember = vi.fn();
vi.mock("@/features/teams/actions", () => ({
  kickMember: vi.fn(),
  regenerateInvite: vi.fn(),
  relinkMember: vi.fn(),
  setMemberRole: (...a: unknown[]) => setMemberRole(...a),
  unbanMember: (...a: unknown[]) => unbanMember(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { MemberList, type BanRow, type MemberRow } from "@/components/members/MemberList";
import { ToastProvider } from "@/components/ui/Toast";

const TEAM = "11111111-1111-4111-8111-111111111111";
const base = { playerId: null, playerName: null, avatarUrl: null, isMe: false, isCreator: false };
const members: MemberRow[] = [
  { ...base, userId: "u1", role: "owner", displayName: "만든이", isMe: false, isCreator: true },
  { ...base, userId: "u2", role: "owner", displayName: "나운영", isMe: true },
  { ...base, userId: "u3", role: "member", displayName: "멤버박" },
];
const bans: BanRow[] = [{ userId: "u9", displayName: "나간이", avatarUrl: null }];

function renderList(props: { bans?: BanRow[]; isOwner?: boolean } = {}) {
  return render(
    <ToastProvider>
      <MemberList teamId={TEAM} members={members} players={[]} isOwner={props.isOwner ?? true} bans={props.bans ?? bans} />
    </ToastProvider>,
  );
}

const row = (name: string) => screen.getAllByRole("listitem").find((li) => li.textContent?.includes(name))!;

describe("MemberList", () => {
  it("모임을 만든 사람 행에는 내보내기·권한 변경 버튼이 없다", () => {
    renderList();
    const creator = within(row("만든이"));
    expect(creator.queryByRole("button", { name: "내보내기" })).toBeNull();
    expect(creator.queryByRole("button", { name: "운영자 해제" })).toBeNull();
    expect(within(row("멤버박")).getByRole("button", { name: "내보내기" })).toBeInTheDocument();
  });

  it("RPC가 team_creator를 돌려주면 안내 문구를 보여준다", async () => {
    setMemberRole.mockResolvedValue({ ok: false, reason: "team_creator" });
    const user = userEvent.setup();
    renderList();
    await user.click(within(row("멤버박")).getByRole("button", { name: "운영자로 지정" }));
    expect(await screen.findByText("모임을 만든 사람은 내보내거나 권한을 바꿀 수 없어요.")).toBeInTheDocument();
  });

  it("내보낸 사람을 되돌리면 토스트로 알린다", async () => {
    unbanMember.mockResolvedValue({ ok: true, data: undefined });
    const user = userEvent.setup();
    renderList();
    expect(screen.getByText("내보낸 사람 1명")).toBeInTheDocument();
    await user.click(within(row("나간이")).getByRole("button", { name: "되돌리기" }));
    expect(unbanMember).toHaveBeenCalledWith(TEAM, "u9");
    expect(await screen.findByText("다시 초대 링크로 들어올 수 있어요")).toBeInTheDocument();
  });

  it("내보낸 사람이 없거나 멤버이면 목록을 숨긴다", () => {
    const { unmount } = renderList({ bans: [] });
    expect(screen.queryByText(/내보낸 사람/)).toBeNull();
    unmount();
    renderList({ isOwner: false });
    expect(screen.queryByText(/내보낸 사람/)).toBeNull();
  });
});
