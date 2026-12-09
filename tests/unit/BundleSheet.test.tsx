import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BundleSheet, type BundlePerson } from "@/components/game/BundleSheet";

const person = (id: string, name: string, bundle: number | null = null, guest = false): BundlePerson => ({ id, name, bundle, guest });

function setup(people: BundlePerson[], onSubmit = vi.fn().mockResolvedValue(null), teamCount: 2 | 3 = 2) {
  render(<BundleSheet people={people} teamCount={teamCount} onClose={vi.fn()} onSubmit={onSubmit} />);
  return { user: userEvent.setup(), onSubmit };
}

const six = [
  person("a", "김민수", 1),
  person("b", "홍길동", 1, true),
  person("c", "박서진", 2),
  person("d", "최유리", 2),
  person("e", "이준호"),
  person("f", "정하늘"),
];

describe("BundleSheet", () => {
  it("제목은 '같은 팀으로 묶기', 2명 미만이면 제출 비활성", async () => {
    const { user, onSubmit } = setup(six);
    expect(screen.getByRole("dialog", { name: "같은 팀으로 묶기" })).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    const submit = screen.getByRole("button", { name: "1명 묶기" });
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("2명 고르면 '{N}명 묶기'가 활성이고 누르면 고른 id로 제출", async () => {
    const people = [person("a", "김민수"), person("b", "이준호"), person("c", "박서진"), person("d", "최유리")];
    const { user, onSubmit } = setup(people);
    await user.click(screen.getByRole("checkbox", { name: /김민수/ }));
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    const submit = screen.getByRole("button", { name: "2명 묶기" });
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledWith(["a", "b"]);
  });

  it("이미 묶인 사람은 🔗번호가 보이고, 고르면 '묶음 1에 합쳐져요'", async () => {
    const { user } = setup(six);
    expect(screen.getByRole("checkbox", { name: /김민수/ })).toHaveTextContent("🔗1");
    await user.click(screen.getByRole("checkbox", { name: /김민수/ }));
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    expect(screen.getByText("묶음 1에 합쳐져요")).toBeInTheDocument();
  });

  it("여러 묶음을 고르면 '묶음 1·2에 합쳐져요'", async () => {
    // 8명 2팀: 묶음 1(2명)+묶음 2(2명)를 합쳐 4명이어도 나눌 수 있다
    const { user } = setup([...six, person("g", "강도윤"), person("h", "윤서아")]);
    await user.click(screen.getByRole("checkbox", { name: /최유리/ }));
    await user.click(screen.getByRole("checkbox", { name: /김민수/ }));
    expect(screen.getByText("묶음 1·2에 합쳐져요")).toBeInTheDocument();
  });

  it("고르게 나눌 수 없는 조합이면 제목·이유를 보여주고 제출하지 않는다", async () => {
    const { user, onSubmit } = setup(six);
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    await user.click(screen.getByRole("checkbox", { name: /정하늘/ }));
    expect(screen.getByText("이렇게 묶으면 2팀을 고르게 나눌 수 없어요")).toBeInTheDocument();
    expect(screen.getByText("묶음 크기 때문에 인원이 한쪽으로 쏠려요")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "2명 묶기" });
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("한 묶음이 너무 크면 '한 팀은 최대 {M}명이에요'", async () => {
    const people = ["가", "나", "다", "라", "마", "바"].map((n, i) => person(`p${i}`, n));
    const { user } = setup(people, undefined, 3);
    for (const n of ["가", "나", "다"]) await user.click(screen.getByRole("checkbox", { name: new RegExp(n) }));
    expect(screen.getByText("이렇게 묶으면 3팀을 고르게 나눌 수 없어요")).toBeInTheDocument();
    expect(screen.getByText("한 팀은 최대 2명이에요")).toBeInTheDocument();
  });

  it("제출 실패 문구는 시트 안에 보여준다", async () => {
    const people = [person("a", "김민수"), person("b", "이준호"), person("c", "박서진"), person("d", "최유리")];
    const { user } = setup(people, vi.fn().mockResolvedValue("저장하지 못했어요. 잠시 후 다시 시도해주세요."));
    await user.click(screen.getByRole("checkbox", { name: /김민수/ }));
    await user.click(screen.getByRole("checkbox", { name: /이준호/ }));
    await user.click(screen.getByRole("button", { name: "2명 묶기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("저장하지 못했어요");
  });
});
