import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import { KakaoButton } from "@/components/auth/KakaoButton";

const signInWithOAuth = vi.fn();
vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({ auth: { signInWithOAuth: (...a: unknown[]) => signInWithOAuth(...a) } }),
}));

const setup = (next = "/auth/after-login") =>
  render(
    <ToastProvider>
      <KakaoButton next={next} />
    </ToastProvider>,
  );

const TOAST = "카카오 로그인을 시작하지 못했어요. 다시 시도해주세요";

describe("KakaoButton", () => {
  // 중괄호 필수: beforeEach가 함수를 돌려주면 vitest가 정리 함수로 호출한다
  beforeEach(() => {
    signInWithOAuth.mockReset();
  });

  it("shows 카카오로 이동 중… and disables while redirecting", async () => {
    // 성공하면 브라우저가 카카오로 떠나므로 대기 상태가 유지된다
    signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "카카오로 시작하기" }));
    const btn = screen.getByRole("button", { name: "카카오로 이동 중…" });
    expect(btn).toBeDisabled();
  });

  it("restores label and toasts when signInWithOAuth returns error", async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: new Error("boom") });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "카카오로 시작하기" }));
    expect(await screen.findByText(TOAST)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "카카오로 시작하기" })).toBeEnabled();
  });

  it("restores when signInWithOAuth throws", async () => {
    signInWithOAuth.mockRejectedValue(new Error("network"));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "카카오로 시작하기" }));
    expect(await screen.findByText(TOAST)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "카카오로 시작하기" })).toBeEnabled();
  });

  it("pageshow persisted clears pending", async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "카카오로 시작하기" }));
    expect(screen.getByRole("button", { name: "카카오로 이동 중…" })).toBeDisabled();
    // bfcache 복원이 아닌 pageshow는 무시한다
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    });
    expect(screen.getByRole("button", { name: "카카오로 이동 중…" })).toBeDisabled();
    // 뒤로가기로 bfcache에서 돌아오면 다시 누를 수 있다
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });
    expect(screen.getByRole("button", { name: "카카오로 시작하기" })).toBeEnabled();
  });

  it("redirectTo carries encoded next", async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    setup("/try/publish");
    await userEvent.click(screen.getByRole("button", { name: "카카오로 시작하기" }));
    const arg = signInWithOAuth.mock.calls[0][0] as { provider: string; options: { redirectTo: string } };
    expect(arg.provider).toBe("kakao");
    expect(arg.options.redirectTo).toBe(`${window.location.origin}/auth/callback?next=%2Ftry%2Fpublish`);
  });
});
