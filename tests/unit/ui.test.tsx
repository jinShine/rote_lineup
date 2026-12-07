import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TeamBadge } from "@/components/ui/TeamBadge";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Avatar } from "@/components/ui/Avatar";
import { Field } from "@/components/ui/Field";
import { Header } from "@/components/ui/Header";
import { ToastProvider, useToast } from "@/components/ui/Toast";

describe("TeamBadge", () => {
  it("팀 색 배경과 글자를 함께 표시", () => {
    render(<TeamBadge label="B" />);
    const el = screen.getByLabelText("B팀");
    expect(el).toHaveTextContent("B");
    expect(el).toHaveStyle({ backgroundColor: "#4cc3ff" });
  });
});

describe("Sheet", () => {
  it("open=false면 dialog 없음", () => {
    render(<Sheet open={false} onClose={() => {}} title="제목">내용</Sheet>);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("open=true면 dialog와 title 표시, 배경 클릭 시 onClose", () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="제목">내용</Sheet>);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("제목")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sheet-dim"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("시트 내부 클릭은 닫지 않음", () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="제목">내용</Sheet>);
    fireEvent.click(screen.getByText("내용"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Toast", () => {
  it("useToast로 메시지를 띄우고 자동으로 사라짐", () => {
    vi.useFakeTimers();
    function Trigger() {
      const toast = useToast();
      return <button onClick={() => toast("저장했어요")}>go</button>;
    }
    render(<ToastProvider><Trigger /></ToastProvider>);
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByRole("status")).toHaveTextContent("저장했어요");
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByText("저장했어요")).toBeNull();
    vi.useRealTimers();
  });
});

describe("기본 컴포넌트", () => {
  it("Button 변형과 클릭", () => {
    const onClick = vi.fn();
    render(<Button variant="kakao" onClick={onClick}>카카오로 시작</Button>);
    fireEvent.click(screen.getByRole("button", { name: "카카오로 시작" }));
    expect(onClick).toHaveBeenCalled();
  });
  it("Chip 텍스트", () => {
    render(<Chip tone="lime">연결됨</Chip>);
    expect(screen.getByText("연결됨")).toBeInTheDocument();
  });
  it("Avatar: src 없으면 실루엣, 있으면 img", () => {
    const { container, rerender } = render(<Avatar />);
    expect(container.querySelector("svg")).not.toBeNull();
    rerender(<Avatar src="https://x.test/a.png" />);
    expect(container.querySelector("img")).toHaveAttribute("src", "https://x.test/a.png");
  });
  it("Field는 label과 input을 연결", () => {
    render(<Field label="이름" />);
    expect(screen.getByLabelText("이름")).toBeInTheDocument();
  });
  it("Header: 제목, 뒤로가기 링크, 오른쪽 영역", () => {
    render(<Header title="모임" backHref="/groups" right={<span>저장됨</span>} />);
    expect(screen.getByText("모임")).toBeInTheDocument();
    expect(screen.getByLabelText("뒤로")).toHaveAttribute("href", "/groups");
    expect(screen.getByText("저장됨")).toBeInTheDocument();
  });
});
