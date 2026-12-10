import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({ rpc }),
}));

import { logResultShared, logShareView, shouldLogView } from "@/lib/metrics";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
  vi.stubGlobal("localStorage", memoryStorage());
});

describe("shouldLogView", () => {
  it("같은 날이면 false, 처음이거나 다른 날이면 true", () => {
    expect(shouldLogView("2026-12-10", "2026-12-10")).toBe(false);
    expect(shouldLogView(null, "2026-12-10")).toBe(true);
    expect(shouldLogView("2026-12-09", "2026-12-10")).toBe(true);
  });
});

describe("logShareView", () => {
  it("calls rpc once per token per day", async () => {
    await logShareView("tok", "2026-12-10");
    await logShareView("tok", "2026-12-10");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("log_share_view", { p_token: "tok" });
    await logShareView("tok", "2026-12-11");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("concurrent calls send once", async () => {
    await Promise.all([logShareView("tok", "2026-12-10"), logShareView("tok", "2026-12-10")]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("does not store the day when rpc returns an error", async () => {
    rpc.mockResolvedValueOnce({ error: { message: "fail" } });
    await logShareView("tok", "2026-12-10");
    await logShareView("tok", "2026-12-10");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("resolves when rpc rejects", async () => {
    rpc.mockRejectedValue(new Error("network"));
    await expect(logShareView("tok", "2026-12-10")).resolves.toBeUndefined();
  });

  it("resolves when localStorage throws", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    await expect(logShareView("tok", "2026-12-10")).resolves.toBeUndefined();
  });
});

describe("logResultShared", () => {
  it("resolves when rpc returns error", async () => {
    rpc.mockResolvedValue({ error: { code: "P0001", message: "not_member" } });
    await expect(logResultShared("g1")).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("log_result_shared", { p_game: "g1" });
  });
});
