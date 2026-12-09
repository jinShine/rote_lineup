"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

const ToastContext = createContext<(message: string) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((m: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(m);
    timer.current = setTimeout(() => setMessage(null), 2200);
  }, []);

  // 언마운트 시 타이머 정리
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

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
        {message && (
          <div className="w-max max-w-[340px] rounded-xl bg-text px-4 py-2.5 text-center text-[13px] font-bold text-bg">
            {message}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
