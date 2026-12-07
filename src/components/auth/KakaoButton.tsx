"use client";

import { Button } from "@/components/ui/Button";
import { createBrowserSupabase } from "@/lib/supabase/browser";

type Props = { next: string; label?: string };

export function KakaoButton({ next, label = "카카오로 시작하기" }: Props) {
  const signIn = async () => {
    const supabase = createBrowserSupabase();
    await supabase.auth.signInWithOAuth({
      provider: "kakao",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
        // 닉네임·프로필 이미지만 요청한다 (이메일 제외)
        scopes: "profile_nickname profile_image",
      },
    });
  };
  return (
    <Button variant="kakao" onClick={signIn}>
      {label}
    </Button>
  );
}
