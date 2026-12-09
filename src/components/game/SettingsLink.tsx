import Link from "next/link";

// 헤더 오른쪽 "⚙ 설정" 진입 버튼. 터치 44px
export function SettingsLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="flex h-11 shrink-0 items-center gap-1 rounded-[10px] bg-card px-3 text-[13px] font-bold text-text"
    >
      <span aria-hidden="true">⚙</span>
      설정
    </Link>
  );
}
