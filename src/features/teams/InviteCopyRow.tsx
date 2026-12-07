"use client";

import { useToast } from "@/components/ui/Toast";

// 초대 링크를 클립보드에 복사한다. 링크는 /join/{token} 가입 화면으로 이어진다
export function InviteCopyRow({ inviteToken }: { inviteToken: string }) {
  const toast = useToast();

  async function copy() {
    const url = `${window.location.origin}/join/${inviteToken}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("초대 링크를 복사했어요");
    } catch {
      toast("복사하지 못했어요. 다시 시도해주세요");
    }
  }

  return (
    <button type="button" onClick={copy} className="flex min-h-14 w-full items-center gap-3 px-1 py-2.5 text-left">
      <span className="flex-1">
        <span className="block text-[15px] font-semibold">초대 링크</span>
        <span className="block text-xs text-sub">수정 권한을 함께 줄 사람에게만</span>
      </span>
      <span className="text-[13px] text-sub">복사</span>
    </button>
  );
}
