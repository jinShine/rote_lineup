"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { splitNames } from "@/lib/names";
import { drawDraft, readRoster, sameRoster, withRoster, type Draft } from "@/lib/try/draft";
import { BottomBar } from "./BottomBar";

type Props = {
  draft: Draft;
  onChange: (d: Draft) => void;
  // 짜 둔 배치를 지우는 변경(부르는 쪽이 확인을 받는다)
  onRedraw: (d: Draft) => void;
};

// 짜보기 2단계: 명단 붙여넣기. 기존 명단과 대조하지 않는다
export function TryRoster({ draft, onChange, onRedraw }: Props) {
  // 한글 조합 중에도 커서가 튀지 않게 입력값은 화면에서 들고, 바뀔 때마다 초안에도 저장한다
  const [text, setText] = useState(draft.rosterText);
  const [error, setError] = useState<string | null>(null);
  const count = splitNames(text).length;

  const change = (v: string) => {
    setText(v);
    setError(null);
    onChange({ ...draft, rosterText: v });
  };

  const draw = () => {
    const check = readRoster(text, draft.setup.teamCount);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    // 이름이 그대로면 다시 추첨하지 않고 지금 팀·배치로 간다
    if (sameRoster(draft, check.players)) {
      onChange({ ...draft, rosterText: text, step: "draw" });
      return;
    }
    onRedraw(drawDraft(withRoster(draft, text, check.players)));
  };

  return (
    <>
      <div className="mb-2 mt-[18px] flex items-end justify-between">
        <p className="break-keep text-[13px] text-sub">단톡방 투표 결과를 그대로 붙여넣으세요. 쉼표나 줄바꿈으로 나눠요.</p>
        <span className="ml-3 shrink-0 text-sm font-extrabold tabular-nums">{count}명</span>
      </div>
      <textarea
        aria-label="붙여넣기"
        value={text}
        onChange={(e) => change(e.target.value)}
        placeholder="여기에 이름을 적거나 붙여넣으세요"
        className="min-h-56 w-full resize-none rounded-[14px] border border-line bg-card p-3 text-base leading-relaxed text-text outline-none placeholder:text-mute focus:border-lime/60"
      />
      {error && (
        <p role="alert" className="mt-2 flex gap-1.5 break-keep text-[13px] font-bold text-warn">
          <span aria-hidden="true">⚠</span>
          <span>{error}</span>
        </p>
      )}

      <BottomBar>
        <Button variant="primary" onClick={draw}>
          팀 추첨
        </Button>
      </BottomBar>
    </>
  );
}
