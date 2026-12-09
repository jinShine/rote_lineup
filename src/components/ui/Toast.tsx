"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

// 토스트 안 버튼(예: [다시 적용]). 누르면 토스트를 닫고 onClick을 부른다
export type ToastAction = { label: string; onClick: () => void };
type Show = (message: string, opts?: { action?: ToastAction }) => void;

const ToastContext = createContext<Show>(() => {});

const DURATION = 2200;
// 버튼이 있으면 누를 시간을 더 준다(현장에서 폰을 다시 볼 때까지)
const ACTION_DURATION = 10000;

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback<Show>((message, opts) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ message, action: opts?.action });
    timer.current = setTimeout(() => setToast(null), opts?.action ? ACTION_DURATION : DURATION);
  }, []);

  // 언마운트 시 타이머 정리
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const action = toast?.action;

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* 읽어주는 영역은 항상 DOM에 두어야 스크린리더가 바뀐 문구를 알려준다. 하단 CTA 위에 띄운다 */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 z-[60] -translate-x-1/2"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 96px)" }}
      >
        {toast &&
          (action ? (
            <div className="pointer-events-auto flex w-max max-w-[340px] items-center gap-2 rounded-xl bg-text py-1 pl-4 pr-1 text-[13px] font-bold text-bg">
              <span className="break-keep py-1.5">{toast.message}</span>
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-lg bg-bg px-3.5 text-[13px] font-extrabold text-lime active:opacity-80"
                onClick={() => {
                  if (timer.current) clearTimeout(timer.current);
                  setToast(null);
                  action.onClick();
                }}
              >
                {action.label}
              </button>
            </div>
          ) : (
            <div className="w-max max-w-[340px] rounded-xl bg-text px-4 py-2.5 text-center text-[13px] font-bold text-bg">
              {toast.message}
            </div>
          ))}
      </div>
    </ToastContext.Provider>
  );
}
