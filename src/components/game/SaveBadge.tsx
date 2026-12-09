"use client";

export type SaveState = "saving" | "saved" | "error";

// 저장 상태. 색만으로 구분하지 않도록 모양이 다른 아이콘과 글자를 함께 쓴다
export function SaveBadge({ state, onRetry }: { state: SaveState; onRetry?: () => void }) {
  if (state === "error") {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="-my-2 -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-[11px] font-bold text-danger"
      >
        <span aria-hidden="true" className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-danger text-[9px] font-black text-bg">
          !
        </span>
        저장 실패 · 다시 시도
      </button>
    );
  }
  return (
    <span role="status" className="flex items-center gap-1.5 text-[11px] text-sub">
      {state === "saving" ? (
        <span aria-hidden="true" className="save-pulse inline-block h-[7px] w-[7px] rounded-full bg-warn" />
      ) : (
        <span aria-hidden="true" className="text-[11px] font-black text-ok">
          ✓
        </span>
      )}
      {state === "saving" ? "저장 중…" : "저장됨"}
    </span>
  );
}
