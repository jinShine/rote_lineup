import type { Metadata } from "next";
import { TryApp } from "@/components/try/TryApp";

export const metadata: Metadata = { title: "로그인 없이 라인업 짜보기" };

// 정적 페이지: 쿠키·DB를 읽지 않는다. 초안은 브라우저에서만 다룬다
export default function TryPage() {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <TryApp />
    </main>
  );
}
