import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Pitch, type PitchToken } from "@/components/game/Pitch";
import { fromTop } from "@/lib/game/placements";

const tokens: PitchToken[] = [
  { attendeeId: "a1", name: "김민수", label: "A", role: "field", pos: "GK", x: 50, d: 0.03 },
  { attendeeId: "a2", name: "이준호", label: "A", role: "field", pos: "FW", x: 30, d: 0.8 },
  { attendeeId: "a3", name: "최유리", label: "A", role: "bench", pos: null, x: 0, d: 0 },
  { attendeeId: "b1", name: "박서진", label: "B", role: "field", pos: "DF", x: 70, d: 0.4 },
  { attendeeId: "b2", name: "정하늘", label: "B", role: "bench", pos: null, x: 0, d: 0 },
];

// 경기장 크기: 200 × 400(px), 왼쪽 위 (0, 0)
const RECT = { left: 0, top: 0, width: 200, height: 400, right: 200, bottom: 400, x: 0, y: 0, toJSON: () => ({}) };

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(RECT as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

function setup(props: Partial<React.ComponentProps<typeof Pitch>> = {}) {
  const onMove = vi.fn();
  const onTap = vi.fn();
  render(
    <Pitch sport="futsal" view="all" home="A" away="B" tokens={tokens} editable onMove={onMove} onTap={onTap} {...props} />,
  );
  return { onMove, onTap };
}

const token = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

// 포인터로 끌고 놓은 뒤, 브라우저처럼 click까지 보낸다
function drag(el: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(el, { pointerId: 1, clientX: from[0], clientY: from[1], button: 0 });
  fireEvent.pointerMove(el, { pointerId: 1, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(el, { pointerId: 1, clientX: to[0], clientY: to[1] });
  fireEvent.click(el, { detail: 1 });
}

describe("Pitch", () => {
  it("5px 이하로 움직이면 탭: onTap만 불린다", () => {
    const { onMove, onTap } = setup();
    drag(token("김민수"), [100, 20], [103, 24]);
    expect(onTap).toHaveBeenCalledWith("a1");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("5px보다 크게 움직이면 onMove(x, fromTop으로 계산한 d)가 불리고 탭은 아니다", () => {
    const { onMove, onTap } = setup();
    // 원정(B)은 아래쪽 진영: y = 300/400 = 75%
    drag(token("박서진"), [140, 300], [60, 300]);
    expect(onTap).not.toHaveBeenCalled();
    expect(onMove).toHaveBeenCalledTimes(1);
    const [id, x, d] = onMove.mock.calls[0];
    expect(id).toBe("b1");
    expect(x).toBeCloseTo(30, 1);
    expect(d).toBeCloseTo(fromTop(75, "bottom"), 2);
  });

  it("홈 팀은 위쪽 진영 기준으로 d를 계산한다", () => {
    const { onMove } = setup();
    drag(token("이준호"), [60, 160], [60, 100]);
    expect(onMove.mock.calls[0][2]).toBeCloseTo(fromTop(25, "top"), 2);
  });

  it("상대 진영 깊숙이 끌면 그 팀이 갈 수 있는 깊이(d ≤ 1.05)에서 멈춘다", () => {
    const { onMove } = setup();
    // 홈(위쪽) 선수를 아래 끝까지
    drag(token("이준호"), [60, 160], [60, 390]);
    expect(onMove.mock.calls[0][2]).toBeCloseTo(1.05, 2);
  });

  it("경기장 밖으로 끌어도 안쪽으로 제한된다", () => {
    const { onMove } = setup();
    drag(token("박서진"), [140, 300], [900, 900]);
    const [, x, d] = onMove.mock.calls[0];
    expect(x).toBeLessThanOrEqual(100);
    expect(d).toBeGreaterThanOrEqual(-0.05);
  });

  it("한 팀 보기는 'single' 기준으로 d를 계산한다", () => {
    const { onMove } = setup({ view: "A" });
    drag(token("이준호"), [60, 100], [60, 200]);
    expect(onMove.mock.calls[0][2]).toBeCloseTo(fromTop(50, "single"), 2);
    // 한 팀 보기에는 다른 팀 선수가 없다
    expect(screen.queryByRole("button", { name: /^박서진/ })).toBeNull();
  });

  it("선수 원마다 팀 글자 배지와 포지션 글자가 있다", () => {
    setup();
    for (const [name, label, pos] of [
      ["김민수", "A", "GK"],
      ["이준호", "A", "FW"],
      ["박서진", "B", "DF"],
    ]) {
      const el = token(name);
      expect(within(el).getByText(label)).toBeInTheDocument();
      expect(within(el).getByText(pos)).toBeInTheDocument();
      expect(within(el).getByText(name)).toBeInTheDocument();
    }
  });

  it("벤치 선수는 경기장 아래 '벤치' 줄에 팀 배지와 함께 칩으로 나온다", () => {
    const { onTap } = setup();
    const bench = screen.getByRole("group", { name: "벤치" });
    expect(within(bench).getByText("벤치")).toBeInTheDocument();
    const chip = within(bench).getByRole("button", { name: /최유리/ });
    expect(within(chip).getByRole("img", { name: "A팀" })).toBeInTheDocument();
    expect(within(bench).getByRole("button", { name: /정하늘/ })).toBeInTheDocument();
    // 벤치 선수는 경기장 위 원으로 그리지 않는다
    expect(screen.getByTestId("pitch").textContent).not.toContain("최유리");
    fireEvent.click(chip);
    expect(onTap).toHaveBeenCalledWith("a3");
  });

  it("editable=false면 끌어도 onMove를 부르지 않는다", () => {
    const { onMove } = setup({ editable: false });
    drag(token("박서진"), [140, 300], [60, 300]);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("읽기 전용이면 경기장과 선수 원 어디에도 touch-action: none이 없고 포인터를 잡지 않는다", () => {
    const capture = vi.fn();
    HTMLElement.prototype.setPointerCapture = capture;
    setup({ editable: false });
    const pitch = screen.getByTestId("pitch");
    expect(pitch.style.touchAction).not.toBe("none");
    expect(pitch.className).not.toContain("touch-action");
    for (const el of [token("김민수"), token("박서진")]) {
      expect(el.style.touchAction).not.toBe("none");
      expect(el.className).not.toContain("touch-action");
    }
    fireEvent.pointerDown(token("김민수"), { pointerId: 1, clientX: 100, clientY: 20, button: 0 });
    expect(capture).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  });

  it("편집 가능하면 선수 원에만 touch-action: none이 있고 누르면 포인터를 잡는다", () => {
    const capture = vi.fn();
    HTMLElement.prototype.setPointerCapture = capture;
    setup();
    expect(screen.getByTestId("pitch").style.touchAction).not.toBe("none");
    expect(token("김민수").style.touchAction).toBe("none");
    expect(token("박서진").style.touchAction).toBe("none");
    fireEvent.pointerDown(token("김민수"), { pointerId: 1, clientX: 100, clientY: 20, button: 0 });
    expect(capture).toHaveBeenCalledWith(1);
    delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  });

  it("읽기 전용(editable=false, onTap 없음)이면 선수 원·벤치가 버튼이 아니고, 이름·팀 글자·포지션을 글로 읽을 수 있다", () => {
    render(<Pitch sport="futsal" view="all" home="A" away="B" tokens={tokens} editable={false} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const pitch = screen.getByTestId("pitch");
    expect(within(pitch).getByText("김민수, A팀, GK")).toBeInTheDocument();
    expect(within(pitch).getByText("박서진, B팀, DF")).toBeInTheDocument();
    const bench = screen.getByRole("group", { name: "벤치" });
    expect(within(bench).getByText("최유리, A팀, 벤치")).toBeInTheDocument();
    // 포커스를 받지 않는다
    expect(pitch.querySelectorAll("[tabindex], button")).toHaveLength(0);
  });
});

describe("Pitch 이름 줄임(빽빽한 경기장)", () => {
  // 11대11: 팀마다 필드 11명, 한 명은 긴 이름
  const eleven = (label: "A" | "B"): PitchToken[] =>
    Array.from({ length: 11 }, (_, i) => ({
      attendeeId: `${label}${i}`,
      name: i === 0 ? `황보세종대왕${label}` : `${label}선수${i}`,
      label,
      role: "field" as const,
      pos: null,
      x: 10 + i * 8,
      d: 0.5,
    }));

  it("11대11은 경기장이 380px보다 좁을 때 4글자 + '…'로 바꿔 보인다(컨테이너 쿼리). 전체 이름은 접근 이름에 남는다", () => {
    render(<Pitch sport="soccer" view="all" home="A" away="B" tokens={[...eleven("A"), ...eleven("B")]} editable onTap={() => {}} />);
    expect(screen.getByTestId("pitch")).toHaveClass("@container");
    const t = screen.getByRole("button", { name: /^황보세종대왕A, A팀/ });
    expect(within(t).getByText("황보세종대왕A")).toHaveClass("@max-[380px]:hidden");
    expect(within(t).getByText("황보세종…")).toHaveClass("hidden", "@max-[380px]:inline");
    // 4글자 이하는 그대로 한 번만
    expect(within(screen.getByRole("button", { name: /^A선수1,/ })).getByText("A선수1")).not.toHaveClass("@max-[380px]:hidden");
  });

  it("한 팀 보기라도 11대11이면 같은 기준(380px 미만)", () => {
    render(<Pitch sport="soccer" view="A" home="A" away="B" tokens={eleven("A")} editable onTap={() => {}} />);
    const t = screen.getByRole("button", { name: /^황보세종대왕A,/ });
    expect(within(t).getByText("황보세종…")).toHaveClass("hidden", "@max-[380px]:inline");
  });

  it("5대5는 360px급 휴대폰(경기장 340px 이하)에서만 줄인다: 390px 휴대폰(경기장 354px)에서는 전체 이름", () => {
    render(<Pitch sport="futsal" view="all" home="A" away="B" tokens={[{ ...tokens[1], name: "제갈공명이" }]} editable onTap={() => {}} />);
    const t = screen.getByRole("button", { name: /^제갈공명이,/ });
    expect(within(t).getByText("제갈공명이")).toHaveClass("@max-[341px]:hidden");
    expect(within(t).getByText("제갈공명…")).toHaveClass("hidden", "@max-[341px]:inline");
  });
});
