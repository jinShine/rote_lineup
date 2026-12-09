import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { SharedLineup } from "@/components/share/SharedLineup";
import { parseShared } from "@/lib/game/snapshot";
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
  const { data, error } = await supabase.rpc("get_shared_game", { p_token: token });
  const shared = error ? ({ kind: "not_found" } as const) : parseShared(data);

  if (shared.kind === "ok") return <SharedLineup teamName={shared.teamName} snapshot={shared.snapshot} />;
  if (shared.kind === "closed") return <Notice title="운영자가 공유를 종료했어요" />;
  if (shared.kind === "unpublished") return <Notice title="아직 게시된 라인업이 없어요" body="운영자가 게시하면 이 링크에서 볼 수 있어요." />;
  return <Notice title="링크를 찾을 수 없어요" body="주소가 맞는지 운영자에게 확인해주세요." />;
}

function Notice({ title, body }: { title: string; body?: string }) {
  return (
    <div className="flex flex-1 flex-col px-[22px] pb-[30px] pt-16 text-center">
      <h1 className="text-[22px] font-extrabold leading-[1.35] tracking-[-0.5px]">{title}</h1>
      {body && <p className="mt-2.5 text-sm leading-[1.6] text-sub">{body}</p>}
      <Link
        href="/"
        className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] border border-line bg-card2 px-6 text-sm font-extrabold"
      >
        로테 홈으로
      </Link>
    </div>
  );
}
