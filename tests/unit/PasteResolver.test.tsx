import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PasteResolver } from "@/components/roster/PasteResolver";

const submitLabel = (n: number) => `${n}명 팀원으로 저장`;

describe("PasteResolver", () => {
  it("붙여넣기 안의 같은 이름은 두 번째 카드에 구분 이름을 요구하고, 추천을 고르면 저장할 수 있다", async () => {
    const user = userEvent.setup();
    render(
      <PasteResolver roster={[]} takenNames={new Set()} matchRoster={false} submitLabel={submitLabel} onSubmit={async () => {}} />,
    );
    await user.type(screen.getByLabelText("붙여넣기"), "김민수, 김민수, 이준호");
    await user.click(screen.getByRole("button", { name: "미리보기" }));

    expect(screen.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "모든 이름을 확인해주세요" });
    expect(submit).toBeDisabled();

    // 조작된 추천(92)은 없고, 추천 칩과 직접 입력 칩만 있다
    expect(screen.getByRole("button", { name: "김민수B" })).toBeInTheDocument();
    expect(screen.queryByText(/\(92\)/)).toBeNull();
    expect(screen.queryByRole("button", { name: /\(92\)/ })).toBeNull();
    // 직접 입력: 두 번째 카드의 이름 입력칸으로 포커스가 간다
    await user.click(screen.getByRole("button", { name: "직접 입력" }));
    expect(screen.getAllByLabelText("김민수 이름")[1]).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "김민수B" }));
    const ready = screen.getByRole("button", { name: "3명 팀원으로 저장" });
    expect(ready).toBeEnabled();
  });

  it("30자를 넘는 이름은 카드에 글로 오류를 보여주고 저장을 막는다", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {});
    const long = "가".repeat(31);
    render(
      <PasteResolver roster={[]} takenNames={new Set()} matchRoster={false} submitLabel={submitLabel} onSubmit={onSubmit} />,
    );
    await user.type(screen.getByLabelText("붙여넣기"), `${long}, 이준호`);
    await user.click(screen.getByRole("button", { name: "미리보기" }));

    expect(screen.getByText(/이름은 30자 이하로 줄여주세요/)).toBeInTheDocument();
    expect(screen.getByLabelText(`${long} 이름`)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "모든 이름을 확인해주세요" })).toBeDisabled();

    // 한 글자 지우면 저장할 수 있다
    await user.click(screen.getByLabelText(`${long} 이름`));
    await user.keyboard("{End}{Backspace}");
    expect(screen.queryByText(/이름은 30자 이하로 줄여주세요/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "2명 팀원으로 저장" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("같은 이름의 팀원이 여러 명이면 선택지와 '다른 사람이에요'를 보여준다", async () => {
    const user = userEvent.setup();
    const roster = [
      { id: "p1", displayName: "김민수B" },
      { id: "p2", displayName: "김민수(92)" },
    ];
    render(
      <PasteResolver roster={roster} takenNames={new Set(["김민수B", "김민수(92)"])} matchRoster submitLabel={submitLabel} onSubmit={async () => {}} />,
    );
    await user.type(screen.getByLabelText("붙여넣기"), "김민수");
    await user.click(screen.getByRole("button", { name: "미리보기" }));

    expect(screen.getByText("같은 이름의 팀원이 2명 있어요. 누구인가요?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "김민수B" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "김민수(92)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다른 사람이에요" })).toBeInTheDocument();
  });

  it("onSubmit이 duplicate를 돌려주면 해당 카드가 충돌 상태가 된다", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => ({ duplicate: ["이준호"] }));
    render(
      <PasteResolver roster={[]} takenNames={new Set()} matchRoster={false} submitLabel={submitLabel} onSubmit={onSubmit} />,
    );
    await user.type(screen.getByLabelText("붙여넣기"), "이준호");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    await user.click(screen.getByRole("button", { name: "1명 팀원으로 저장" }));

    await waitFor(() => expect(screen.getByText("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "모든 이름을 확인해주세요" })).toBeDisabled();
  });
});

describe("PasteResolver 모두 기존 팀원", () => {
  it("모든 항목이 '맞아요'로 연결돼도 제출할 수 있고 member 항목을 넘긴다", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {});
    const roster = [{ id: "p1", displayName: "김민수" }];
    render(
      <PasteResolver
        roster={roster}
        takenNames={new Set(["김민수"])}
        matchRoster
        submitPlacement="inline"
        submitLabel={(n) => `${n}명 참석자로 추가`}
        onSubmit={onSubmit}
      />,
    );
    await user.type(screen.getByLabelText("붙여넣기"), "김민수");
    await user.click(screen.getByRole("button", { name: "미리보기" }));
    await user.click(screen.getByRole("button", { name: "맞아요" }));
    await user.click(screen.getByRole("button", { name: "1명 참석자로 추가" }));
    expect(onSubmit).toHaveBeenCalledWith([expect.objectContaining({ choice: { kind: "member", playerId: "p1" } })]);
  });
});
