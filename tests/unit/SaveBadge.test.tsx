import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SaveBadge } from "@/components/game/SaveBadge";

describe("SaveBadge", () => {
  it("상태마다 글자로 알린다: 저장 중… / 저장됨 / 재시도 · 실패 n건 / 오프라인 · n건 대기", () => {
    const { rerender } = render(<SaveBadge state="saving" />);
    expect(screen.getByRole("status")).toHaveTextContent("저장 중…");
    rerender(<SaveBadge state="saved" />);
    expect(screen.getByRole("status")).toHaveTextContent("저장됨");
    rerender(<SaveBadge state="error" count={2} />);
    expect(screen.getByRole("status")).toHaveTextContent("재시도 · 실패 2건");
    rerender(<SaveBadge state="offline" count={3} />);
    expect(screen.getByRole("status")).toHaveTextContent("오프라인 · 3건 대기");
  });

  it("오류 상태도 같은 live region 안에서 바뀐다(스크린리더가 안내한다)", () => {
    const { rerender } = render(<SaveBadge state="saved" />);
    const region = screen.getByRole("status");
    rerender(<SaveBadge state="error" count={1} />);
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toContainElement(screen.getByRole("button", { name: "재시도 · 실패 1건" }));
  });

  it("[재시도]를 누르면 바로 다시 보낸다. 오프라인일 때는 누를 수 없다", async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<SaveBadge state="error" count={1} onRetry={onRetry} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "재시도 · 실패 1건" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<SaveBadge state="offline" count={1} onRetry={onRetry} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
