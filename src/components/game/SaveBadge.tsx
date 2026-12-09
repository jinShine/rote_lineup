"use client";

export type SaveState = "saving" | "saved" | "error" | "offline";

// 저장 상태(스펙 §9.10). 색만으로 구분하지 않도록 모양이 다른 아이콘과 글자를 함께 쓴다.
// 읽어주는 영역(role=status, 암묵적으로 aria-live=polite)은 상태와 상관없이 항상 같은 요소로 두어, 실패·오프라인으로 바뀌어도 스크린리더가 알린다.
// count: 큐에 남은 저장 수(error·offline)
export function SaveBadge({ state, count = 0, onRetry }: { state: SaveState; count?: number; onRetry?: () => void }) {
  return (
    <div role="status" aria-atomic="true" className="flex items-center">
      {state === "error" ? (
        <button
          type="button"
          onClick={onRetry}
          className="-my-2 -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-[11px] font-bold text-danger"
        >
          <span aria-hidden="true" className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-danger text-[9px] font-black text-bg">
            !
          </span>
          재시도 · 실패 {count}건
        </button>
      ) : state === "offline" ? (
        <span className="flex items-center gap-1.5 text-[11px] font-bold text-warn">
          <OfflineIcon />
          오프라인 · {count}건 대기
        </span>
      ) : (
        <span className="flex items-center gap-1.5 text-[11px] text-sub">
          {state === "saving" ? (
            <span aria-hidden="true" className="save-pulse inline-block h-[7px] w-[7px] rounded-full bg-warn" />
          ) : (
            <span aria-hidden="true" className="text-[11px] font-black text-ok">
              ✓
            </span>
          )}
          {state === "saving" ? "저장 중…" : "저장됨"}
        </span>
      )}
    </div>
  );
}

// 사선이 그어진 와이파이(연결 끊김)
function OfflineIcon() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
      <path d="M2 8.5a15 15 0 0 1 5.5-3.2M12 4.5a15 15 0 0 1 10 4M5 12.5a10 10 0 0 1 4-2.4M15.5 10.6a10 10 0 0 1 3.5 1.9M8.5 16a5 5 0 0 1 7 0" />
      <circle cx="12" cy="19.5" r="1" fill="currentColor" stroke="none" />
      <path d="M3 3l18 18" />
    </svg>
  );
}
