import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PUBLISHED_EVENT, SCORED_EVENT, subscribeGame } from "@/lib/realtime";

// 가짜 클라이언트: 같은 토픽이면 같은 채널을 돌려준다(realtime-js와 같다). 이벤트별로 리스너를 단다
function fakeClient() {
  type Ch = {
    topic: string;
    listeners: { event: string; cb: (msg: { payload?: unknown }) => void }[];
    status: ((s: string) => void)[];
    on: (type: string, filter: { event: string }, cb: (msg: { payload?: unknown }) => void) => Ch;
    subscribe: (cb: (s: string) => void) => Ch;
  };
  const channels = new Map<string, Ch>();
  const removed: Ch[] = [];
  const channel = vi.fn((topic: string) => {
    let ch = channels.get(topic);
    if (!ch) {
      const c: Ch = {
        topic,
        listeners: [],
        status: [],
        on: (_t, filter, cb) => {
          c.listeners.push({ event: filter.event, cb });
          return c;
        },
        subscribe: (cb) => {
          c.status.push(cb);
          return c;
        },
      };
      ch = c;
      channels.set(topic, ch);
    }
    return ch;
  });
  const removeChannel = vi.fn(async (ch: Ch) => {
    removed.push(ch);
    channels.delete(ch.topic);
  });
  const emit = (topic: string, event: string, payload: unknown) =>
    channels
      .get(topic)
      ?.listeners.filter((l) => l.event === event)
      .forEach((l) => l.cb({ payload }));
  return { client: { channel, removeChannel } as unknown as SupabaseClient, channel, removeChannel, channels, removed, emit };
}

describe("subscribeGame", () => {
  it("binds published and scored on one channel and one cleanup removes it", () => {
    const f = fakeClient();
    const onPublished = vi.fn();
    const onScored = vi.fn();
    const onSubscribed = vi.fn();
    const stop = subscribeGame(f.client, "tok", { onPublished, onScored, onSubscribed });

    expect(f.channel).toHaveBeenCalledTimes(1);
    const ch = f.channels.get("game:tok")!;
    expect(ch.listeners.map((l) => l.event).sort()).toEqual([PUBLISHED_EVENT, SCORED_EVENT].sort());
    expect(ch.status).toHaveLength(1);

    ch.status[0]("SUBSCRIBED");
    expect(onSubscribed).toHaveBeenCalledTimes(1);

    f.emit("game:tok", PUBLISHED_EVENT, { rev: 3 });
    f.emit("game:tok", PUBLISHED_EVENT, { rev: "x" });
    f.emit("game:tok", SCORED_EVENT, {});
    expect(onPublished.mock.calls).toEqual([[3]]);
    expect(onScored).toHaveBeenCalledTimes(1);

    stop();
    expect(f.removeChannel).toHaveBeenCalledTimes(1);
    expect(f.removed).toEqual([ch]);
  });

  it("binds only the events whose handler is given", () => {
    const f = fakeClient();
    subscribeGame(f.client, "tok", { onPublished: vi.fn(), onSubscribed: vi.fn() });
    expect(f.channels.get("game:tok")!.listeners.map((l) => l.event)).toEqual([PUBLISHED_EVENT]);
  });
});
