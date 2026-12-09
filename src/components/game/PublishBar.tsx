"use client";

import { Button } from "@/components/ui/Button";

type Props = {
  draftRev: number;
  publishedRev: number;
  // 한 번이라도 게시했는지(games.published_at)
  everPublished: boolean;
  // TODO(Task 11): 게시·공유를 연결한다. 그 전에는 버튼만 보이고 비활성이다
  onPublish?: () => void;
  onShare?: () => void;
};

// 하단 고정 게시 바(프로토타입 v3 pubbar). N = draft_rev − published_rev
export function PublishBar({ draftRev, publishedRev, everPublished, onPublish, onShare }: Props) {
  const unpublished = Math.max(0, draftRev - publishedRev);

  let body;
  if (!everPublished) {
    body = (
      <>
        <div className="flex-1 text-[13px]">라인업을 다 짰으면 게시하세요</div>
        <Button variant="primary" size="sm" disabled={!onPublish} onClick={onPublish}>
          게시하기
        </Button>
      </>
    );
  } else if (unpublished > 0) {
    body = (
      <>
        <div className="flex-1 text-[13px]">
          게시 안 된 변경 <b className="text-lime">{unpublished}개</b>
          <div className="text-[11px] text-sub">참석자에게는 아직 이전 라인업이 보여요</div>
        </div>
        <Button variant="primary" size="sm" disabled={!onPublish} onClick={onPublish}>
          게시하기
        </Button>
      </>
    );
  } else {
    body = (
      <>
        <div className="flex-1 text-[13px]">✓ 최신 라인업이 게시됐어요</div>
        <Button variant="secondary" size="sm" disabled={!onShare} onClick={onShare}>
          공유
        </Button>
      </>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] px-3 pb-[max(22px,env(safe-area-inset-bottom))]">
      <div
        role="region"
        aria-label="게시"
        className="pointer-events-auto flex items-center gap-2.5 rounded-[18px] border border-line bg-[#1d2530] py-2.5 pl-4 pr-2.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
      >
        {body}
      </div>
    </div>
  );
}
