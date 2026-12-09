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
  it("Escape로 onClose 호출", () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="제목">내용</Sheet>);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("열리면 시트 안 첫 포커스 대상에 포커스, 닫히면 열기 전 요소로 복귀", () => {
    function Host({ open }: { open: boolean }) {
      return (
        <>
          <button>열기</button>
          <Sheet open={open} onClose={() => {}} title="제목"><input aria-label="이름" /></Sheet>
        </>
      );
    }
    const { rerender } = render(<Host open={false} />);
    screen.getByText("열기").focus();
    rerender(<Host open />);
    expect(screen.getByLabelText("이름")).toHaveFocus();
    rerender(<Host open={false} />);
    expect(screen.getByText("열기")).toHaveFocus();
  });
  it("열려 있는 동안 body 스크롤을 잠근다", () => {
    const { rerender } = render(<Sheet open onClose={() => {}} title="제목">내용</Sheet>);
    expect(document.body.style.overflow).toBe("hidden");
    rerender(<Sheet open={false} onClose={() => {}} title="제목">내용</Sheet>);
    expect(document.body.style.overflow).not.toBe("hidden");
  });
  it("시트 내부 클릭은 닫지 않음", () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="제목">내용</Sheet>);
    fireEvent.click(screen.getByText("내용"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Toast", () => {
  it("메시지가 없어도 aria-live 영역이 항상 있다", () => {
    render(<ToastProvider><span /></ToastProvider>);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toBeEmptyDOMElement();
  });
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
  it("버튼이 있는 토스트: 44px 버튼을 누르면 토스트를 닫고 동작을 부른다. 누를 시간을 더 준다", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    function Trigger() {
      const toast = useToast();
      return <button onClick={() => toast("방금 박서진님이 바꿨어요", { action: { label: "다시 적용", onClick } })}>go</button>;
    }
    render(<ToastProvider><Trigger /></ToastProvider>);
    fireEvent.click(screen.getByText("go"));
    const action = screen.getByRole("button", { name: "다시 적용" });
    expect(action.className).toContain("min-h-11");
    expect(screen.getByRole("status")).toHaveTextContent("방금 박서진님이 바꿨어요");
    // 누를 시간을 넉넉히(10초) 준다
    act(() => { vi.advanceTimersByTime(9500); });
    expect(screen.getByRole("button", { name: "다시 적용" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 적용" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("방금 박서진님이 바꿨어요")).toBeNull();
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
  it("Avatar: no-referrer, http 주소는 https로 바꿔 렌더", () => {
    const { container } = render(<Avatar src="http://x.test/a.png" />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(img).toHaveAttribute("src", "https://x.test/a.png");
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
