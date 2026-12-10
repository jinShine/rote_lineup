import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { SharedGameView } from "@/components/share/SharedGameView";
import { sharedMetadata } from "@/lib/game/shareMeta";
import { parseSharedGoals } from "@/lib/game/sharedGoals";
import { sharedFromRpc } from "@/lib/game/snapshot";
import { createServerSupabase } from "@/lib/supabase/server";

type Params = Promise<{ token: string }>;

// 같은 요청 안에서 메타데이터와 본문이 게시본을 한 번만 읽는다(RPC는 fetch 메모이즈 대상이 아니라 React cache)
const loadShared = cache(async (token: string) => {
  const supabase = await createServerSupabase();
  return sharedFromRpc(await supabase.rpc("get_shared_game", { p_token: token }));
});

// 점수(get_shared_goals)는 게시 없이 바로 보인다. 읽기 오류면 기록 없음으로 그리고, 화면이 실시간으로 다시 맞춘다
const loadGoals = cache(async (token: string) => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("get_shared_goals", { p_token: token });
  return (error ? null : parseSharedGoals(data)) ?? {};
});

// 카카오톡 미리보기: "{모임} · {12/11 (금)}" / "{구장} · {형식} 라인업". 검색에는 노출하지 않는다.
// 본문이 이미 요청 시점 렌더(connection + Suspense)라 메타데이터도 요청마다 만든다
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { token } = await params;
  return sharedMetadata(await loadShared(token));
}

// 보기 링크: 로그인 없이 게시본만 읽는다(get_shared_game). 초안 테이블은 읽지 않는다
export default function SharedGamePage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Suspense fallback={<PageSkeleton />}>
        <Shared params={params} />
      </Suspense>
    </main>
  );
}

async function Shared({ params }: { params: Params }) {
  await connection();
  const { token } = await params;
  const [shared, goals] = await Promise.all([loadShared(token), loadGoals(token)]);
  return <SharedGameView token={token} shared={shared} goals={goals} />;
}
