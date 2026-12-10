"use client";

import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";

// 확정된 추첨을 바꾸기 전 확인. 취소하면 아무것도 바꾸지 않는다
export function RedrawConfirmSheet({
  open,
  quarterCount,
  onCancel,
  onConfirm,
  title = "다시 추첨할까요?",
  confirmLabel = "다시 추첨",
  busy = false,
  goalCount = 0,
}: {
  open: boolean;
  quarterCount: number;
  onCancel: () => void;
  onConfirm: () => void;
  title?: string;
  confirmLabel?: string;
  busy?: boolean;
  // 이 경기의 유효 골 수. 다시 추첨·되돌리기는 골을 지우므로 있으면 개수를 알린다
  goalCount?: number;
}) {
  return (
    <Sheet open={open} onClose={onCancel} title={title}>
      <div className="mb-4 break-keep text-[14px]">
        <p className="text-sub">다시 추첨하면 모든 쿼터({quarterCount}개)의 배치가 처음으로 돌아가요.</p>
        {goalCount > 0 && <p className="mt-1 font-bold">기록된 득점 {goalCount}개가 지워져요</p>}
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" className="w-2/5! shrink-0" onClick={onCancel}>
          취소
        </Button>
        <Button variant="primary" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}
