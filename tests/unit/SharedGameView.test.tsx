import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SharedGameView } from "@/components/share/SharedGameView";
import { sharedFromRpc } from "@/lib/game/snapshot";

describe("보기 링크 상태", () => {
  it("RPC 오류는 없는 링크가 아니라 연결 오류다", () => {
    expect(sharedFromRpc({ data: null, error: { message: "fetch failed" } })).toEqual({ kind: "error" });
    expect(sharedFromRpc({ data: null, error: null })).toEqual({ kind: "not_found" });
  });

  it("연결 오류면 다시 열기 안내를 보여주고 '찾을 수 없어요'는 보여주지 않는다", () => {
    render(<SharedGameView token="t" shared={sharedFromRpc({ data: null, error: { message: "fetch failed" } })} />);
    expect(screen.getByRole("heading", { name: "잠시 연결이 어려워요" })).toBeInTheDocument();
    expect(screen.getByText("잠시 후 다시 열어주세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 열기" })).toBeInTheDocument();
    expect(screen.queryByText("링크를 찾을 수 없어요")).toBeNull();
  });

  it("없는 링크는 '링크를 찾을 수 없어요'", () => {
    render(<SharedGameView token="t" shared={{ kind: "not_found" }} />);
    expect(screen.getByRole("heading", { name: "링크를 찾을 수 없어요" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 열기" })).toBeNull();
  });
});
