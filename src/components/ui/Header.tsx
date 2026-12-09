import Link from "next/link";
import type { ReactNode } from "react";

export function Header({ title, backHref, right }: { title: string; backHref?: string; right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-[5] flex items-center gap-2.5 bg-bg px-[18px] pb-2.5 pt-2">
      {backHref && (
        <Link
          href={backHref}
          aria-label="뒤로"
          className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-card text-lg"
        >
          ‹
        </Link>
      )}
      <h1 className="m-0 flex-1 text-base font-extrabold tracking-tight">{title}</h1>
      {right && <div className="flex items-center gap-2 text-xs text-sub">{right}</div>}
    </header>
  );
}
