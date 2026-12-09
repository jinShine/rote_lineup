"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { LinkShareSheet } from "@/components/share/LinkShareSheet";

const noop = () => () => {};

// 공유 화면의 보기 링크 카드. [링크 복사]는 링크 공유 시트(복사 + navigator.share)를 연다
export function ViewLinkCard({ token }: { token: string }) {
  const path = `/s/${token}`;
  // 주소의 호스트는 브라우저에서만 안다(서버 렌더에서는 경로만 보여준다)
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "");
  const host = useSyncExternalStore(noop, () => window.location.host, () => "");
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-[18px] border border-line bg-card p-4">
      <Chip>누구나 · 로그인 없음</Chip>
      {/* 토큰이 길어서 주소는 한 줄을 다 쓴다 */}
      <p className="mt-2.5 break-all font-mono text-sm text-lime">
        {host}
        {path}
      </p>
      <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => setOpen(true)}>
        링크 복사
      </Button>
      {open && (
        <LinkShareSheet
          title="보기 링크"
          description="단톡방에 올리면 누구나 로그인 없이 라인업을 볼 수 있어요."
          url={`${origin}${path}`}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
