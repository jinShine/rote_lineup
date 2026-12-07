"use client";

import { useState } from "react";
import { LinkShareSheet } from "@/components/share/LinkShareSheet";
import { useToast } from "@/components/ui/Toast";

// 초대 링크를 클립보드에 복사한다. 복사가 막힌 환경(카카오톡 인앱 등)에서는 링크 공유 시트를 연다.
// 링크는 /join/{token} 가입 화면으로 이어진다
export function InviteCopyRow({ inviteToken }: { inviteToken: string }) {
  const toast = useToast();
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);

  async function copy() {
    const url = `${window.location.origin}/join/${inviteToken}`;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(url);
      toast("초대 링크를 복사했어요");
    } catch {
      setSheetUrl(url);
    }
  }

  // 목록(divide-y) 안의 한 행이므로 시트까지 한 요소로 감싼다
  return (
    <div>
      <button type="button" onClick={copy} className="flex min-h-14 w-full items-center gap-3 px-1 py-2.5 text-left">
        <span className="flex-1">
          <span className="block text-[15px] font-semibold">초대 링크</span>
          <span className="block text-xs text-sub">수정 권한을 함께 줄 사람에게만</span>
        </span>
        <span className="text-[13px] text-sub">복사</span>
      </button>
      {sheetUrl && (
        <LinkShareSheet
          title="초대 링크"
          description="수정 권한을 함께 줄 사람에게만 보내주세요."
          url={sheetUrl}
          onClose={() => setSheetUrl(null)}
        />
      )}
    </div>
  );
}
