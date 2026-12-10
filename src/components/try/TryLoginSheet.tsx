"use client";

import { KakaoButton } from "@/components/auth/KakaoButton";
import { Sheet } from "@/components/ui/Sheet";

// 짜보기 [게시하기]를 비로그인으로 눌렀을 때. 로그인 뒤 /try/publish에서 모임을 만들고 게시한다
export function TryLoginSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="게시하려면 로그인이 필요해요">
      <p className="mb-4 break-keep text-[14px] text-sub">카카오로 로그인하면 지금 명단으로 모임을 만들고 바로 게시해요</p>
      <KakaoButton next="/try/publish" />
    </Sheet>
  );
}
