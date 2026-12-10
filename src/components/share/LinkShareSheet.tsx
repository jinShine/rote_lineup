"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";

type CopyState = "idle" | "copied" | "failed";

// 링크를 텍스트로 복사한다. 클립보드 API가 없거나 거부되면(카카오톡 인앱 등) 선택된 입력칸으로 execCommand를 시도한다
export async function copyText(text: string, input: HTMLInputElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 대체 방법으로 넘어간다
  }
  if (!input) return false;
  input.focus();
  input.select();
  input.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

// 링크 공유 시트: 전체 주소를 보여주고, 사용자의 탭으로 복사·공유한다(초대 링크, 보기 링크 공용)
// 열 때 마운트하고 닫을 때 언마운트한다(복사 상태가 매번 새로 시작된다)
export function LinkShareSheet({
  onClose,
  title,
  description,
  url,
}: {
  onClose: () => void;
  title: string;
  description?: string;
  url: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<CopyState>("idle");
  // 사용자 조작 뒤에만 마운트되므로 navigator를 바로 읽어도 된다
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  // 열릴 때 주소를 미리 선택해 둔다(복사가 막혀도 길게 눌러 복사할 수 있게)
  useEffect(() => {
    const el = inputRef.current;
    el?.select();
    el?.setSelectionRange(0, url.length);
  }, [url]);

  const copy = async () => {
    setState((await copyText(url, inputRef.current)) ? "copied" : "failed");
  };

  const share = async () => {
    try {
      await navigator.share({ title, url });
    } catch {
      // 사용자가 공유를 취소한 경우도 여기로 온다. 아무것도 하지 않는다
    }
  };

  return (
    <Sheet open onClose={onClose} title={title}>
      {description && <p className="mt-1 text-[13px] leading-relaxed text-sub">{description}</p>}
      <label htmlFor="share-link-url" className="mb-2 mt-4 block text-xs font-bold text-sub">
        링크 주소
      </label>
      <input
        id="share-link-url"
        ref={inputRef}
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        className="min-h-[46px] w-full rounded-[14px] border border-line bg-bg2 px-3.5 text-base text-text outline-none focus:border-lime/60"
      />
      <p role="status" className="mt-2 min-h-[18px] text-xs font-bold text-sub">
        {state === "copied" && (
          <span className="text-ok">
            <span aria-hidden="true">✓ </span>복사했어요. 단톡방에 붙여넣으세요.
          </span>
        )}
        {state === "failed" && (
          <span className="text-warn">
            <span aria-hidden="true">! </span>복사가 막혀 있어요. 주소를 길게 눌러 복사해주세요.
          </span>
        )}
      </p>
      <div className="mt-3 flex flex-col gap-2.5">
        <Button variant="primary" onClick={copy}>
          {state === "copied" ? "복사했어요" : "복사"}
        </Button>
        {canShare && (
          <Button variant="secondary" onClick={share}>
            공유하기
          </Button>
        )}
      </div>
    </Sheet>
  );
}
