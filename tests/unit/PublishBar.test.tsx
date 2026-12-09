import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PublishBar } from "@/components/game/PublishBar";

describe("PublishBar", () => {
  it("첫 게시 전에는 N과 상관없이 안내 문구와 [게시하기]", async () => {
    const onPublish = vi.fn();
    render(<PublishBar draftRev={7} publishedRev={0} everPublished={false} onPublish={onPublish} onShare={() => {}} />);
    expect(screen.getByText("라인업을 다 짰으면 게시하세요")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "게시하기" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("게시 뒤 바뀐 게 있으면 '게시 안 된 변경 N개'", () => {
    render(<PublishBar draftRev={5} publishedRev={3} everPublished onPublish={() => {}} onShare={() => {}} />);
    expect(screen.getByText(/게시 안 된 변경/)).toHaveTextContent("게시 안 된 변경 2개");
    expect(screen.getByRole("button", { name: "게시하기" })).toBeEnabled();
  });

  it("게시 중에는 [게시하기]가 비활성", () => {
    render(<PublishBar draftRev={5} publishedRev={3} everPublished publishing onPublish={() => {}} onShare={() => {}} />);
    expect(screen.getByRole("button", { name: "게시하기" })).toBeDisabled();
  });

  it("최신이면 [공유]를 누르면 onShare", async () => {
    const onShare = vi.fn();
    render(<PublishBar draftRev={5} publishedRev={5} everPublished onPublish={() => {}} onShare={onShare} />);
    expect(screen.getByText("✓ 최신 라인업이 게시됐어요")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "공유" }));
    expect(onShare).toHaveBeenCalledTimes(1);
  });
});
