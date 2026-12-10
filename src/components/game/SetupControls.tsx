import type { ReactNode } from "react";

// 경기 설정 입력 조각(새 경기·경기 설정·짜보기가 함께 쓴다)

export function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="mb-2 mt-[18px] text-xs font-bold text-sub">{children}</div>;
}

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex gap-1 rounded-[14px] border border-line bg-card p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
          className={`h-11 flex-1 rounded-[10px] text-sm font-bold disabled:opacity-40 ${
            value === o.value ? "bg-card2 text-text shadow-[inset_0_0_0_1px_var(--color-lime)]" : "text-sub"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({
  label,
  value,
  step,
  min,
  max,
  onChange,
  last,
}: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  last?: boolean;
}) {
  const btn = "flex h-11 w-11 items-center justify-center rounded-[10px] bg-card2 text-lg font-bold disabled:opacity-40";
  return (
    <div className={`flex items-center py-1.5 ${last ? "" : "border-b border-line"}`}>
      <span className="flex-1 text-[15px]">{label}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label={`${label} 줄이기`} disabled={value <= min} className={btn} onClick={() => onChange(Math.max(min, value - step))}>
          −
        </button>
        <b className="min-w-[54px] text-center text-[17px]">{value}분</b>
        <button type="button" aria-label={`${label} 늘리기`} disabled={value >= max} className={btn} onClick={() => onChange(Math.min(max, value + step))}>
          +
        </button>
      </div>
    </div>
  );
}
