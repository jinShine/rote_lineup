import type { Metadata } from "next";
import { TryPublish } from "@/components/try/TryPublish";

export const metadata: Metadata = { title: "모임 만들고 게시하기" };

// 정적 셸: 로그인은 proxy가 지킨다(비로그인은 /?next=%2Ftry%2Fpublish로). 초안은 브라우저에서 읽는다
export default function TryPublishPage() {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <TryPublish />
    </main>
  );
}
