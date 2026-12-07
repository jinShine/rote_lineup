import { describe, expect, it } from "vitest";
import { fitSize } from "@/features/roster/uploadPhoto";

describe("fitSize", () => {
  it("긴 변을 512px로 줄이고 비율을 유지한다", () => {
    expect(fitSize(2048, 1024)).toEqual({ width: 512, height: 256 });
    expect(fitSize(1000, 4000)).toEqual({ width: 128, height: 512 });
  });
  it("작은 이미지는 확대하지 않는다", () => {
    expect(fitSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
});
