"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { createBrowserSupabase } from "@/lib/supabase/browser";

type Props = { next: string; label?: string };

export function KakaoButton({ next, label = "카카오로 시작하기" }: Props) {
  const [pending, setPending] = useState(false);
  const toast = useToast();

  // 카카오에서 뒤로가기로 bfcache 복원되면 대기 상태가 그대로 남으므로 풀어준다
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPending(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const signIn = async () => {
    setPending(true);
    const fail = () => {
      setPending(false);
      toast("카카오 로그인을 시작하지 못했어요. 다시 시도해주세요");
    };
    try {
      const supabase = createBrowserSupabase();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "kakao",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
          // 닉네임·프로필 이미지만 요청한다 (이메일 제외)
          scopes: "profile_nickname profile_image",
        },
      });
      // 성공하면 브라우저가 카카오로 이동하므로 대기 상태를 유지한다
      if (error) fail();
    } catch {
      fail();
    }
  };
  return (
    <Button variant="kakao" disabled={pending} onClick={signIn}>
      {pending ? "카카오로 이동 중…" : label}
    </Button>
  );
}
