import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { SharedGameView } from "@/components/share/SharedGameView";
import { sharedFromRpc } from "@/lib/game/snapshot";
import { createServerSupabase } from "@/lib/supabase/server";

type Params = Promise<{ token: string }>;

// 공유 링크는 검색에 노출하지 않는다. 카카오톡 미리보기(OG)는 Plan 3
export const metadata: Metadata = {
  title: "라인업 · 로테",
  robots: { index: false, follow: false },
};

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
  const supabase = await createServerSupabase();
  const res = await supabase.rpc("get_shared_game", { p_token: token });
  return <SharedGameView shared={sharedFromRpc(res)} />;
}
