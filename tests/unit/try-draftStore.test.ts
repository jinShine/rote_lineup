import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { clearDraft, claimDraftOpened, saveDraft, useDraft } from "@/lib/try/draftStore";
import { DRAFT_KEY, DRAFT_OPENED_KEY, newDraft } from "@/lib/try/draft";

beforeEach(() => window.localStorage.clear());
afterEach(() => window.localStorage.clear());

describe("draftStore", () => {
  it("useDraft returns null for corrupt stored value", () => {
    window.localStorage.setItem(DRAFT_KEY, "{");
    const { result } = renderHook(() => useDraft());
    expect(result.current).toBeNull();
  });
  it("useDraft returns null for old version", () => {
    window.localStorage.setItem(DRAFT_KEY, '{"v":2}');
    const { result } = renderHook(() => useDraft());
    expect(result.current).toBeNull();
  });
  it("saveDraft then useDraft returns same object across renders", () => {
    const { result, rerender } = renderHook(() => useDraft());
    act(() => saveDraft(newDraft()));
    const first = result.current;
    expect(first).toEqual(newDraft());
    rerender();
    expect(result.current).toBe(first);
  });
  it("claimDraftOpened true once then false", () => {
    expect(claimDraftOpened()).toBe(true);
    expect(claimDraftOpened()).toBe(false);
    expect(window.localStorage.getItem(DRAFT_OPENED_KEY)).not.toBeNull();
  });
  it("clearDraft removes key", () => {
    const { result } = renderHook(() => useDraft());
    act(() => saveDraft(newDraft()));
    expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    act(() => clearDraft());
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(result.current).toBeNull();
  });
  it("saveDraft keeps the draft in memory when localStorage throws", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { result } = renderHook(() => useDraft());
    expect(() => act(() => saveDraft(newDraft()))).not.toThrow();
    expect(result.current).toEqual(newDraft());
    spy.mockRestore();
    act(() => clearDraft());
  });
});
