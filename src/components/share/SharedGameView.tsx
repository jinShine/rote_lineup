"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { SharedLineup } from "@/components/share/SharedLineup";
import type { SharedResult } from "@/lib/game/snapshot";

// 보기 링크 화면: get_shared_game 결과 상태별로 그린다
export function SharedGameView({ token, shared }: { token: string; shared: SharedResult }) {
  if (shared.kind === "ok") return <SharedLineup token={token} teamName={shared.teamName} snapshot={shared.snapshot} />;
  if (shared.kind === "closed") return <Notice title="운영자가 공유를 종료했어요" />;
  if (shared.kind === "unpublished") return <Notice title="아직 게시된 라인업이 없어요" body="운영자가 게시하면 이 링크에서 볼 수 있어요." />;
  if (shared.kind === "error") return <Notice title="잠시 연결이 어려워요" body="잠시 후 다시 열어주세요" retry />;
  return <Notice title="링크를 찾을 수 없어요" body="주소가 맞는지 운영자에게 확인해주세요." />;
}

function Notice({ title, body, retry = false }: { title: string; body?: string; retry?: boolean }) {
  const router = useRouter();
  return (
    <div className="flex flex-1 flex-col px-[22px] pb-[30px] pt-16 text-center">
      <h1 className="text-[22px] font-extrabold leading-[1.35] tracking-[-0.5px]">{title}</h1>
      {body && <p className="mt-2.5 text-sm leading-[1.6] text-sub">{body}</p>}
      {retry ? (
        // 서버에서 게시본을 다시 읽는다
        <button
          type="button"
          onClick={() => router.refresh()}
          className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] bg-lime px-6 text-sm font-extrabold text-bg"
        >
          다시 열기
        </button>
      ) : (
        <Link
          href="/"
          className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] border border-line bg-card2 px-6 text-sm font-extrabold"
        >
          로테 홈으로
        </Link>
      )}
    </div>
  );
}
