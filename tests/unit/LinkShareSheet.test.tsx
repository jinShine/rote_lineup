import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LinkShareSheet } from "@/components/share/LinkShareSheet";

const URL_ = "https://rote.test/join/abc123";

function renderSheet() {
  return render(<LinkShareSheet title="초대 링크" url={URL_} onClose={() => {}} />);
}

afterEach(() => {
  vi.restoreAllMocks();
  // 테스트마다 navigator.share / clipboard 대체를 지운다
  delete (navigator as { share?: unknown }).share;
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});

describe("LinkShareSheet", () => {
  it("전체 주소를 읽기 전용 입력칸에 선택된 상태로 보여준다", () => {
    renderSheet();
    const input = screen.getByLabelText("링크 주소") as HTMLInputElement;
    expect(input).toHaveValue(URL_);
    expect(input).toHaveAttribute("readonly");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(URL_.length);
  });

  it("복사를 누르면 클립보드에 쓰고 글로 알려준다", async () => {
    const writeText = vi.fn(async () => {});
    renderSheet();
    // userEvent.setup()이 clipboard를 바꾸므로 그 뒤에 덮어쓴다
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "복사" }));
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(screen.getByText("복사했어요. 단톡방에 붙여넣으세요.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "복사했어요" })).toBeInTheDocument();
  });

  it("클립보드가 거부되면 선택 복사(execCommand)로 대신한다", async () => {
    renderSheet();
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(new Error("NotAllowedError"))) },
      configurable: true,
    });
    const exec = vi.fn(() => true);
    (document as { execCommand: unknown }).execCommand = exec;
    await user.click(screen.getByRole("button", { name: "복사" }));
    expect(exec).toHaveBeenCalledWith("copy");
    expect(screen.getByText("복사했어요. 단톡방에 붙여넣으세요.")).toBeInTheDocument();
  });

  it("모든 복사가 막히면 길게 눌러 복사하라고 안내한다", async () => {
    renderSheet();
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    (document as { execCommand: unknown }).execCommand = vi.fn(() => false);
    await user.click(screen.getByRole("button", { name: "복사" }));
    expect(screen.getByText("복사가 막혀 있어요. 주소를 길게 눌러 복사해주세요.")).toBeInTheDocument();
  });

  it("navigator.share가 있을 때만 공유하기를 보여주고 링크를 넘긴다", async () => {
    const { unmount } = renderSheet();
    expect(screen.queryByRole("button", { name: "공유하기" })).toBeNull();
    unmount();

    const share = vi.fn(async () => {});
    (navigator as { share?: unknown }).share = share;
    renderSheet();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "공유하기" }));
    expect(share).toHaveBeenCalledWith({ title: "초대 링크", url: URL_ });
  });
});
