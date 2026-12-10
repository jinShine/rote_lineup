import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DRAFT_KEY, drawDraft, newDraft, readRoster, withRoster, type Draft } from "@/lib/try/draft";

const importDraft = vi.fn();
vi.mock("@/features/try/actions", () => ({ importDraft: (...a: unknown[]) => importDraft(...a) }));

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { TryPublish } from "@/components/try/TryPublish";

const TEN = "김민수, 이준호, 박지훈, 최성민, 정우진, 한도윤, 오세훈, 강태현, 윤재석, 임현우";
const TEAM = "11111111-1111-4111-8111-111111111111";
const GAME = "22222222-2222-4222-8222-222222222222";

function lineupDraft(): Draft {
  const base = newDraft();
  const check = readRoster(TEN, base.setup.teamCount);
  if (!check.ok) throw new Error(check.message);
  return { ...drawDraft(withRoster(base, TEN, check.players), () => 0.3), step: "lineup" };
}

const seed = (d: Draft) => window.localStorage.setItem(DRAFT_KEY, JSON.stringify(d));

describe("TryPublish", () => {
  beforeEach(() => {
    window.localStorage.clear();
    importDraft.mockReset();
    replace.mockReset();
  });
  afterEach(() => window.localStorage.clear());

  it("no draft shows 짜 둔 라인업이 없어요 with 새로 짜보기 link to /try", () => {
    render(<TryPublish />);
    expect(screen.getByText("짜 둔 라인업이 없어요")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "새로 짜보기" })).toHaveAttribute("href", "/try");
  });

  it("draft without a lineup counts as no draft", () => {
    seed(newDraft());
    render(<TryPublish />);
    expect(screen.getByText("짜 둔 라인업이 없어요")).toBeInTheDocument();
  });

  it("shows the summary line and an empty team name field", () => {
    const d = lineupDraft();
    seed(d);
    render(<TryPublish />);
    expect(screen.getByRole("heading", { name: "모임 만들기" })).toBeInTheDocument();
    expect(screen.getByText(`10명 · 2팀 · ${d.matches.length}쿼터`)).toBeInTheDocument();
    expect(screen.getByLabelText("모임 이름")).toHaveValue("");
    expect(screen.getByLabelText("모임 이름")).toHaveAttribute("maxLength", "30");
  });

  it("empty team name shows 모임 이름을 입력해주세요.", async () => {
    seed(lineupDraft());
    render(<TryPublish />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("모임 이름"), "   ");
    await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
    expect(screen.getByRole("alert")).toHaveTextContent("모임 이름을 입력해주세요.");
    expect(importDraft).not.toHaveBeenCalled();
  });

  it("TryPublish disables submit while pending", async () => {
    let resolve!: (v: unknown) => void;
    importDraft.mockReturnValue(new Promise((r) => (resolve = r)));
    seed(lineupDraft());
    render(<TryPublish />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("모임 이름"), "FC 수요일");
    const button = screen.getByRole("button", { name: "모임 만들고 게시하기" });
    await user.click(button);
    await user.click(button);
    expect(button).toBeDisabled();
    expect(importDraft).toHaveBeenCalledTimes(1);
    resolve({ ok: false, reason: "failed" });
    await vi.waitFor(() => expect(button).not.toBeDisabled());
  });

  it("TryPublish sends the same importId on retry after a thrown action", async () => {
    importDraft.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ ok: true, data: { teamId: TEAM, gameId: GAME } });
    seed(lineupDraft());
    render(<TryPublish />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("모임 이름"), "FC 수요일");
    await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    // 보내기 전에 초안에 저장해 둔다(새로고침 뒤 다시 눌러도 같은 id)
    const first = (importDraft.mock.calls[0][1] as { importId?: string }).importId;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(window.localStorage.getItem(DRAFT_KEY)!).importId).toBe(first);
    await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalled());
    expect(importDraft).toHaveBeenCalledTimes(2);
    expect((importDraft.mock.calls[1][1] as { importId?: string }).importId).toBe(first);
  });

  it("TryPublish still sends an importId when crypto.randomUUID is unavailable", async () => {
    // http(사설망 dev)·오래된 인앱 브라우저에는 randomUUID가 없다
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      importDraft.mockResolvedValueOnce({ ok: true, data: { teamId: TEAM, gameId: GAME } });
      seed(lineupDraft());
      render(<TryPublish />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("모임 이름"), "FC 수요일");
      await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
      await vi.waitFor(() => expect(replace).toHaveBeenCalled());
      expect((importDraft.mock.calls[0][1] as { importId?: string }).importId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: original, configurable: true });
    }
  });

  it("success clears draft and replaces to lineup?from=try", async () => {
    importDraft.mockResolvedValue({ ok: true, data: { teamId: TEAM, gameId: GAME } });
    const d = lineupDraft();
    seed(d);
    render(<TryPublish />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("모임 이름"), " FC 수요일 ");
    await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(`/t/${TEAM}/g/${GAME}/lineup?from=try`));
    expect(importDraft).toHaveBeenCalledWith(" FC 수요일 ", expect.objectContaining({ v: 1, players: d.players }));
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("name_taken shows its copy and keeps draft", async () => {
    importDraft.mockResolvedValue({ ok: false, reason: "name_taken" });
    seed(lineupDraft());
    render(<TryPublish />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("모임 이름"), "FC 수요일");
    await user.click(screen.getByRole("button", { name: "모임 만들고 게시하기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요");
    expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });
});
