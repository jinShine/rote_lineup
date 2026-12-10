import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitSize, resizeToJpeg } from "@/features/roster/uploadPhoto";

describe("fitSize", () => {
  it("긴 변을 512px로 줄이고 비율을 유지한다", () => {
    expect(fitSize(2048, 1024)).toEqual({ width: 512, height: 256 });
    expect(fitSize(1000, 4000)).toEqual({ width: 128, height: 512 });
  });
  it("작은 이미지는 확대하지 않는다", () => {
    expect(fitSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
});

describe("resizeToJpeg", () => {
  const drawImage = vi.fn();
  const createObjectURL = vi.fn(() => "blob:fake");
  const revokeObjectURL = vi.fn();
  const file = new Blob(["x"], { type: "image/png" });

  // onload/onerror를 비동기로 호출하는 가짜 Image
  function stubImage(ok: boolean, size = { width: 2048, height: 1024 }) {
    class FakeImage {
      naturalWidth = size.width;
      naturalHeight = size.height;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => (ok ? this.onload?.() : this.onerror?.()));
      }
    }
    vi.stubGlobal("Image", FakeImage);
  }

  beforeEach(() => {
    drawImage.mockReset();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["x"], { type: "image/jpeg" })));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("resizeToJpeg uses createImageBitmap with from-image orientation", async () => {
    const close = vi.fn();
    const bitmap = { width: 2048, height: 1024, close };
    const cib = vi.fn().mockResolvedValue(bitmap);
    vi.stubGlobal("createImageBitmap", cib);
    const out = await resizeToJpeg(file);
    expect(cib).toHaveBeenCalledWith(file, { imageOrientation: "from-image" });
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 512, 256);
    expect(close).toHaveBeenCalledTimes(1);
    expect(out.type).toBe("image/jpeg");
  });

  it("resizeToJpeg falls back to HTMLImageElement when createImageBitmap rejects", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("nope")));
    stubImage(true);
    await resizeToJpeg(file);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 512, 256);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake");
  });

  it("resizeToJpeg falls back when createImageBitmap is undefined", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    stubImage(true);
    await resizeToJpeg(file);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 512, 256);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("resizeToJpeg rejects decode_failed when both fail", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("nope")));
    stubImage(false);
    await expect(resizeToJpeg(file)).rejects.toThrow("decode_failed");
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("resizeToJpeg rejects decode_failed when the decoded image has no size", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 0, height: 1024, close }));
    await expect(resizeToJpeg(file)).rejects.toThrow("decode_failed");
    expect(close).toHaveBeenCalledTimes(1);

    vi.stubGlobal("createImageBitmap", undefined);
    stubImage(true, { width: 2048, height: 0 });
    await expect(resizeToJpeg(file)).rejects.toThrow("decode_failed");
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(drawImage).not.toHaveBeenCalled();
  });
});
