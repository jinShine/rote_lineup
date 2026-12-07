"use client";

import type { ReactNode } from "react";

// 아래에서 올라오는 시트. 배경 탭으로 닫힘
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      data-testid="sheet-dim"
      className="fixed inset-0 z-40 flex items-end bg-black/55"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="mx-auto max-h-[84%] w-full max-w-[430px] overflow-y-auto rounded-t-3xl border-t border-line bg-card px-[18px] pb-[max(28px,env(safe-area-inset-bottom))] pt-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3.5 h-1 w-10 rounded-sm bg-line" />
        <h3 className="m-0 mb-1 flex items-center gap-2 text-lg tracking-tight">{title}</h3>
        {children}
      </div>
    </div>
  );
}
