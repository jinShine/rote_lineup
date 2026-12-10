import type { SupabaseClient } from "@supabase/supabase-js";

// 게시 즉시 반영(스펙 §9.7). 보기 링크는 공개 broadcast 채널 game:{share_token}에서 "게시됨" 신호만 받는다.
// 신호에는 게시 리비전만 담는다(이름·내용 없음). 내용은 받는 쪽이 get_shared_game으로 다시 읽는다.
// 토큰을 아는 사람은 가짜 신호를 보낼 수 있지만, 그래도 진짜 게시본을 다시 읽을 뿐이다
export const PUBLISHED_EVENT = "published";
export const gameChannelName = (shareToken: string) => `game:${shareToken}`;

// 신호에서 리비전을 꺼낸다. 모양이 틀리면 null
export function parsePublishedSignal(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  const rev = (payload as { rev?: unknown }).rev;
  return typeof rev === "number" && Number.isFinite(rev) ? rev : null;
}

// 서버(게시 action)에서 보낸다. REST로 보내 구독 없이 끝난다. 실패는 호출한 쪽이 로그만 남긴다
export async function broadcastPublished(client: SupabaseClient, shareToken: string, rev: number): Promise<void> {
  const channel = client.channel(gameChannelName(shareToken));
  try {
    await channel.httpSend(PUBLISHED_EVENT, { rev }, { timeout: 3000 });
  } finally {
    await client.removeChannel(channel);
  }
}

type Handlers = {
  onSignal: (rev: number) => void;
  // 구독이 (다시) 연결될 때마다. 끊긴 동안 놓친 게시를 따라잡는 데 쓴다
  onSubscribed: () => void;
};

// 보기 화면에서 구독한다. 돌려준 함수로 구독을 끊는다
export function subscribePublished(client: SupabaseClient, shareToken: string, { onSignal, onSubscribed }: Handlers): () => void {
  const channel = client
    .channel(gameChannelName(shareToken))
    .on("broadcast", { event: PUBLISHED_EVENT }, (msg: { payload?: unknown }) => {
      const rev = parsePublishedSignal(msg.payload);
      if (rev !== null) onSignal(rev);
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onSubscribed();
    });
  return () => {
    void client.removeChannel(channel);
  };
}

// 골 기록 즉시 반영. 골은 게시 없이 보기 링크에 바로 보인다(설계: 게시를 눌러야 하면 실패).
// 같은 채널에서 "점수 바뀜" 신호만 보낸다(내용 없음). 받는 쪽이 점수를 다시 읽는다
export const SCORED_EVENT = "scored";

// 서버(골 action)에서 보낸다. 실패는 호출한 쪽이 로그만 남긴다
export async function broadcastScored(client: SupabaseClient, shareToken: string): Promise<void> {
  const channel = client.channel(gameChannelName(shareToken));
  try {
    await channel.httpSend(SCORED_EVENT, {}, { timeout: 3000 });
  } finally {
    await client.removeChannel(channel);
  }
}

type ScoredHandlers = {
  onSignal: () => void;
  // 구독이 (다시) 연결될 때마다. 끊긴 동안 놓친 골을 따라잡는 데 쓴다
  onSubscribed: () => void;
};

// 득점·보기 화면에서 구독한다. 돌려준 함수로 구독을 끊는다
export function subscribeScored(client: SupabaseClient, shareToken: string, { onSignal, onSubscribed }: ScoredHandlers): () => void {
  const channel = client
    .channel(gameChannelName(shareToken))
    .on("broadcast", { event: SCORED_EVENT }, () => onSignal())
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onSubscribed();
    });
  return () => {
    void client.removeChannel(channel);
  };
}
