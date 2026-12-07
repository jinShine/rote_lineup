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
      {message && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-[50px] z-[60] w-max max-w-[340px] -translate-x-1/2 rounded-xl bg-text px-4 py-2.5 text-center text-[13px] font-bold text-bg"
        >
          {message}
        </div>
      )}
    </ToastContext.Provider>
  );
}
