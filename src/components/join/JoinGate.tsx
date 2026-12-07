"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ExpiredInvite } from "./ExpiredInvite";
import { joinTeam } from "@/features/join/actions";

// 로그인 직후 가입을 실행한다. 서버 액션은 POST로만 돌기 때문에 렌더 중 쓰기를 피하고 마운트 때 한 번 호출한다
export function JoinGate({ token }: { token: string }) {
  const router = useRouter();
  const started = useRef(false);
  const [state, setState] = useState<"joining" | "invalid" | "failed">("joining");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    joinTeam(token)
      .then((result) => {
        if (result.ok) router.refresh();
        else setState(result.reason === "invite_invalid" ? "invalid" : "failed");
      })
      .catch(() => setState("failed"));
  }, [token, router]);

  if (state === "invalid") return <ExpiredInvite />;
  if (state === "failed") {
    return (
      <div className="flex flex-1 flex-col px-[22px] pt-16 text-center">
        <h1 className="text-[22px] font-extrabold">참여하지 못했어요</h1>
        <p role="alert" className="mt-2.5 text-sm text-sub">
          잠시 후 링크를 다시 열어주세요.
        </p>
      </div>
    );
  }
  return (
    <div role="status" className="flex flex-1 items-center justify-center text-sm text-sub">
      모임에 참여하는 중이에요…
    </div>
  );
}
