"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KakaoButton } from "@/components/auth/KakaoButton";
import { landingLoginNext, landingNotice } from "@/lib/auth-redirects";

// 랜딩 하단: 로그인 실패·취소 안내 → 카카오 버튼 → 짜보기 링크
export function LandingActionsView({ next, login }: { next: string | null; login: string | null }) {
  const notice = landingNotice(login);
  return (
    <>
      {notice && (
        <p role="status" className="mb-3 flex gap-1.5 break-keep text-[13px] font-bold leading-[1.5] text-sub">
          <span aria-hidden="true">⚠</span>
          <span>{notice}</span>
        </p>
      )}
      <KakaoButton next={landingLoginNext(next)} />
      <Link
        href="/try"
        className="mt-2 flex h-[54px] w-full items-center justify-center rounded-2xl border border-line bg-card2 text-base font-extrabold"
      >
        로그인 없이 라인업 짜보기
      </Link>
    </>
  );
}

// 쿼리(next·login)는 요청마다 다르므로 Suspense 안에서 브라우저가 읽는다(페이지는 정적 유지)
export function LandingActions() {
  const params = useSearchParams();
  return <LandingActionsView next={params.get("next")} login={params.get("login")} />;
}
