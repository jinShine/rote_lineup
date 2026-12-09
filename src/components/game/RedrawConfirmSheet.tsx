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
}: {
  open: boolean;
  quarterCount: number;
  onCancel: () => void;
  onConfirm: () => void;
  title?: string;
  confirmLabel?: string;
  busy?: boolean;
}) {
  return (
    <Sheet open={open} onClose={onCancel} title={title}>
      <p className="mb-4 break-keep text-[14px] text-sub">
        다시 추첨하면 모든 쿼터({quarterCount}개)의 배치가 처음으로 돌아가요.
      </p>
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
