import type { ReactNode } from "react";

// 화면 아래 고정 CTA 줄(다른 화면과 같은 모양)
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-[430px] gap-2 bg-[linear-gradient(to_bottom,transparent,var(--color-bg)_22px)] px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-6">
      {children}
    </div>
  );
}
