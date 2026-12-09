import type { ReactNode } from "react";

const TONES = {
  default: "bg-card2 text-sub border-line",
  lime: "bg-lime-dim text-lime border-lime/30",
  danger: "bg-danger/15 text-danger border-danger/40",
};

export function Chip({ tone = "default", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-[5px] text-[11px] font-bold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
