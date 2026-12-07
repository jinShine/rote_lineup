import { useId, type InputHTMLAttributes } from "react";

export function Field({ label, ...rest }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-2 mt-[18px] block text-xs font-bold text-sub">
        {label}
      </label>
      <div className="flex min-h-[46px] items-center gap-2.5 rounded-[14px] border border-line bg-card px-3.5 py-3 text-[15px]">
        <input id={id} className="flex-1 border-0 bg-transparent text-[15px] text-text outline-none" {...rest} />
      </div>
    </div>
  );
}
